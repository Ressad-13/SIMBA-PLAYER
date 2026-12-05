// SIMBA Avatar Generator — création procédurale de personnages 3D (Three.js), sans modèle préfabriqué.
//
// Chaque avatar est construit par le code à partir de paramètres (morphologie, peau, visage, coiffure, tenue) :
//   - corps : profils anatomiques (sections elliptiques interpolées) pour bassin, abdomen, thorax, membres ;
//   - tête : sphère sculptée (mâchoire, menton, pommettes, arcades, orbites, nez), yeux (globe, iris, pupille,
//     reflet, paupière, cils), sourcils, lèvres, narines, oreilles ;
//   - mains : paume + 5 doigts à 3 phalanges articulées ; pieds dans les chaussures ;
//   - vêtements et accessoires rattachés aux mêmes articulations (ils suivent chaque mouvement).
// Hiérarchie d'articulations (pivots) : hips → spine → chest → neck → head ; chest → clav → shoulder → elbow
// → wrist → doigts ; hips → hip → knee → ankle. Le personnage regarde vers +Z, Y vers le haut, mètres.
// Géométries et matériaux sont mis en cache et partagés (gauche/droite, plusieurs avatars).

/* ---------- Bibliothèque ---------- */

export const SKIN_TONES = ['#f1c9a5', '#e0ac85', '#c68a5e', '#a86b43', '#8d5a3b', '#6e4330', '#4f2f22'];
export const HAIR_COLORS = ['#0d0908', '#2b1a12', '#5a3a22', '#a8743f', '#d9b36c', '#c8c8cc', '#7a2bd6', '#e04a7a'];
export const OUTFIT_COLORS = ['#18171f', '#f2f0ec', '#6d36d9', '#2f6bff', '#e53950', '#f0a020', '#2fbf71', '#5f634f', '#c9b48c', '#7a4a2a'];
export const OPTIONS = {
  hair: { locs: 'Dreadlocks', fade: 'Dégradé', afro: 'Afro', braids: 'Tresses', ponytail: 'Queue de cheval', bun: 'Chignon', long: 'Cheveux longs' },
  top: { puffer: 'Doudoune', hoodie: 'Sweat à capuche', tee: 'T-shirt', crop: 'Haut court', bomber: 'Bomber' },
  bottom: { cargo: 'Cargo', joggers: 'Jogging', jeans: 'Jean', skirt: 'Jupe' },
  shoes: { sneaker: 'Baskets', hightop: 'Montantes', boot: 'Bottines' },
  acc: { chain: 'Chaîne', cap: 'Casquette', glasses: 'Lunettes', headphones: 'Casque', earrings: 'Boucles', bracelet: 'Bracelet' },
};
export const CATEGORIES = { urban: 'Urban', hiphop: 'Hip-hop', sport: 'Sport', afro: 'Afro', casual: 'Casual' };

/** Avatars de base. Les variantes de l'utilisateur sont des « surcharges » de ces définitions. */
export const AVATAR_LIBRARY = [
  { id: 'SIMBA_M01', name: 'Simba', sex: 'm', category: 'urban', skin: '#8d5a3b', hair: 'locs', hairColor: '#0d0908',
    top: 'puffer', topColor: '#18171f', trim: '#6d36d9', bottom: 'cargo', bottomColor: '#5f634f', shoes: 'sneaker', shoeColor: '#ecebef', shoeAccent: '#6d36d9',
    acc: ['chain'], body: { height: 1.76, build: .55, shoulders: 1, hips: 1 }, face: { jaw: .6, eyes: 1, nose: .6, lips: .55 } },
  { id: 'SIMBA_F01', name: 'Nala', sex: 'f', category: 'urban', skin: '#a86b43', hair: 'braids', hairColor: '#120c0a',
    top: 'crop', topColor: '#f2f0ec', trim: '#e53950', bottom: 'cargo', bottomColor: '#18171f', shoes: 'sneaker', shoeColor: '#ffffff', shoeAccent: '#e53950',
    acc: ['earrings', 'bracelet'], body: { height: 1.66, build: .45, shoulders: 1, hips: 1 }, face: { jaw: .35, eyes: 1.1, nose: .45, lips: .7 } },
  { id: 'SIMBA_M02', name: 'Kovu', sex: 'm', category: 'sport', skin: '#c68a5e', hair: 'fade', hairColor: '#1a110c',
    top: 'hoodie', topColor: '#2f6bff', trim: '#f2f0ec', bottom: 'joggers', bottomColor: '#18171f', shoes: 'hightop', shoeColor: '#f2f0ec', shoeAccent: '#2f6bff',
    acc: ['cap', 'headphones'], body: { height: 1.8, build: .65, shoulders: 1.04, hips: 1 }, face: { jaw: .7, eyes: .95, nose: .55, lips: .5 } },
  { id: 'SIMBA_F02', name: 'Zira', sex: 'f', category: 'afro', skin: '#6e4330', hair: 'afro', hairColor: '#0d0908',
    top: 'tee', topColor: '#f0a020', trim: '#2fbf71', bottom: 'skirt', bottomColor: '#2fbf71', shoes: 'boot', shoeColor: '#2b1a12', shoeAccent: '#f0a020',
    acc: ['earrings', 'glasses'], body: { height: 1.68, build: .5, shoulders: .98, hips: 1.05 }, face: { jaw: .35, eyes: 1.08, nose: .5, lips: .75 } },
];

/** Définition finale = base + personnalisation enregistrée. */
export function resolveDef(id, overrides = {}) {
  const base = AVATAR_LIBRARY.find((a) => a.id === id) || AVATAR_LIBRARY[0];
  return { ...base, ...overrides, body: { ...base.body, ...(overrides.body || {}) }, face: { ...base.face, ...(overrides.face || {}) }, acc: overrides.acc || base.acc };
}

/** Avatar aléatoire (tenue, coiffure, couleurs) à partir d'une base. */
export function randomDef(rnd = Math.random) {
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const base = pick(AVATAR_LIBRARY);
  const f = base.sex === 'f';
  return {
    base: base.id,
    skin: pick(SKIN_TONES), hairColor: pick(HAIR_COLORS.slice(0, 6)),
    hair: pick(f ? ['braids', 'ponytail', 'bun', 'long', 'afro'] : ['locs', 'fade', 'afro', 'braids']),
    top: pick(f ? ['crop', 'tee', 'hoodie', 'bomber'] : ['puffer', 'hoodie', 'tee', 'bomber']), topColor: pick(OUTFIT_COLORS), trim: pick(OUTFIT_COLORS),
    bottom: pick(f ? ['cargo', 'joggers', 'jeans', 'skirt'] : ['cargo', 'joggers', 'jeans']), bottomColor: pick(OUTFIT_COLORS),
    shoes: pick(['sneaker', 'hightop', 'boot']), shoeColor: pick(['#ffffff', '#ecebef', '#18171f', '#2b1a12']), shoeAccent: pick(OUTFIT_COLORS),
    acc: ['chain', 'cap', 'glasses', 'headphones', 'earrings', 'bracelet'].filter(() => rnd() < .3),
  };
}

