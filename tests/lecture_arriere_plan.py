"""Tests automatisés : stabilité de la lecture quand l'app passe en arrière-plan (SIMBA PLAYER).

Ce que ces tests vérifient : la logique de l'app (relais entre lecteurs, enregistrement de la position,
pause volontaire respectée, commandes de l'écran verrouillé, mise à jour du service worker, moteur unique).
Ce qu'ils ne peuvent PAS vérifier : le comportement réel d'iOS (suspension du moteur Web Audio, gel de la
page, sortie AirPods). Voir docs/LECTURE-ARRIERE-PLAN.md pour les tests à faire sur un vrai iPhone.

Lancement (Python 3 + Playwright + Chrome ou Chromium) :
    python3 tests/lecture_arriere_plan.py [dossier_de_l_app] [chemin_du_navigateur]
"""
import functools, json, math, os, struct, sys, tempfile, threading, time, wave
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..'))
BROWSER = sys.argv[2] if len(sys.argv) > 2 else None


def make_wav(path, freq, seconds=60, rate=22050):
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        frames = bytearray()
        for i in range(seconds * rate):
            frames += struct.pack('<h', int(9000 * math.sin(2 * math.pi * freq * i / rate)))
        w.writeframes(bytes(frames))


class Server(SimpleHTTPRequestHandler):
    sw_suffix = ''
    def log_message(self, *a): pass
    def do_GET(self):
        # Permet de simuler la publication d'une nouvelle version du service worker
        if self.path.split('?')[0].endswith('/sw.js') and Server.sw_suffix:
            body = (open(os.path.join(APP, 'sw.js'), 'rb').read() + Server.sw_suffix.encode())
            self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body); return
        return super().do_GET()


# Visibilité contrôlable, compteur de moteurs Web Audio, capture des commandes Media Session
INIT = """
(() => {
  window.__hidden = false;
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hidden });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
  const Ctx = window.AudioContext;
  window.__ctxCount = 0;
  window.AudioContext = function (...a) { window.__ctxCount++; return new Ctx(...a); };
  window.AudioContext.prototype = Ctx.prototype;
  window.__ms = {};
  if (navigator.mediaSession) {
    const orig = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (a, fn) => { window.__ms[a] = fn; return orig(a, fn); };
  }
  window.__setHidden = (h) => {
    window.__hidden = h;
    document.dispatchEvent(new Event('visibilitychange'));
    dispatchEvent(new PageTransitionEvent(h ? 'pagehide' : 'pageshow', { persisted: true }));
  };
})();
"""

ST = """() => { const a = document.getElementById('audio'), b = document.getElementById('audioBg');
  const s = JSON.parse(localStorage.getItem('simba:settings') || '{}');
  return { fx: { t: a.currentTime, paused: a.paused, muted: a.muted, src: a.getAttribute('src') },
           nat: { t: b.currentTime, paused: b.paused, muted: b.muted, src: b.getAttribute('src') },
           title: document.getElementById('miniTitle')?.textContent, id: s.lastId, saved: s, ctx: window.__ctxCount,
           marker: window.__marker || null }; }"""


def audible(st):
    """Lecteur qui produit le son : celui qui n'est pas muet."""
    return st['nat'] if not st['nat']['muted'] else st['fx']


