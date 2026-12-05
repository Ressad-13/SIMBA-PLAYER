// SIMBA Avatar Animation — squelette articulé et contrôleur de poses procédural.
//
// Les poses sont décrites en termes anatomiques (abduction, flexion, rotation, inclinaison…) puis converties
// en rotations des articulations de l'avatar (simba-avatar-generator.js), avec :
//   - limites articulaires réelles (coude 0–145°, genou 0–140°, épaule, hanche, cheville, colonne répartie) ;
//   - jambes en cinématique inverse : chaque pied est posé à une position voulue (au sol ou levé),
//     la hanche, le genou et la cheville s'orientent seuls, le pied reste à plat ;
//   - lissage critique par articulation (raideurs différentes) : transitions douces et léger retard
//     des extrémités (mouvements secondaires), sans jamais animer le personnage d'un seul bloc.

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Amplitudes articulaires (radians). */
export const LIMITS = {
  lean: [-20 * D2R, 35 * D2R], twist: [-40 * D2R, 40 * D2R], side: [-25 * D2R, 25 * D2R],
  nod: [-35 * D2R, 40 * D2R], turn: [-70 * D2R, 70 * D2R], tilt: [-30 * D2R, 30 * D2R],
  abd: [-10 * D2R, 175 * D2R], flex: [-50 * D2R, 175 * D2R], rot: [-80 * D2R, 80 * D2R],
  elbow: [0, 145 * D2R], wflex: [-70 * D2R, 80 * D2R], wdev: [-20 * D2R, 30 * D2R],
  knee: [0, 140 * D2R], ankle: [-50 * D2R, 20 * D2R], clav: [-10 * D2R, 22 * D2R], curl: [0, 90 * D2R],
};

/** Pose neutre (debout, détendu). Unités : radians et mètres. */
export function neutralPose() {
  return {
    hips: { x: 0, y: 0, z: 0, yaw: 0, roll: 0, pitch: 0 },
    torso: { lean: .04, twist: 0, side: 0 },
    neck: { nod: 0, turn: 0, tilt: 0 },
    clav: { L: 0, R: 0 },
    arm: { L: { abd: .14, flex: .06, rot: 0, elbow: .25, wflex: .1, wdev: 0 }, R: { abd: .14, flex: .06, rot: 0, elbow: .25, wflex: .1, wdev: 0 } },
    foot: { L: { x: 0, z: 0, lift: 0, toe: 0, yaw: .08 }, R: { x: 0, z: 0, lift: 0, toe: 0, yaw: .08 } },
    curl: .45,
  };
}

/** Mélange deux poses (même structure) : a + (b − a) × k. */
export function blendPose(a, b, k) {
  if (typeof a === 'number') return a + ((b ?? a) - a) * k;
  const o = {};
  for (const key of Object.keys(a)) o[key] = blendPose(a[key], b?.[key] ?? a[key], k);
  return o;
}
/** Amplitude : rapproche la pose de la pose neutre (k < 1) ou l'accentue (k > 1). */
export function scalePose(p, k, ref = neutralPose()) { return blendPose(ref, p, k); }

/** Rig : applique les poses à un avatar généré. */
export class AvatarRig {
  /** @param {typeof import('three')} T @param {{root, joints, dims}} avatar */
  constructor(T, avatar) {
    this.T = T; this.av = avatar; this.J = avatar.joints; this.D = avatar.dims;
    this.cur = neutralPose();
    this.rest = {};
    for (const [k, o] of Object.entries(this.J)) this.rest[k] = { p: o.position.clone(), r: o.rotation.clone() };
    this.a = this.D.thigh; this.b = this.D.shin;
    this.hipW = Math.abs(this.J.hipL.position.x);
    this.ankleH = this.J.hips.position.y + this.J.hipL.position.y - this.a - this.b;   // hauteur de la cheville au repos
    this.v = new T.Vector3(); this.w = new T.Vector3();
    // raideurs du lissage (1/s) : le tronc suit vite, les extrémités un peu plus tard
    this.stiff = { hips: 22, torso: 16, neck: 11, clav: 18, arm: 13, foot: 26, curl: 8 };
  }

  reset() { this.cur = neutralPose(); this.apply(this.cur, 1, true); }