/* ---------- Outils de géométrie ---------- */

const GEO = new Map(), MAT = new Map();
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (x) => x * x * (3 - 2 * x);

/** Interpolation Catmull-Rom d'une liste de sections. */
function sampleProfile(pts, u) {
  const n = pts.length - 1, x = u * n, i = Math.min(n - 1, Math.floor(x)), t = x - i;
  const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
  const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  return p1.map((_, k) => cr(p0[k] ?? 0, p1[k] ?? 0, p2[k] ?? 0, p3[k] ?? 0));
}

/**
 * Surface « anneaux » : sections elliptiques [y, rx, rz, cx, cz] le long de Y, coins arrondis (superellipse),
 * modulation optionnelle du rayon (matelassage, plis), extrémités fermées.
 */
function rings(T, key, pts, { seg = 18, rad = 20, sq = 2, mod = null, capTop = true, capBot = true } = {}) {
  if (GEO.has(key)) return GEO.get(key);
  const pos = [], idx = [];
  for (let j = 0; j <= seg; j++) {
    const u = j / seg, [y, rx, rz, cx = 0, cz = 0] = sampleProfile(pts, u);
    for (let i = 0; i <= rad; i++) {
      const a = (i / rad) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const e = 2 / sq, m = mod ? mod(u, a) : 1;
      pos.push(cx + rx * m * Math.sign(c) * Math.abs(c) ** e, y, cz + rz * m * Math.sign(s) * Math.abs(s) ** e);
    }
  }
  const row = rad + 1;
  const up = pts[pts.length - 1][0] > pts[0][0];              // profil montant : on inverse l'ordre des faces
  const tri = (a, b, c) => (up ? idx.push(a, c, b) : idx.push(a, b, c));
  for (let j = 0; j < seg; j++) for (let i = 0; i < rad; i++) {
    const a = j * row + i, b = a + row;
    tri(a, a + 1, b); tri(a + 1, b + 1, b);
  }
  const cap = (j, flip) => {
    const [y, , , cx = 0, cz = 0] = sampleProfile(pts, j / seg);
    const c = pos.length / 3; pos.push(cx, y, cz);
    for (let i = 0; i < rad; i++) { const a = j * row + i; flip ? tri(c, a + 1, a) : tri(c, a, a + 1); }
  };
  if (capBot) cap(seg, false);
  if (capTop) cap(0, true);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  GEO.set(key, g); return g;
}

function cached(key, make) { if (!GEO.has(key)) GEO.set(key, make()); return GEO.get(key); }
function tube(T, key, points, r, seg = 24, rs = 8) {
  return cached(key, () => new T.TubeGeometry(new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p))), seg, r, rs, false));
}

/** Matériaux partagés. Types : skin, fabric, nylon, denim, leather, metal, hair, eye, flat. */
function material(T, type, color) {
  const key = `${type}|${color}`;
  if (MAT.has(key)) return MAT.get(key);
  const c = new T.Color(color);
  let m;
  switch (type) {
    case 'skin': m = new T.MeshPhysicalMaterial({ color: c, roughness: .52, sheen: .35, sheenRoughness: .6, sheenColor: new T.Color('#ff9f80').multiplyScalar(.35), clearcoat: .08, clearcoatRoughness: .5 }); break;
    case 'nylon': m = new T.MeshPhysicalMaterial({ color: c, roughness: .34, clearcoat: .6, clearcoatRoughness: .25 }); break;
    case 'fabric': m = new T.MeshPhysicalMaterial({ color: c, roughness: .88, sheen: .8, sheenRoughness: .7, sheenColor: c.clone().lerp(new T.Color('#ffffff'), .35) }); break;
    case 'denim': m = new T.MeshPhysicalMaterial({ color: c, roughness: .82, sheen: .5, sheenColor: new T.Color('#9fb3ff') }); break;
    case 'leather': m = new T.MeshPhysicalMaterial({ color: c, roughness: .42, clearcoat: .35, clearcoatRoughness: .4 }); break;
    case 'rubber': m = new T.MeshStandardMaterial({ color: c, roughness: .7 }); break;
    case 'metal': m = new T.MeshStandardMaterial({ color: c, roughness: .22, metalness: 1 }); break;
    case 'hair': m = new T.MeshPhysicalMaterial({ color: c, roughness: .55, sheen: 1, sheenRoughness: .35, sheenColor: c.clone().lerp(new T.Color('#ffffff'), .25) }); break;
    case 'eye': m = new T.MeshPhysicalMaterial({ color: c, roughness: .08, clearcoat: 1, clearcoatRoughness: .05 }); break;
    case 'glass': m = new T.MeshPhysicalMaterial({ color: c, roughness: .05, metalness: .3, clearcoat: 1, transparent: true, opacity: .82 }); break;
    default: m = new T.MeshStandardMaterial({ color: c, roughness: .6 });
  }
  MAT.set(key, m); return m;
}

/* ---------- Tête sculptée ---------- */

const gauss = (d2, s) => Math.exp(-d2 / (2 * s * s));
/** Déformation de la sphère unité en tête (forme crânienne + visage), réutilisée pour la calotte de cheveux. */
function headShape(x, y, z, f) {
  let X = x * .8, Y = y * 1.02, Z = z * .9;
  // arrière du crâne plus plein, front droit
  if (z < 0) Z *= 1.06;
  // mâchoire : plus étroite vers le bas ; menton
  if (y < 0) {
    const k = Math.min(1, -y / .95);
    X *= lerp(1, .7 + f.jaw * .12, smooth(k));
    Z *= lerp(1, .82, smooth(k)) * (z > 0 ? 1 : .9);
    if (z > 0) Z += .07 * gauss((y + .78) ** 2 + x * x * 2, .16);                    // menton
  }
  // pommettes, arcades, orbites, nez
  if (z > 0) {
    for (const s of [-1, 1]) {
      X += s * .035 * gauss((x - s * .55) ** 2 + (y + .12) ** 2, .14) * (x * s > 0 ? 1 : 0);
      Z += .03 * gauss((x - s * .34) ** 2 + (y - .24) ** 2 * 4, .13);                // arcade
      Z -= .075 * gauss((x - s * .34) ** 2 * 1.4 + (y - .07) ** 2 * 1.6, .13);       // orbite
    }
    const nose = .16 + f.nose * .08;
    Z += nose * gauss(x * x * 7 + (y + .12) ** 2 * .9, .17) * Math.max(0, 1 - Math.abs(y + .12) * 1.7);   // arête du nez
    Z += .09 * gauss(x * x * 2.2 + (y + .27) ** 2 * 7, .16);                                                 // bout et ailes du nez
    Z += (.025 + f.lips * .02) * gauss(x * x * 3 + (y + .5) ** 2 * 9, .2);                                   // bouche (volume des lèvres)
  }
  return [X, Y, Z];
}
function headGeo(T, f, key, opts = {}) {
  return cached(key, () => {
    const g = new T.SphereGeometry(1, 64, 48);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = headShape(p.getX(i), p.getY(i), p.getZ(i), f);
      p.setXYZ(i, x * (opts.scale || 1), y * (opts.scale || 1), z * (opts.scale || 1));
    }
    if (opts.keep) {   // garder une partie (calotte de cheveux) : filtre les triangles
      const src = g.index.array, out = [];
      const ok = (i) => opts.keep(p.getX(i), p.getY(i), p.getZ(i));
      for (let t = 0; t < src.length; t += 3) if (ok(src[t]) && ok(src[t + 1]) && ok(src[t + 2])) out.push(src[t], src[t + 1], src[t + 2]);
      g.setIndex(out);
    }
    g.computeVertexNormals();
    return g;
  });
}

