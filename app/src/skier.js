import * as THREE from "three";

// Low-poly skier built from simple shapes, posed by joint angles that blend toward a target pose.
const POSES = {
  idle:   { knee: 0.35, lean: 0.12, arm: 0.35, elbow: -0.5, spread: 0.22, head: 0.08 },
  ski:    { knee: 0.75, lean: 0.42, arm: 0.55, elbow: -0.7, spread: 0.18, head: 0.32 },
  crouch: { knee: 1.48, lean: 0.88, arm: 0.35, elbow: -1.15, spread: 0.1, head: 0.72 },
  jump:   { knee: 0.22, lean: 0.12, arm: 2.55, elbow: -0.25, spread: 0.62, head: 0.08 },
  tuck:   { knee: 1.72, lean: 0.96, arm: 1.25, elbow: -1.72, spread: 0.02, head: 0.76 },
  land:   { knee: 1.58, lean: 0.58, arm: 0.95, elbow: -0.6, spread: 0.72, head: 0.45 },
  crash:  { knee: 0.6,  lean: -0.2, arm: 2.2,  elbow: -0.2, spread: 1.25, head: -0.3 },
  twirl:  { knee: 0.9,  lean: 0.05, arm: 1.6,  elbow: -0.2, spread: 1.35, head: 0.0 },
  cheer:  { knee: 0.15, lean: -0.05, arm: 2.95, elbow: -0.15, spread: 0.48, head: -0.15 },
};

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.7,
    metalness: 0.05,
    flatShading: true,
    ...extra,
  });
}