  /** Lissage critique de la pose courante vers la cible, puis application. */
  update(target, dt) {
    const step = (cur, tgt, s) => {
      const k = 1 - Math.exp(-dt * s);
      for (const key of Object.keys(cur)) {
        if (typeof cur[key] === 'number') cur[key] += ((tgt?.[key] ?? cur[key]) - cur[key]) * k;
        else step(cur[key], tgt?.[key], s);
      }
    };
    for (const part of Object.keys(this.cur)) {
      if (typeof this.cur[part] === 'number') this.cur[part] += ((target[part] ?? this.cur[part]) - this.cur[part]) * (1 - Math.exp(-dt * this.stiff[part]));
      else step(this.cur[part], target[part], this.stiff[part] || 14);
    }
    this.apply(this.cur);
  }

  apply(p) {
    const J = this.J, L = LIMITS, c = (x, n) => clamp(x, L[n][0], L[n][1]);
    // bassin
    const hr = this.rest.hips.p;
    J.hips.position.set(hr.x + p.hips.x, hr.y + p.hips.y, hr.z + p.hips.z);
    J.hips.rotation.set(p.hips.pitch, p.hips.yaw, p.hips.roll, 'YXZ');
    // colonne : 40 % lombaires, 60 % thorax (jamais sur une seule vertèbre)
    const lean = c(p.torso.lean, 'lean'), tw = c(p.torso.twist, 'twist'), sd = c(p.torso.side, 'side');
    J.spine.rotation.set(lean * .4, tw * .4, sd * .4, 'YXZ');
    J.chest.rotation.set(lean * .6, tw * .6, sd * .6, 'YXZ');
    J.neck.rotation.set(c(p.neck.nod, 'nod') * .4, c(p.neck.turn, 'turn') * .4, c(p.neck.tilt, 'tilt') * .4, 'YXZ');
    J.head.rotation.set(c(p.neck.nod, 'nod') * .6, c(p.neck.turn, 'turn') * .6, c(p.neck.tilt, 'tilt') * .6, 'YXZ');
    for (const [n, s] of [['L', 1], ['R', -1]]) {
      J['clav' + n].rotation.z = s * c(p.clav[n], 'clav');
      const a = p.arm[n];
      J['shoulder' + n].rotation.set(-c(a.flex, 'flex'), s * c(a.rot, 'rot'), s * c(a.abd, 'abd'), 'ZXY');
      J['elbow' + n].rotation.set(-c(a.elbow, 'elbow'), 0, 0);
      J['wrist' + n].rotation.set(-c(a.wflex, 'wflex'), -s * 1.25, s * c(a.wdev, 'wdev'));   // paume tournée vers le corps
      const curl = c(p.curl, 'curl');
      for (let f = 2; f <= 5; f++) for (let j = 1; j <= 3; j++) { const o = J[`finger${f}-${j}${n}`]; if (o) o.rotation.x = -curl * (j === 1 ? .8 : 1.1); }
      const th = J['finger1-2' + n]; if (th) th.rotation.x = -curl * .6;
      this.leg(n, s, p.foot[n], p.hips);
    }
  }

  /** Cinématique inverse de la jambe : cheville vers la cible (repère de l'avatar), pied à plat. */
  leg(n, s, f, hp) {
    const J = this.J, T = this.T;
    const target = this.v.set(s * this.hipW + f.x, this.ankleH + f.lift, f.z);
    this.av.root.localToWorld(target);
    J.hips.updateWorldMatrix(true, false);
    J.hips.worldToLocal(target);
    const d = target.sub(J['hip' + n].position);                 // vecteur hanche → cheville (repère du bassin)
    const a = this.a, b = this.b;
    const len = clamp(d.length(), Math.abs(a - b) + .01, a + b - .002);
    const knee = Math.PI - Math.acos(clamp((a * a + b * b - len * len) / (2 * a * b), -1, 1));
    const roll = Math.atan2(d.x, -d.y);
    const sag = Math.hypot(d.x, d.y);
    const phi = Math.atan2(d.z, sag);                             // cible vers l'avant
    const beta = Math.acos(clamp((a * a + len * len - b * b) / (2 * a * len), -1, 1));
    const hipPitch = phi + beta;                                  // le genou plie vers l'avant
    J['hip' + n].rotation.set(-hipPitch, s * (f.yaw || 0), roll, 'ZYX');
    const kn = clamp(knee, LIMITS.knee[0], LIMITS.knee[1]);
    J['knee' + n].rotation.x = kn;
    // cheville : compense pour garder le pied à plat (plus bascule voulue des orteils)
    J['ankle' + n].rotation.set(clamp(hipPitch - kn - hp.pitch + (f.toe || 0), -1.2, .9), 0, -roll - hp.roll * .9);
    void T;
  }
}