/* ---------- Construction d'un avatar ---------- */

/**
 * Génère un avatar complet.
 * @param {typeof import('three')} T
 * @param {object} def définition (voir AVATAR_LIBRARY + resolveDef)
 * @returns {{ root: THREE.Group, joints: Record<string, THREE.Object3D>, dims: object, def: object }}
 */
export function generateAvatar(T, def) {
  const f = def.sex === 'f';
  const H = def.body.height, k = H / 1.76;                  // échelle globale
  const bw = .9 + def.body.build * .2;                       // corpulence
  const shW = (f ? .168 : .195) * k * def.body.shoulders, hipW = (f ? .108 : .094) * k * def.body.hips;
  const D = {   // longueurs (canon stylisé ≈ 6,6 têtes)
    hips: 1.0 * k, spine: .11 * k, chest: .2 * k, neck: .14 * k, headR: .118 * k * (f ? .98 : 1),
    upper: .29 * k, fore: .255 * k, hand: .18 * k, thigh: .425 * k, shin: .435 * k, ankle: .075 * k,
  };
  const root = new T.Group(); root.name = def.id || 'avatar';
  const J = {};
  const pivot = (name, parent, x, y, z) => { const o = new T.Group(); o.name = name; o.position.set(x, y, z); parent.add(o); J[name] = o; return o; };
  const mesh = (geo, mat, parent, x = 0, y = 0, z = 0, sc = null, rot = null) => {
    const m = new T.Mesh(geo, mat); m.position.set(x, y, z); if (sc) m.scale.set(...sc); if (rot) m.rotation.set(...rot);
    m.castShadow = false; m.receiveShadow = false; parent.add(m); return m;
  };
  const skin = material(T, 'skin', def.skin);
  const sk = `${def.sex}|${k.toFixed(3)}|${bw.toFixed(2)}|${def.body.shoulders}|${def.body.hips}`;   // clé de géométrie du corps

  // ---- Squelette (pivots) ----
  const hips = pivot('hips', root, 0, D.hips, 0);
  const spine = pivot('spine', hips, 0, .06 * k, 0);
  const chest = pivot('chest', spine, 0, D.spine + .06 * k, 0);
  const neck = pivot('neck', chest, 0, D.chest + .01 * k, -.005);
  const head = pivot('head', neck, 0, .06 * k, .012 * k);
  for (const [n, s] of [['L', 1], ['R', -1]]) {
    const clav = pivot('clav' + n, chest, s * .03 * k, D.chest - .025 * k, -.01);
    const sh = pivot('shoulder' + n, clav, s * (shW - .03 * k), -.012 * k, 0);
    const el = pivot('elbow' + n, sh, 0, -D.upper, 0);
    pivot('wrist' + n, el, 0, -D.fore, 0);
    const hp = pivot('hip' + n, hips, s * hipW, -.065 * k, 0); hp.rotation.order = 'ZYX';
    const kn = pivot('knee' + n, hp, 0, -D.thigh, 0);
    pivot('ankle' + n, kn, 0, -D.shin, 0);
    sh.rotation.order = 'ZXY';
  }

  // ---- Corps : profils anatomiques ----
  // bassin (hanches, fessiers) — plus large chez la femme
  const pelvis = rings(T, `pelvis|${sk}`, [
    [-.14 * k, hipW * 1.05, .085 * k * bw, 0, -.005], [-.09 * k, hipW * 1.75 * bw, .1 * k * bw, 0, -.012], [-.02 * k, hipW * 1.9 * bw, .108 * k * bw, 0, -.01],
    [.05 * k, (f ? .128 : .132) * k * bw, .1 * k * bw], [.1 * k, (f ? .112 : .13) * k * bw, .092 * k * bw]], { sq: 2.3 });
  mesh(pelvis, skin, hips);
  // abdomen et taille
  const abdo = rings(T, `abdo|${sk}`, [[-.02 * k, (f ? .112 : .13) * k * bw, .09 * k * bw], [.06 * k, (f ? .105 : .128) * k * bw, .088 * k * bw, 0, .006], [.15 * k, (f ? .118 : .14) * k * bw, .09 * k * bw, 0, .004]], { sq: 2.2, capTop: false, capBot: false });
  mesh(abdo, skin, spine);
  // thorax (cage, pectoraux, dos), épaules (deltoïdes) et poitrine
  const thorax = rings(T, `thorax|${sk}`, [[-.02 * k, (f ? .118 : .14) * k * bw, .09 * k * bw], [.07 * k, (f ? .128 : .155) * k * bw, .1 * k * bw, 0, .008], [.15 * k, shW * .86, .1 * k * bw, 0, .006], [.21 * k, shW * .62, .075 * k, 0, -.008], [.25 * k, .06 * k, .05 * k, 0, -.01]], { sq: 2.4 });
  mesh(thorax, skin, chest);
  const delt = cached(`delt|${sk}`, () => new T.SphereGeometry(.058 * k * bw, 20, 16));
  if (f) {
    const bust = cached(`bust|${sk}`, () => new T.SphereGeometry(.058 * k, 20, 16));
    for (const s of [-1, 1]) mesh(bust, skin, chest, s * .056 * k, .11 * k, .07 * k, [1, .9, .82]);
  }
  // cou
  mesh(rings(T, `neck|${sk}`, [[0, .05 * k, .052 * k], [.07 * k, .045 * k, .046 * k], [.13 * k, .044 * k, .045 * k]], { capTop: false }), skin, neck, 0, -.02 * k, 0);
  // membres : profils musculaires (deltoïde, biceps/triceps, avant-bras, quadriceps, mollet)
  const upperArm = rings(T, `upperArm|${sk}`, [[0, .047 * k * bw, .05 * k * bw], [-.06 * k, .046 * k * bw, .047 * k * bw], [-.14 * k, .042 * k * bw, .044 * k * bw, 0, .003], [-.23 * k, .035 * k, .036 * k], [-D.upper, .033 * k, .034 * k]], { rad: 16 });
  const foreArm = rings(T, `foreArm|${sk}`, [[0, .034 * k, .035 * k], [-.06 * k, .037 * k * bw, .033 * k], [-.17 * k, .029 * k, .024 * k], [-D.fore, .024 * k, .018 * k]], { rad: 16 });
  const thigh = rings(T, `thigh|${sk}`, [[.04 * k, .085 * k * bw, .085 * k * bw], [-.06 * k, .08 * k * bw, .078 * k * bw, f ? -.005 : 0], [-.22 * k, .065 * k * bw, .064 * k * bw, 0, .005], [-.36 * k, .05 * k, .052 * k, 0, .008], [-D.thigh, .045 * k, .047 * k]], { rad: 18 });
  const shin = rings(T, `shin|${sk}`, [[0, .046 * k, .047 * k], [-.1 * k, .05 * k * bw, .053 * k * bw, 0, -.012], [-.22 * k, .04 * k, .04 * k, 0, -.006], [-.36 * k, .03 * k, .03 * k], [-D.shin, .028 * k, .03 * k]], { rad: 16 });
  const jointBall = (r, key) => cached(`ball|${key}|${r.toFixed(4)}`, () => new T.SphereGeometry(r, 16, 12));
  for (const n of ['L', 'R']) {
    const s = n === 'L' ? 1 : -1;
    mesh(delt, skin, J['shoulder' + n], s * .012 * k, -.005, 0, [1, 1.05, 1]);
    mesh(upperArm, skin, J['shoulder' + n]);
    mesh(jointBall(.034 * k, 'elbow'), skin, J['elbow' + n]);
    mesh(foreArm, skin, J['elbow' + n]);
    mesh(thigh, skin, J['hip' + n]);
    mesh(jointBall(.047 * k, 'knee'), skin, J['knee' + n]);
    mesh(shin, skin, J['knee' + n]);
    buildHand(T, J, n, s, k, skin, mesh, pivot, D);
  }

  // ---- Tête et visage ----
  const R = D.headR;
  const hc = new T.Group(); hc.position.set(0, R * .82, .008); head.add(hc); J.headCenter = hc;
  const fk = `${def.face.jaw}|${def.face.nose}|${def.face.lips}`;
  mesh(headGeo(T, def.face, `head|${fk}`), skin, hc, 0, 0, 0, [R, R, R]);
  buildFace(T, hc, R, def, mesh, skin);
  buildHair(T, hc, R, def, mesh);

  // ---- Vêtements, chaussures, accessoires ----
  buildTop(T, J, def, k, bw, shW, D, mesh, sk);
  buildBottom(T, J, def, k, bw, hipW, D, mesh, sk, skin);
  buildShoes(T, J, def, k, mesh);
  buildAccessories(T, J, hc, R, def, k, mesh);

  mergeByPivot(T, root);
  root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  return { root, joints: J, dims: D, def };
}

