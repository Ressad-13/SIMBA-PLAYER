// Rétrospective SIMBA : l'année en musique, en diapositives plein écran (façon « Wrapped »).

import { recapData } from './stats.js';
import { esc, fmtDur } from './util.js';
import { I } from './icons.js';

const hours = (s) => Math.round(s / 3600);
const minutes = (s) => Math.round(s / 60).toLocaleString('fr-FR');

export function openRecap({ artFor, year = new Date().getFullYear() }) {
  const d = recapData(year);
  const slides = [];
  if (d.total < 60) {
    slides.push(`
      <div class="rs-center">
        <span class="rs-ic">${I.sparkles}</span>
        <h2>Ta rétrospective ${year}</h2>
        <p>Pas encore assez d’écoutes cette année. Lance ta musique : ta rétrospective se remplira au fil des jours.</p>
      </div>`);
  } else {
    const top = d.topArtists[0];
    slides.push(`
      <div class="rs-center">
        <img class="rs-logo" src="icons/logo.svg" alt="">
        <p class="rs-kicker">SIMBA PLAYER</p>
        <h2>Ton année ${year}<br>en musique</h2>
        <p>Touche l’écran pour continuer</p>
      </div>`);
    slides.push(`
      <div class="rs-center">
        <p class="rs-kicker">Cette année, tu as écouté</p>
        <p class="rs-big">${minutes(d.total)}</p>
        <p class="rs-unit">minutes de musique</p>
        <p>Soit ${hours(d.total) >= 1 ? `${hours(d.total)} heures` : fmtDur(d.total)}, réparties sur ${d.activeDays} jour${d.activeDays > 1 ? 's' : ''}.</p>
      </div>`);
    slides.push(`
      <div class="rs-center">
        <p class="rs-kicker">Ton artiste n°1</p>
        <img class="rs-art round" src="${artFor(top.top.id, top.a)}" alt="">
        <h2>${esc(top.a)}</h2>
        <p>${fmtDur(top.s)} d’écoute · ${top.p} écoute${top.p > 1 ? 's' : ''}</p>
      </div>`);
    slides.push(`
      <div class="rs-list">
        <p class="rs-kicker">Tes titres les plus écoutés</p>
        <ol>${d.topTracks.map((t, i) => `
          <li><span class="rs-n">${i + 1}</span><img src="${artFor(t.id, t.a)}" alt=""><span><strong>${esc(t.t)}</strong><em>${esc(t.a)}</em></span></li>`).join('')}</ol>
      </div>`);
    slides.push(`
      <div class="rs-center">
        <p class="rs-kicker">Tes habitudes</p>
        <div class="rs-facts">
          <div><b>${esc(d.bestMonth)}</b><span>ton mois le plus musical</span></div>
          <div><b>le ${esc(d.bestWeekday)}</b><span>ton jour préféré pour écouter</span></div>
          <div><b>${esc(d.bestDay)}</b><span>ta plus grosse journée · ${fmtDur(d.bestDaySec)}</span></div>
          <div><b>${d.distinct}</b><span>titres différents · ${d.artistsCount} artistes</span></div>
        </div>
      </div>`);
    slides.push(`
      <div class="rs-center">
        <img class="rs-logo" src="icons/logo.svg" alt="">
        <h2>Merci d’avoir écouté<br>avec SIMBA</h2>
        <p>YOUR MUSIC. YOUR RULES.</p>
        <button class="glow-btn small" data-rs-close>Terminer</button>
      </div>`);
  }

  const el = document.createElement('section');
  el.className = 'recap';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Rétrospective ${year}`);
  el.innerHTML = `
    <div class="rs-bars">${slides.map(() => '<i><b></b></i>').join('')}</div>
    <button class="rs-close" data-rs-close aria-label="Fermer">${I.close}</button>
    <div class="rs-slides">${slides.map((h, i) => `<div class="rs-slide" data-i="${i}">${h}</div>`).join('')}</div>`;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('in'));

  let i = 0, timer;
  const DURATION = 6000;
  const show = (n) => {
    if (n >= slides.length) { close(); return; }
    i = Math.max(0, n);
    el.querySelectorAll('.rs-slide').forEach((s, k) => s.classList.toggle('on', k === i));
    el.querySelectorAll('.rs-bars i').forEach((b, k) => { b.className = k < i ? 'done' : k === i ? 'run' : ''; });
    clearTimeout(timer);
    timer = setTimeout(() => show(i + 1), DURATION);
  };
  const close = () => {
    clearTimeout(timer);
    el.classList.remove('in');
    setTimeout(() => el.remove(), 350);
    document.removeEventListener('keydown', key);
  };
  const key = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' || e.key === ' ') show(i + 1);
    if (e.key === 'ArrowLeft') show(i - 1);
  };
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-rs-close]')) { close(); return; }
    // Toucher à gauche : précédent · à droite : suivant
    if (e.clientX < innerWidth * 0.3) show(i - 1); else show(i + 1);
  });
  document.addEventListener('keydown', key);
  show(0);
}