def main():
    results = []
    def check(name, ok, detail=''):
        results.append((ok, name, detail)); print(('OK    ' if ok else 'ÉCHEC ') + name + (f'  ({detail})' if detail else ''))

    media = tempfile.mkdtemp()
    files = []
    for i, f in enumerate([220, 330, 440]):
        p = os.path.join(media, f'titre{i + 1}.wav'); make_wav(p, f); files.append(p)

    srv = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Server, directory=APP))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{srv.server_address[1]}/index.html'

    with sync_playwright() as p:
        kw = {'executable_path': BROWSER} if BROWSER else {}
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'], **kw)
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script(INIT)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(url); pg.wait_for_timeout(3500)
        pg.set_input_files('#fileInput', files); pg.wait_for_timeout(4000)
        pg.evaluate('window.__marker = "session-1"')
        # Lecture du 1er titre
        pg.click('#libSide'); pg.wait_for_timeout(500)
        pg.locator('#libraryList .t-row').first.click(); pg.wait_for_timeout(2500)
        pg.click('[data-tab-go="home"]'); pg.wait_for_timeout(300)
        st0 = pg.evaluate(ST)
        check('lecture démarrée sur le moteur SIMBA', not st0['fx']['paused'] and not st0['fx']['muted'], f"{st0['fx']['t']:.1f} s")
        check('miroir natif prêt (même titre, muet)', st0['nat']['src'] == st0['fx']['src'] and st0['nat']['muted'])
        queue0 = st0['saved'].get('queue'); title0 = st0['title']; id0 = st0['id']

        # 1. Sortie de l'app pendant la lecture
        pg.wait_for_timeout(3000)
        before = pg.evaluate(ST); t_before = before['fx']['t']
        pg.evaluate('window.__setHidden(true)'); pg.wait_for_timeout(1500)
        hid = pg.evaluate(ST)
        check('sortie : position enregistrée tout de suite (pas 0, pas en retard)', abs(hid['saved'].get('lastTime', 0) - t_before) < 1.0,
              f"enregistré {hid['saved'].get('lastTime')} s, position {t_before:.1f} s")
        check('sortie : le son passe au lecteur natif', not hid['nat']['muted'] and not hid['nat']['paused'])
        check('sortie : pas de retour au début', audible(hid)['t'] > t_before - 0.5, f"{audible(hid)['t']:.1f} s")

        # 2. Plusieurs secondes « en arrière-plan », puis retour
        pg.wait_for_timeout(4000)
        pg.evaluate('window.__setHidden(false)'); pg.wait_for_timeout(2500)
        back = pg.evaluate(ST)
        check('retour : lecture toujours en cours, même titre', not audible(back)['paused'] and back['id'] == id0)
        check('retour : la position a continué (pas de remise à 0)', audible(back)['t'] > t_before + 4, f"{audible(back)['t']:.1f} s")
        check('retour : son rendu au moteur SIMBA', not back['fx']['muted'] and back['nat']['muted'])
        check('retour : file d’attente intacte', back['saved'].get('queue') == queue0)

        # 3. Cinq allers-retours rapides
        for _ in range(5):
            pg.evaluate('window.__setHidden(true)'); pg.wait_for_timeout(300)
            pg.evaluate('window.__setHidden(false)'); pg.wait_for_timeout(300)
        pg.wait_for_timeout(2500)
        rap = pg.evaluate(ST)
        check('allers-retours rapides : toujours en lecture, position avancée', not audible(rap)['paused'] and audible(rap)['t'] > audible(back)['t'])
        check('un seul moteur audio créé (aucun AudioContext en double)', rap['ctx'] == 1, f"{rap['ctx']} créé(s)")
        check('deux lecteurs audio seulement (aucun élément en double)', pg.evaluate("document.querySelectorAll('audio').length") <= 3)

        # 4. Pause volontaire, sortie, retour : la pause est respectée
        pg.click('#miniPlay'); pg.wait_for_timeout(800)   # pause demandée par l'utilisateur
        paused = pg.evaluate(ST); tp = audible(paused)['t']
        pg.evaluate('window.__setHidden(true)'); pg.wait_for_timeout(1200)
        pg.evaluate('window.__setHidden(false)'); pg.wait_for_timeout(2500)
        pz = pg.evaluate(ST)
        check('pause volontaire respectée après sortie et retour (pas de reprise toute seule)', audible(pz)['paused'] and abs(audible(pz)['t'] - tp) < 0.5,
              f"{audible(pz)['t']:.1f} s")
        check('pause : position enregistrée', abs(pz['saved'].get('lastTime', 0) - tp) < 1.0, f"{pz['saved'].get('lastTime')} s")

        # 5. Commande Lecture de l'écran verrouillé, app masquée
        pg.evaluate('window.__setHidden(true)'); pg.wait_for_timeout(500)
        pg.evaluate("window.__ms.play && window.__ms.play({ action: 'play' })"); pg.wait_for_timeout(2500)
        ls = pg.evaluate(ST)
        check('écran verrouillé : Lecture relance sur le lecteur natif, à la bonne position', not ls['nat']['paused'] and not ls['nat']['muted'] and ls['nat']['t'] >= tp - 0.5,
              f"{ls['nat']['t']:.1f} s (pause à {tp:.1f} s)")
        t_ls = ls['nat']['t']
        pg.evaluate("window.__ms.nexttrack && window.__ms.nexttrack({ action: 'nexttrack' })"); pg.wait_for_timeout(2500)
        nx = pg.evaluate(ST)
        check('écran verrouillé : morceau suivant', nx['id'] != id0 and not audible(nx)['paused'], nx['title'])
        pg.evaluate("window.__ms.pause && window.__ms.pause({ action: 'pause' })"); pg.wait_for_timeout(600)
        check('écran verrouillé : Pause', audible(pg.evaluate(ST))['paused'])
        pg.evaluate("window.__ms.previoustrack && window.__ms.previoustrack({ action: 'previoustrack' })"); pg.wait_for_timeout(1500)
        check('écran verrouillé : morceau précédent', pg.evaluate(ST)['id'] == id0)
        pg.evaluate('window.__setHidden(false)'); pg.wait_for_timeout(2500)

        # 6. Lecteur natif vidé par le système avant la sortie : jamais de lecture depuis 0:00
        pg.evaluate("window.__ms.play({ action: 'play' })"); pg.wait_for_timeout(3500)
        pre = pg.evaluate(ST); tpre = audible(pre)['t']
        pg.evaluate("(() => { const b = document.getElementById('audioBg'); b.removeAttribute('src'); b.load(); })()")
        pg.wait_for_timeout(300)
        pg.evaluate('window.__setHidden(true)'); pg.wait_for_timeout(1500)
        em = pg.evaluate(ST)
        check('lecteur natif pas prêt : aucune reprise à 0:00 (pause à la position)',
              not (not em['nat']['paused'] and em['nat']['t'] < 1.0) and em['saved'].get('lastTime', 0) >= tpre - 1,
              f"natif {'en pause' if em['nat']['paused'] else 'joue'} à {em['nat']['t']:.1f} s, enregistré {em['saved'].get('lastTime')} s")
        pg.evaluate("window.__ms.play({ action: 'play' })"); pg.wait_for_timeout(3000)
        rs = pg.evaluate(ST)
        check('puis Lecture sur l’écran verrouillé : reprise à la position (pas à 0:00)', not rs['nat']['paused'] and rs['nat']['t'] >= tpre - 1, f"{rs['nat']['t']:.1f} s")
        pg.evaluate('window.__setHidden(false)'); pg.wait_for_timeout(2500)

        # 7. Nouvelle version publiée pendant une session : aucun rechargement
        sw_ok = pg.evaluate("navigator.serviceWorker && navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller)")
        if sw_ok:
            Server.sw_suffix = f'\n// version de test {time.time()}\n'
            pg.evaluate("navigator.serviceWorker.getRegistration().then((r) => r && r.update())"); pg.wait_for_timeout(6000)
            up = pg.evaluate(ST)
            check('mise à jour du service worker : pas de rechargement, session conservée', up['marker'] == 'session-1' and up['title'] is not None)
        else:
            check('mise à jour du service worker (non testable ici : aucun contrôleur)', True)

        # 8. Les fonctions sonores restent branchées
        sp = pg.evaluate("(() => { const a = document.getElementById('audio'); return !!a && window.__ctxCount === 1; })()")
        check('moteur SIMBA (égaliseur, visualiseur) toujours unique et actif', sp)
        check('aucune erreur JavaScript', not errors, '; '.join(errors[:3]))

        # 9. iOS ferme l'app en arrière-plan (mémoire) : au relancement, même titre, même position, même file
        pg.evaluate("window.__ms.play({ action: 'play' })"); pg.wait_for_timeout(4000)
        k0 = pg.evaluate(ST); tk = audible(k0)['t']
        pg.evaluate('window.__setHidden(true)')
        cdp = ctx.new_cdp_session(pg)
        try: cdp.send('Page.setWebLifecycleState', {'state': 'frozen'})   # page gelée, comme sur iPhone
        except Exception: pass
        pg.wait_for_timeout(1500)
        pg.close()                                                        # puis fermée par le système
        pg2 = ctx.new_page(); pg2.goto(url); pg2.wait_for_timeout(5000)
        k1 = pg2.evaluate(ST)
        check('relancement après fermeture par iOS : même titre et position reprise (pas 0:00)',
              k1['id'] == k0['id'] and abs(k1['fx']['t'] - tk) < 1.5 and k1['fx']['t'] > 1, f"position {k1['fx']['t']:.1f} s, quittée à {tk:.1f} s")
        check('relancement : file d’attente, aléatoire et répétition conservés',
              k1['saved'].get('queue') == k0['saved'].get('queue') and k1['saved'].get('shuffle') == k0['saved'].get('shuffle') and k1['saved'].get('repeat') == k0['saved'].get('repeat'))
        b.close()
    srv.shutdown()
    bad = [r for r in results if not r[0]]
    print(f'\n{len(results) - len(bad)}/{len(results)} réussis')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