/* ---------- Fusion (moins d'appels de dessin sur iPhone) ---------- */
/** Regroupe, pour chaque articulation, ses maillages directs de même matériau en un seul. */
function mergeByPivot(T, root) {
  const groups = [];
  root.traverse((o) => { if (!o.isMesh && o.children.some((c) => c.isMesh)) groups.push(o); });
  for (const g of groups) {
    const byMat = new Map();
    for (const c of g.children) if (c.isMesh) { if (!byMat.has(c.material)) byMat.set(c.material, []); byMat.get(c.material).push(c); }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      let nv = 0, ni = 0;
      for (const m of list) { nv += m.geometry.attributes.position.count; ni += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count; }
      const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint32Array(ni);
      let vo = 0, io = 0;
      const v = new T.Vector3(), n = new T.Vector3(), nm = new T.Matrix3();
      for (const m of list) {
        m.updateMatrix(); nm.getNormalMatrix(m.matrix);
        const P = m.geometry.attributes.position, N = m.geometry.attributes.normal;
        for (let i = 0; i < P.count; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(m.matrix); pos.set([v.x, v.y, v.z], (vo + i) * 3);
          n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor.set([n.x, n.y, n.z], (vo + i) * 3);
        }
        const I = m.geometry.index;
        if (I) for (let i = 0; i < I.count; i++) idx[io++] = I.getX(i) + vo; else for (let i = 0; i < P.count; i++) idx[io++] = i + vo;
        vo += P.count; g.remove(m);
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3)); geo.setIndex(new T.BufferAttribute(idx, 1));
      geo.userData.merged = true;
      g.add(new T.Mesh(geo, mat));
    }
  }
}

/** Libère les géométries fusionnées propres à un avatar (les géométries partagées restent en cache). */
export function disposeAvatar(av) {
  av?.root?.traverse((o) => { if (o.isMesh && o.geometry.userData.merged) o.geometry.dispose(); });
  av?.root?.removeFromParent();
}

/* ---------- Mains : paume + doigts articulés (3 phalanges) ---------- */
function buildHand(T, J, n, s, k, skin, mesh, pivot, D) {
  const w = J['wrist' + n];
  const palm = rings(T, `palm|${k.toFixed(3)}`, [[0, .026 * k, .016 * k], [-.03 * k, .036 * k, .016 * k], [-.07 * k, .038 * k, .014 * k], [-.085 * k, .034 * k, .012 * k]], { rad: 14, sq: 2.6 });
  mesh(palm, skin, w, 0, 0, .002);
  const fingers = [[-.026, .044, .9], [-.009, .05, 1], [.009, .048, .97], [.025, .038, .82]];   // x (de l'index vers l'auriculaire), longueur, épaisseur
  fingers.forEach(([fx, L, th], fi) => {
    let parent = pivot(`finger${fi + 2}-1${n}`, w, -s * fx * k * -1, -.083 * k, .002);
    const lens = [L * .45, L * .33, L * .27];
    lens.forEach((len, j) => {
      const r = (.0095 - j * .0012) * th * k;
      const g = cached(`phal|${(len * k).toFixed(4)}|${r.toFixed(4)}`, () => { const c = new T.CapsuleGeometry(r, len * k, 4, 10); c.translate(0, -len * k / 2, 0); return c; });
      mesh(g, skin, parent);
      if (j < 2) parent = pivot(`finger${fi + 2}-${j + 2}${n}`, parent, 0, -len * k, 0);
    });
  });
  // pouce : 2 phalanges, orienté vers l'avant et l'intérieur
  let th = pivot(`finger1-1${n}`, w, s * -.03 * k * -1, -.02 * k, .016 * k);
  th.rotation.set(-.5, 0, s * .55);
  [.032, .026].forEach((len, j) => {
    const r = (.0115 - j * .0012) * k;
    const g = cached(`thumb|${j}|${k.toFixed(3)}`, () => { const c = new T.CapsuleGeometry(r, len * k, 4, 10); c.translate(0, -len * k / 2, 0); return c; });
    mesh(g, skin, th);
    if (j < 1) th = pivot(`finger1-2${n}`, th, 0, -len * k, 0);
  });
}