export function createSkier() {
  const M = {
    jacket: mat(0xff4757, { roughness: 0.68 }),
    jacket2: mat(0xffca3a, { roughness: 0.52 }),
    scarf: mat(0x14d4a8, { roughness: 0.62 }),
    scarf2: mat(0xffca3a, { roughness: 0.58 }),
    pants: mat(0x1f3168, { roughness: 0.76 }),
    skin: mat(0xf4c69e, { roughness: 0.65 }),
    helmet: mat(0x26b0ff, { roughness: 0.22, metalness: 0.12 }),
    goggle: mat(0xffd447, { emissive: 0x8a5200, emissiveIntensity: 0.55, roughness: 0.14, metalness: 0.35 }),
    dark: mat(0x1b2336, { roughness: 0.6 }),
    ski: mat(0x12d6a7, { roughness: 0.25, metalness: 0.18 }),
    skiTip: mat(0xffca3a, { roughness: 0.28, metalness: 0.15 }),
    pole: mat(0xe6edf5, { roughness: 0.28, metalness: 0.45 }),
    bib: mat(0xffffff, { roughness: 0.75 }),
  };
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);   // roll / squash
  const hips = new THREE.Group(); body.add(hips);
  const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  const cap = (r, l, m) => new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 2, 6), m);

  // pelvis
  const pelvis = box(0.45, 0.21, 0.29, M.pants); hips.add(pelvis);
  // torso
  const torso = new THREE.Group(); hips.add(torso);
  const chest = box(0.52, 0.58, 0.33, M.jacket); chest.position.y = 0.36; torso.add(chest);
  const stripe = box(0.54, 0.11, 0.35, M.jacket2); stripe.position.y = 0.28; torso.add(stripe);
  const bib = box(0.3, 0.26, 0.02, M.bib); bib.position.set(0, 0.42, -0.175); torso.add(bib);
  const backPack = box(0.32, 0.34, 0.12, M.pants); backPack.position.set(0, 0.4, 0.2); torso.add(backPack);
  const packTrim = box(0.33, 0.07, 0.13, M.jacket2); packTrim.position.set(0, 0.48, 0.205); torso.add(packTrim);
  const collar = box(0.38, 0.11, 0.31, M.scarf); collar.position.y = 0.68; torso.add(collar);

  // animated fluttering scarf (3 linked segments streaming behind the skier)
  const scarfSegs = [];
  let scarfParent = torso;
  for (let i = 0; i < 3; i++) {
    const piv = new THREE.Group();
    if (i === 0) piv.position.set(0.08, 0.66, 0.16);
    else piv.position.set(0, 0, 0.24);
    const seg = box(0.14 - i * 0.015, 0.045, 0.25, i === 2 ? M.scarf2 : M.scarf);
    seg.position.z = 0.12;
    piv.add(seg);
    scarfParent.add(piv);
    scarfSegs.push(piv);
    scarfParent = piv;
  }

  // head
  const neck = new THREE.Group(); neck.position.y = 0.72; torso.add(neck);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 0), M.skin); head.position.y = 0.17; neck.add(head);
  const helm = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.56), M.helmet);
  helm.position.y = 0.2; neck.add(helm);
  const helmStripe = box(0.07, 0.08, 0.34, M.jacket2); helmStripe.position.set(0, 0.38, 0.02); neck.add(helmStripe);
  const gog = box(0.36, 0.105, 0.085, M.goggle); gog.position.set(0, 0.2, -0.17); neck.add(gog);
  const strap = box(0.43, 0.055, 0.37, M.dark); strap.position.set(0, 0.2, 0); neck.add(strap);

  function arm(side) {
    const sh = new THREE.Group(); sh.position.set(0.32 * side, 0.6, 0); torso.add(sh);
    const up = cap(0.078, 0.26, M.jacket); up.position.y = -0.17; sh.add(up);
    const el = new THREE.Group(); el.position.y = -0.34; sh.add(el);
    const fo = cap(0.068, 0.22, M.jacket); fo.position.y = -0.14; el.add(fo);
    const cuff = box(0.13, 0.06, 0.13, M.jacket2); cuff.position.y = -0.24; el.add(cuff);
    const hand = new THREE.Mesh(new THREE.IcosahedronGeometry(0.088, 0), M.dark); hand.position.y = -0.3; el.add(hand);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.25, 5), M.pole);
    pole.position.set(0, -0.3, 0.35); pole.rotation.x = 1.25; el.add(pole);
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.02, 6), M.jacket2);
    basket.position.set(0, -0.48, 0.85); basket.rotation.x = 1.25; el.add(basket);
    return { sh, el };
  }
  function leg(side) {
    const hp = new THREE.Group(); hp.position.set(0.135 * side, -0.05, 0); hips.add(hp);
    const th = cap(0.102, 0.27, M.pants); th.position.y = -0.22; hp.add(th);
    const kn = new THREE.Group(); kn.position.y = -0.45; hp.add(kn);
    const sh = cap(0.092, 0.27, M.pants); sh.position.y = -0.2; kn.add(sh);
    const an = new THREE.Group(); an.position.y = -0.43; kn.add(an);
    const boot = box(0.165, 0.165, 0.31, M.jacket2); boot.position.set(0, -0.02, -0.03); an.add(boot);
    const ski = box(0.135, 0.042, 1.72, M.ski); ski.position.set(0, -0.12, -0.12); an.add(ski);
    const tip = box(0.135, 0.042, 0.24, M.skiTip); tip.position.set(0, -0.08, -1.03); tip.rotation.x = 0.48; an.add(tip);
    return { hp, kn, an };
  }
  const L = { arm: [arm(-1), arm(1)], leg: [leg(-1), leg(1)] };
  root.traverse((o) => { if (o.isMesh) o.castShadow = false; });

  const cur = { ...POSES.ski };
  let target = "ski", t = 0, steer = 0, crashSpin = 0, twirl = 0;
  const squash = { v: 1, vel: 0 };

  function setPose(name) { if (POSES[name]) target = name; }
  function kick(amount) { squash.vel += amount; }  // squash & stretch impulse

  function update(dt, opts = {}) {
    t += dt;
    const P = POSES[target];
    const k = 1 - Math.exp(-dt * (target === "crash" ? 6 : 12));
    for (const key in P) cur[key] += (P[key] - cur[key]) * k;
    steer += ((opts.steer || 0) - steer) * (1 - Math.exp(-dt * 9));
    const speedNorm = THREE.MathUtils.clamp((opts.speed || 0) / 14, 0, 2);

    // spring for squash/stretch
    squash.vel += (1 - squash.v) * 190 * dt; squash.vel *= Math.exp(-dt * 12); squash.v += squash.vel * dt;
    const s = THREE.MathUtils.clamp(squash.v, 0.58, 1.42);
    body.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));

    const a = cur.knee / 2;
    const legLen = 0.45;
    const sway = target === "ski" ? Math.sin(t * 6.5) * 0.045 : target === "idle" ? Math.sin(t * 2.6) * 0.02 : 0;
    const cheerHop = target === "cheer" ? Math.abs(Math.sin(t * 6)) * 0.16 : 0;
    hips.position.y = 0.16 + 2 * legLen * Math.cos(a) + 0.08 + cheerHop;
    hips.position.z = 0;
    torso.rotation.x = -cur.lean + (target === "idle" ? Math.sin(t * 2.6) * 0.03 : 0);
    torso.rotation.z = -steer * 0.18;
    neck.rotation.x = cur.head * 0.8;
    neck.rotation.y = target === "idle" ? Math.sin(t * 1.4) * 0.14 : -steer * 0.18;

    // scarf wave in wind
    const waveSpeed = 9 + speedNorm * 10;
    const lift = 0.12 + speedNorm * 0.22 + (target === "jump" || target === "tuck" ? 0.25 : 0);
    for (let i = 0; i < scarfSegs.length; i++) {
      const ph = t * waveSpeed - i * 1.1;
      scarfSegs[i].rotation.x = (i === 0 ? lift : 0.05) + Math.sin(ph) * (0.12 + speedNorm * 0.12);
      scarfSegs[i].rotation.y = -steer * 0.28 + Math.cos(ph * 0.8) * (0.14 + speedNorm * 0.08);
    }

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const lg = L.leg[i];
      lg.hp.rotation.x = a + sway * side;
      lg.kn.rotation.x = -2 * a;
      lg.an.rotation.x = a - sway * side;
      lg.hp.rotation.z = (target === "crash" ? cur.spread * 0.35 : 0.02) * side;
      const ar = L.arm[i];
      let raise = cur.arm;
      if (target === "cheer") raise += Math.sin(t * 10 + i * 1.7) * 0.28;
      if (target === "crash") raise += Math.sin(t * 17 + i * 2) * 0.8;
      ar.sh.rotation.x = raise;
      ar.sh.rotation.z = cur.spread * side + (target === "ski" ? Math.sin(t * 6.5 + i * Math.PI) * 0.05 : 0);
      ar.el.rotation.x = -cur.elbow;
    }
    // body roll into turns; crash tumble
    if (target === "twirl") {
      twirl += dt * 15;
      body.rotation.set(Math.sin(t * 7) * 0.45, twirl, Math.cos(t * 5) * 0.5);
    } else if (target === "crash") {
      crashSpin += dt * 9 * Math.max(0, 1 - crashSpin / 9);
      body.rotation.set(-crashSpin * 0.9, crashSpin * 0.4, crashSpin * 0.7);
    } else {
      crashSpin = 0; twirl = 0;
      body.rotation.set(0, -steer * 0.26, -steer * 0.36);
    }
  }
  function reset() {
    Object.assign(cur, POSES.ski); target = "ski"; crashSpin = 0; twirl = 0;
    body.rotation.set(0, 0, 0); squash.v = 1; squash.vel = 0;
  }
  return { root, setPose, kick, update, reset, get pose() { return target; } };
}