/* ---------- Visage ---------- */
function buildFace(T, hc, R, def, mesh, skin) {
  const f = def.sex === 'f', es = def.face.eyes;
  const white = material(T, 'eye', '#f4f1ec'), iris = material(T, 'eye', f ? '#4a2a17' : '#3b2416'), pupil = material(T, 'eye', '#050505');
  const dark = material(T, 'flat', '#120c0a'), lip = material(T, 'skin', new T.Color(def.skin).lerp(new T.Color(f ? '#8a3a3a' : '#5e2f29'), f ? .45 : .35).getStyle());
  const er = .118 * R * es;
  const eyeG = cached(`eye|${er.toFixed(5)}`, () => new T.SphereGeometry(er, 24, 18));
  const irisG = cached(`iris|${er.toFixed(5)}`, () => new T.SphereGeometry(er * 1.003, 24, 12, 0, Math.PI * 2, 0, .55));
  const pupG = cached(`pup|${er.toFixed(5)}`, () => new T.SphereGeometry(er * 1.006, 20, 8, 0, Math.PI * 2, 0, .24));
  const lidG = cached(`lid|${er.toFixed(5)}`, () => new T.SphereGeometry(er * 1.07, 24, 12, 0, Math.PI * 2, 0, 1.25));
  const lowG = cached(`low|${er.toFixed(5)}`, () => new T.SphereGeometry(er * 1.05, 24, 8, 0, Math.PI * 2, Math.PI - .55, .55));
  const hlG = cached('hl', () => new T.SphereGeometry(1, 8, 6));
  for (const s of [-1, 1]) {
    const ex = s * .34 * R, ey = .07 * R, ez = .78 * R;
    const g = new T.Group(); g.position.set(ex, ey, ez); hc.add(g);
    mesh(eyeG, white, g);
    const look = new T.Group(); look.rotation.x = Math.PI / 2; g.add(look);          // iris tourné vers l'avant (+Z)
    mesh(irisG, iris, look); mesh(pupG, pupil, look);
    mesh(hlG, white, g, -s * er * .28, er * .32, er * .93, [er * .13, er * .13, er * .06]);
    mesh(lidG, skin, g, 0, 0, 0, null, [-.55, 0, 0]);                                  // paupière supérieure
    mesh(lowG, skin, g, 0, 0, 0, null, [.25, 0, 0]);                                   // paupière inférieure
    // cils (ligne fine sur le bord de la paupière)
    const lash = []; for (let i = 0; i <= 6; i++) { const a = Math.PI * (.08 + .84 * i / 6); lash.push([Math.cos(a) * er * 1.06, Math.sin(a) * er * .35 + er * .18, Math.sin(a) * er * .96 + er * .1]); }
    const lg = tube(T, `lash|${er.toFixed(5)}|${f}`, lash, er * (f ? .085 : .055), 16, 5);
    mesh(lg, dark, g);
    // sourcil
    const bw = f ? .028 * R : .036 * R;
    const bg = tube(T, `brow|${R.toFixed(4)}|${f}|${s}`, [[s * .14 * R, .3 * R, .9 * R], [s * .3 * R, .35 * R, .86 * R], [s * .46 * R, .3 * R, .74 * R]], bw, 14, 6);
    mesh(bg, dark, hc);
    // narine
    mesh(hlG, dark, hc, s * .07 * R, -.25 * R, .94 * R, [.022 * R, .016 * R, .02 * R]);
    // oreille (ellipsoïde + hélix)
    const ear = cached(`ear|${R.toFixed(4)}`, () => new T.SphereGeometry(.15 * R, 16, 12));
    mesh(ear, skin, hc, s * .79 * R, -.02 * R, -.02 * R, [.42, 1, .72], [0, s * .35, 0]);
    const helix = cached(`helix|${R.toFixed(4)}`, () => new T.TorusGeometry(.12 * R, .025 * R, 6, 16, Math.PI * 1.3));
    mesh(helix, skin, hc, s * .83 * R, -.0 * R, -.02 * R, [1, 1.3, 1], [0, s * Math.PI / 2, Math.PI * .4]);
  }
  // lèvres : supérieure (arc de Cupidon), inférieure plus pleine, commissure
  const L = def.face.lips;
  const lu = tube(T, `lipU|${R.toFixed(4)}|${L}`, [[-.15 * R, -.47 * R, .84 * R], [-.06 * R, -.445 * R, .925 * R], [0, -.455 * R, .935 * R], [.06 * R, -.445 * R, .925 * R], [.15 * R, -.47 * R, .84 * R]], (.022 + L * .012) * R, 16, 8);
  const ll = tube(T, `lipL|${R.toFixed(4)}|${L}`, [[-.12 * R, -.5 * R, .85 * R], [0, -.53 * R, .915 * R], [.12 * R, -.5 * R, .85 * R]], (.028 + L * .016) * R, 14, 8);
  mesh(lu, lip, hc); mesh(ll, lip, hc);
  mesh(tube(T, `mouth|${R.toFixed(4)}`, [[-.15 * R, -.48 * R, .84 * R], [0, -.482 * R, .925 * R], [.15 * R, -.48 * R, .84 * R]], .008 * R, 12, 4), dark, hc);
}

/* ---------- Coiffures ---------- */
function buildHair(T, hc, R, def, mesh) {
  const hm = material(T, 'hair', def.hairColor);
  const style = def.hair;
  const front = (x, y, z) => z > .25 && y < .5 + (Math.abs(x) * .1);
  // calotte qui suit la forme du crâne (ligne frontale et tempes respectées)
  const capKeep = (lo) => (x, y, z) => {
    const nx = x / .8, nz = z / .9;
    if (front(nx, y, nz) && y < .45) return false;            // front dégagé
    if (Math.abs(nx) > .55 && y < .05 && nz > -.2) return false; // tempes / oreilles
    return y > lo - (nz < 0 ? .45 : 0);
  };
  const cap = (lo, sc) => mesh(headGeo(T, def.face, `cap|${lo}|${sc}|${def.face.jaw}|${def.face.nose}|${def.face.lips}`, { scale: sc, keep: capKeep(lo) }), hm, hc, 0, 0, 0, [R, R, R]);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (style === 'fade') { cap(.1, 1.035); mesh(cached(`fadeTop|${R.toFixed(4)}`, () => new T.SphereGeometry(R * .74, 24, 12, 0, Math.PI * 2, 0, 1.1)), hm, hc, 0, R * .3, -.02 * R, [1.04, .8, 1.08]); return; }
  if (style === 'afro') { cap(.05, 1.03); const g = cached(`afro|${R.toFixed(4)}`, () => { const s = new T.SphereGeometry(R * 1.32, 40, 28); const p = s.attributes.position; for (let i = 0; i < p.count; i++) { const v = new T.Vector3(p.getX(i), p.getY(i), p.getZ(i)); const nn = 1 + .035 * Math.sin(v.x * 60) * Math.sin(v.y * 55) * Math.sin(v.z * 50); p.setXYZ(i, v.x * nn, v.y * nn, v.z * nn); } s.computeVertexNormals(); return s; }); mesh(g, hm, hc, 0, R * .32, -R * .12, [1, .95, .92]); return; }
  cap(.0, 1.03);
  if (style === 'locs' || style === 'braids') {
    const n = style === 'locs' ? 70 : 44, r = (style === 'locs' ? .075 : .06) * R;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * .2, el = .3 + rnd() * 1.15;
      const dx = Math.sin(a), dz = Math.cos(a);
      if (dz > .25 && el < 1.0) continue;                       // dégage le visage
      const rx = dx * Math.cos(el) * .82 * R, rz = dz * Math.cos(el) * .9 * R + (dz > 0 ? 0 : -.04 * R), ry = Math.sin(el) * R * 1.0 + .05 * R;
      const L = (style === 'locs' ? .55 + rnd() * .35 : 1.5 + rnd() * .5) * R;
      const out = [dx * .2 * R, 0, dz > 0 ? -.35 * R : dz * .15 * R];
      const pts = [[rx, ry, rz], [rx + out[0] + dx * .12 * R, ry + .06 * R, rz + out[2] * .5], [rx + out[0] * 1.6 + dx * .16 * R, ry - L * .4, rz + out[2]], [rx + out[0] * 1.8 + dx * .16 * R, ry - L, rz + out[2] * 1.1 - .05 * R]];
      mesh(tube(T, `${style}|${R.toFixed(4)}|${i}`, pts, r, style === 'braids' ? 26 : 14, 6), hm, hc);
    }
    return;
  }
  if (style === 'ponytail') {
    mesh(tube(T, `pony|${R.toFixed(4)}`, [[0, R * .55, -R * .75], [0, R * .3, -R * 1.1], [0, -R * .4, -R * 1.15], [0, -R * 1.2, -R * .95]], R * .16, 24, 10), hm, hc);
    mesh(cached(`tie|${R.toFixed(4)}`, () => new T.TorusGeometry(R * .14, R * .04, 8, 16)), material(T, 'fabric', def.trim || '#e53950'), hc, 0, R * .5, -R * .8, null, [.6, 0, 0]);
    return;
  }
  if (style === 'bun') { mesh(cached(`bun|${R.toFixed(4)}`, () => new T.SphereGeometry(R * .34, 24, 18)), hm, hc, 0, R * 1.0, -R * .38); return; }
  if (style === 'long') {
    const g = rings(T, `long|${R.toFixed(4)}`, [[R * .4, R * .82, R * .8, 0, -R * .1], [-R * .2, R * .92, R * .62, 0, -R * .28], [-R * 1.1, R * .9, R * .3, 0, -R * .5], [-R * 2, R * .8, R * .2, 0, -R * .5]], { rad: 28, sq: 2, capTop: false, capBot: true, mod: (u, a) => (Math.sin(a) > .35 && u > .05 ? .001 : 1) });
    mesh(g, hm, hc);
  }
}

/* ---------- Hauts ---------- */
function buildTop(T, J, def, k, bw, shW, D, mesh, sk) {
  const type = def.top, f = def.sex === 'f';
  const mt = type === 'puffer' || type === 'bomber' ? material(T, 'nylon', def.topColor) : material(T, 'fabric', def.topColor);
  const trim = material(T, type === 'puffer' ? 'nylon' : 'fabric', def.trim || def.topColor);
  const P = type === 'puffer' ? .026 * k : type === 'hoodie' || type === 'bomber' ? .016 * k : .006 * k;
  const quilt = type === 'puffer' ? (u) => 1 + .085 * Math.abs(Math.sin(u * Math.PI * 5.5)) ** .6 : null;
  const tk = `${sk}|${type}`;
  const crop = type === 'crop';
  const base = crop ? .09 * k : -.05 * k;       // bas du vêtement, dans le repère du bassin
  // torse (du bassin au cou), rattaché au thorax, avec le bas rattaché au bassin
  const torsoTop = rings(T, `top_chest|${tk}`, [[-.03 * k, (f ? .12 : .143) * k * bw + P, .093 * k * bw + P], [.07 * k, (f ? .13 : .158) * k * bw + P, .104 * k * bw + P, 0, .008], [.15 * k, shW * .88 + P, .104 * k * bw + P, 0, .006], [.215 * k, shW * .62 + P * .7, .078 * k + P * .6, 0, -.008], [.25 * k + (type === 'puffer' || type === 'hoodie' ? .03 * k : 0), .068 * k + P * .6, .058 * k + P * .5, 0, -.01]], { sq: 2.4, mod: quilt ? (u) => quilt(u + .1) : null, capTop: false });
  mesh(torsoTop, mt, J.chest);
  if (f) { const bt = cached(`top_bust|${tk}`, () => new T.SphereGeometry(.058 * k + P + .004, 20, 16)); for (const s of [-1, 1]) mesh(bt, mt, J.chest, s * .056 * k, .11 * k, .07 * k, [1, .9, .82]); }
  if (!crop) {
    const lower = rings(T, `top_abdo|${tk}`, [[-.02 * k, (f ? .116 : .133) * k * bw + P, .092 * k * bw + P], [.06 * k, (f ? .11 : .132) * k * bw + P, .092 * k * bw + P, 0, .006], [.16 * k, (f ? .12 : .143) * k * bw + P, .093 * k * bw + P]], { sq: 2.2, mod: quilt, capTop: false, capBot: false });
    mesh(lower, mt, J.spine);
    const hem = rings(T, `top_hem|${tk}`, [[base, (f ? .122 : .136) * k * bw + P * 1.05, .1 * k * bw + P], [.06 * k, (f ? .118 : .134) * k * bw + P, .094 * k * bw + P], [.12 * k, (f ? .114 : .132) * k * bw + P, .092 * k * bw + P]], { sq: 2.3, mod: quilt, capTop: false, capBot: false });
    mesh(hem, mt, J.hips);
    if (type === 'hoodie' || type === 'bomber' || type === 'puffer') mesh(rings(T, `top_band|${tk}`, [[base - .012 * k, (f ? .124 : .138) * k * bw + P, .102 * k * bw + P], [base + .02 * k, (f ? .123 : .137) * k * bw + P, .101 * k * bw + P]], { sq: 2.3, capTop: false, capBot: false }), trim, J.hips);
  }
  // manches
  const long = type !== 'tee' && type !== 'crop';
  const sleeveU = rings(T, `top_su|${tk}`, [[.02 * k, .062 * k * bw + P, .064 * k * bw + P], [-.1 * k, .05 * k * bw + P, .052 * k * bw + P], [-(long ? D.upper : .12 * k), .042 * k + P * (long ? 1 : .6), .043 * k + P * (long ? 1 : .6)]], { rad: 16, mod: quilt ? (u) => quilt(u * .6) : null, capBot: !long });
  const sleeveF = long ? rings(T, `top_sf|${tk}`, [[.02 * k, .042 * k + P, .043 * k + P], [-.08 * k, .043 * k + P, .04 * k + P], [-D.fore + .03 * k, .033 * k + P * .8, .03 * k + P * .8]], { rad: 16, mod: quilt ? (u) => quilt(u * .5 + .3) : null, capBot: false }) : null;
  const ball = long ? cached(`top_el|${tk}`, () => new T.SphereGeometry(.043 * k + P, 16, 12)) : null;
  const cuff = long ? rings(T, `top_cuff|${tk}`, [[-D.fore + .035 * k, .034 * k + P * .6, .031 * k + P * .6], [-D.fore + .005 * k, .031 * k + P * .4, .028 * k + P * .4]], { rad: 16, capTop: false, capBot: false }) : null;
  const shBall = cached(`top_sh|${tk}`, () => new T.SphereGeometry(.06 * k * bw + P * .75, 18, 14));
  for (const n of ['L', 'R']) {
    const s = n === 'L' ? 1 : -1;
    mesh(shBall, mt, J['shoulder' + n], s * .01 * k, 0, 0);
    mesh(sleeveU, mt, J['shoulder' + n]);
    if (long) { mesh(ball, mt, J['elbow' + n]); mesh(sleeveF, mt, J['elbow' + n]); mesh(cuff, trim, J['elbow' + n]); }
  }
  if (type === 'puffer' || type === 'bomber') {
    mesh(rings(T, `zip|${tk}`, [[0, .004, .004], [.24 * k, .004, .004]], { rad: 6 }), trim, J.spine, 0, -.02 * k, .1 * k * bw + P + .006);
    mesh(rings(T, `collar|${tk}`, [[0, .07 * k + P * .8, .062 * k + P * .7], [.06 * k, .062 * k + P * .6, .056 * k + P * .55]], { rad: 18, capTop: false, capBot: false }), type === 'bomber' ? trim : mt, J.neck, 0, -.03 * k, -.005);
  }
  if (type === 'hoodie') {
    // capuche posée dans le dos, poche kangourou, cordons
    mesh(cached(`hood|${tk}`, () => new T.SphereGeometry(.11 * k, 20, 14, 0, Math.PI * 2, 0, Math.PI * .6)), mt, J.chest, 0, .2 * k, -.085 * k, [1.1, .7, .8], [-1.9, 0, 0]);
    mesh(rings(T, `pocket|${tk}`, [[0, .085 * k, .01 * k], [.09 * k, .075 * k, .01 * k]], { sq: 3, rad: 12 }), mt, J.spine, 0, -.03 * k, .095 * k * bw + P);
    for (const s of [-1, 1]) mesh(tube(T, `cord|${tk}|${s}`, [[s * .03 * k, .23 * k, .08 * k], [s * .035 * k, .14 * k, .118 * k], [s * .04 * k, .06 * k, .122 * k]], .0035 * k, 10, 4), trim, J.chest);
  }
}

/* ---------- Bas ---------- */
function buildBottom(T, J, def, k, bw, hipW, D, mesh, sk, skin) {
  const type = def.bottom, f = def.sex === 'f';
  const m = type === 'jeans' ? material(T, 'denim', def.bottomColor) : material(T, 'fabric', def.bottomColor);
  const bk = `${sk}|${type}`;
  const wide = type === 'cargo' ? 1 : type === 'jeans' ? .5 : .3;
  // ceinture + bassin (hanches et fessiers conservés)
  mesh(rings(T, `b_pelvis|${bk}`, [[-.15 * k, hipW * 1.12 + .02 * k, .095 * k * bw + .012], [-.09 * k, hipW * 1.8 * bw + .012, .108 * k * bw + .012, 0, -.012], [-.02 * k, hipW * 1.95 * bw + .011, .114 * k * bw + .011, 0, -.01], [.05 * k, (f ? .132 : .136) * k * bw + .01, .104 * k * bw + .01], [.1 * k, (f ? .118 : .134) * k * bw + .012, .097 * k * bw + .012]], { sq: 2.3 }), m, J.hips);
  if (type === 'skirt') {
    const sg = rings(T, `skirt|${bk}`, [[.08 * k, (f ? .122 : .14) * k * bw + .014, .1 * k * bw + .014], [-.05 * k, hipW * 2 * bw + .02, .13 * k * bw + .02], [-.3 * k, hipW * 2.9 * bw, .2 * k * bw]], { rad: 40, capTop: false, capBot: false, mod: (u, a) => 1 + .045 * u * Math.abs(Math.sin(a * 9)) });   // plis
    mesh(sg, m, J.hips);
    return;
  }
  const legU = rings(T, `b_thigh|${bk}`, [[.05 * k, .092 * k * bw + .014, .092 * k * bw + .014], [-.08 * k, .088 * k * bw + .012 + wide * .006, .084 * k * bw + .012], [-.26 * k, .072 * k * bw + .012 + wide * .012, .07 * k * bw + .012 + wide * .01, 0, .005], [-D.thigh, .058 * k + .012 + wide * .016, .06 * k + .012 + wide * .014]], { rad: 18, capBot: false });
  const legL = rings(T, `b_shin|${bk}`, [[.02 * k, .058 * k + .012 + wide * .016, .06 * k + .012 + wide * .014], [-.12 * k, .056 * k + .01 + wide * .02, .058 * k + .01 + wide * .018, 0, -.008], [-.32 * k, .046 * k + .01 + wide * (type === 'joggers' ? .0 : .026), .048 * k + .01 + wide * .024], [-D.shin + .04 * k, (type === 'joggers' ? .034 : .044) * k + .01 + wide * .03, (type === 'joggers' ? .036 : .046) * k + .01 + wide * .028]], { rad: 18, capTop: false, capBot: false, mod: (u, a) => 1 + (type === 'cargo' ? .03 * Math.sin(u * 22 + a * 3) * u : 0) });
  const kb = cached(`b_knee|${bk}`, () => new T.SphereGeometry(.058 * k + .012 + wide * .016, 16, 12));
  for (const n of ['L', 'R']) {
    const s = n === 'L' ? 1 : -1;
    mesh(legU, m, J['hip' + n]); mesh(kb, m, J['knee' + n]); mesh(legL, m, J['knee' + n]);
    if (type === 'cargo') mesh(rings(T, `pocketC|${bk}`, [[0, .012 * k, .05 * k], [-.11 * k, .012 * k, .05 * k]], { sq: 3, rad: 12 }), m, J['hip' + n], s * (.08 * k + .012), -.2 * k, 0);
    if (type === 'joggers') mesh(rings(T, `cuffJ|${bk}`, [[-D.shin + .05 * k, .036 * k + .012, .038 * k + .012], [-D.shin + .02 * k, .034 * k + .011, .036 * k + .011]], { rad: 16, capTop: false, capBot: false }), material(T, 'fabric', def.trim || def.bottomColor), J['knee' + n]);
  }
}

/* ---------- Chaussures ---------- */
function buildShoes(T, J, def, k, mesh) {
  const up = material(T, def.shoes === 'boot' ? 'leather' : 'fabric', def.shoeColor), sole = material(T, 'rubber', def.shoes === 'boot' ? '#1a1410' : '#f4f4f6'), acc = material(T, 'leather', def.shoeAccent);
  const hk = `${k.toFixed(3)}|${def.shoes}`;
  // tige (le long de Z : on construit le long de Y puis on tourne)
  const body = cached(`shoe|${hk}`, () => { const g = rings(T, `shoeR|${hk}`, [[-.06 * k, .03 * k, .03 * k, 0, -.012 * k], [-.03 * k, .048 * k, .045 * k], [.05 * k, .052 * k, .04 * k, 0, -.006 * k], [.12 * k, .046 * k, .032 * k, 0, -.012 * k], [.16 * k, .03 * k, .022 * k, 0, -.015 * k]], { rad: 18, sq: 2.2 }).clone(); g.rotateX(Math.PI / 2); return g; });
  const soleG = cached(`sole|${hk}`, () => { const g = rings(T, `soleR|${hk}`, [[-.065 * k, .034 * k, .016 * k], [0, .056 * k, .018 * k], [.1 * k, .056 * k, .016 * k], [.168 * k, .036 * k, .014 * k]], { rad: 18, sq: 2.8 }).clone(); g.rotateX(Math.PI / 2); return g; });
  const high = def.shoes !== 'sneaker';
  const collar = cached(`collarS|${hk}`, () => rings(T, `collarSR|${hk}`, [[0, .042 * k, .044 * k], [(high ? .1 : .04) * k, .04 * k, .042 * k]], { rad: 16, capTop: false }));
  for (const n of ['L', 'R']) {
    const a = J['ankle' + n];
    const foot = new T.Group(); foot.name = 'foot' + n; a.add(foot); J['foot' + n] = foot;
    mesh(body, up, foot, 0, -.035 * k, .02 * k);
    mesh(soleG, sole, foot, 0, -.068 * k, .02 * k);
    mesh(collar, up, foot, 0, -.03 * k, -.005 * k);
    mesh(cached(`toecap|${hk}`, () => new T.SphereGeometry(.04 * k, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)), acc, foot, 0, -.055 * k, .13 * k, [1.15, .7, 1]);
    mesh(cached(`stripe|${hk}`, () => new T.TorusGeometry(.05 * k, .006 * k, 6, 24, Math.PI * .9)), acc, foot, 0, -.035 * k, .04 * k, [1.02, 1, 1.6], [Math.PI / 2, 0, Math.PI * .05]);
  }
}

/* ---------- Accessoires ---------- */
function buildAccessories(T, J, hc, R, def, k, mesh) {
  const A = new Set(def.acc || []);
  const gold = material(T, 'metal', '#e9b44c'), black = material(T, 'leather', '#141418'), cm = material(T, 'fabric', def.trim || '#18171f');
  if (A.has('chain')) {
    const pts = []; for (let i = 0; i <= 12; i++) { const a = Math.PI * (i / 12 - .5) * 1.1; pts.push([Math.sin(a) * .085 * k, .22 * k - Math.cos(a) * .12 * k, .06 * k + Math.cos(a) * .065 * k + (def.top === 'puffer' ? .03 * k : .01 * k)]); }
    mesh(tube(T, `chain|${k.toFixed(3)}|${def.top}`, pts, .0045 * k, 40, 6), gold, J.chest);
    mesh(cached('medal', () => new T.CylinderGeometry(1, 1, .3, 20)), gold, J.chest, 0, .1 * k, pts[6][2] + .006, [.02 * k, .02 * k, .02 * k], [Math.PI / 2, 0, 0]);
  }
  if (A.has('cap')) {
    mesh(cached(`capCrown|${R.toFixed(4)}`, () => new T.SphereGeometry(R * 1.02, 28, 14, 0, Math.PI * 2, 0, Math.PI * .5)), cm, hc, 0, R * .2, -R * .02, [.86, .82, .95]);
    mesh(cached(`capBrim|${R.toFixed(4)}`, () => new T.CylinderGeometry(R * .55, R * .55, R * .04, 24, 1, false, -Math.PI / 2, Math.PI)), cm, hc, 0, R * .22, R * .62, [1, 1, 1.1], [.12, 0, 0]);
  }
  if (A.has('glasses')) {
    const lens = material(T, 'glass', '#1a1a24');
    for (const s of [-1, 1]) mesh(cached(`lens|${R.toFixed(4)}`, () => new T.CylinderGeometry(R * .17, R * .17, R * .02, 20)), lens, hc, s * .34 * R, .07 * R, .98 * R, [1.15, 1, .85], [Math.PI / 2, 0, 0]);
    mesh(tube(T, `bridge|${R.toFixed(4)}`, [[-.2 * R, .1 * R, .97 * R], [0, .12 * R, 1.0 * R], [.2 * R, .1 * R, .97 * R]], .012 * R, 8, 4), gold, hc);
  }
  if (A.has('headphones')) {
    mesh(cached(`hpBand|${R.toFixed(4)}`, () => new T.TorusGeometry(R * .92, R * .05, 8, 32, Math.PI)), black, hc, 0, R * .05, -.02 * R, [1, 1.08, 1]);
    for (const s of [-1, 1]) mesh(cached(`hpCup|${R.toFixed(4)}`, () => new T.CylinderGeometry(R * .26, R * .26, R * .16, 20)), black, hc, s * .9 * R, -.02 * R, -.02 * R, null, [0, 0, Math.PI / 2]);
  }
  if (A.has('earrings')) for (const s of [-1, 1]) mesh(cached(`hoop|${R.toFixed(4)}`, () => new T.TorusGeometry(R * .11, R * .015, 6, 20)), gold, hc, s * .82 * R, -.22 * R, .02 * R, null, [0, Math.PI / 2, 0]);
  if (A.has('bracelet')) mesh(cached(`brac|${k.toFixed(3)}`, () => new T.TorusGeometry(.032 * k, .005 * k, 6, 20)), gold, J.wristR, 0, .02 * k, 0, null, [Math.PI / 2, 0, 0]);
}

/** Libère toutes les ressources GPU partagées (à la fermeture définitive du module). */
export function disposeAvatarCache() {
  for (const g of GEO.values()) g.dispose?.();
  for (const m of MAT.values()) m.dispose?.();
  GEO.clear(); MAT.clear();
}
