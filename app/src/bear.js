import * as THREE from "three";

// A polar bear that walks across the slope. The torso, neck and rump are ONE deformed sphere, so
// there are no seams or creases in the silhouette; head, ears, jaw and four jointed legs are
// separate pieces. Only the big masses get a 5% inverted-hull outline, which is what keeps a white
// bear readable against white snow. Cheap on purpose: one shared unit sphere, one 30x22 body.
const BODY_LEN = 2.35;      // nose-to-tail body tube length before the head
const BODY_Y = 1.02;        // centre height of the body
const BODY_RY = 0.54;       // half height of the body
const BODY_RX = 0.52;       // half width of the body

function furTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#efe0bd");
  gr.addColorStop(0.5, "#f7eed6");
  gr.addColorStop(1, "#fffaea");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, l = 3 + Math.random() * 8;
    g.strokeStyle = Math.random() < 0.55 ? "rgba(203,194,174,0.22)" : "rgba(255,255,255,0.45)";
    g.lineWidth = 0.8 + Math.random();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 2.2, y + l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d"), gr = g.createRadialGradient(48, 48, 4, 48, 48, 48);
  gr.addColorStop(0, "rgba(22,42,84,0.62)");
  gr.addColorStop(0.55, "rgba(22,42,84,0.32)");
  gr.addColorStop(1, "rgba(26,48,92,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
  return new THREE.CanvasTexture(c);
}

// Cross-section radius along the body: narrow rump, deep barrel, wide shoulders, tapering neck.
const PROFILE = [
  [0.00, 0.42], [0.06, 0.72], [0.18, 0.94], [0.34, 1.00],
  [0.58, 1.02], [0.74, 1.12], [0.86, 0.95], [0.94, 0.66], [1.00, 0.44],
];
function profile(s) {
  for (let i = 1; i < PROFILE.length; i++) {
    if (s <= PROFILE[i][0]) {
      const a = PROFILE[i - 1], b = PROFILE[i];
      const t = (s - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return PROFILE[PROFILE.length - 1][1];
}

function bodyGeometry() {
  const g = new THREE.SphereGeometry(1, 32, 24);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const s = Math.min(1, Math.max(0, (v.z + 1) / 2));   // 0 tail end -> 1 neck end
    const r = profile(s);
    let x = v.x * r * BODY_RX;
    let y = v.y * r * BODY_RY;
    let z = (s - 0.5) * BODY_LEN;
    y += 0.20 * Math.exp(-Math.pow((s - 0.72) / 0.22, 2));                 // shoulder hump
    y -= 0.05 * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - 0.08) / 0.84))); // belly sag
    z += 0.10 * Math.exp(-Math.pow((s - 1.0) / 0.12, 2));                  // neck reaches forward
    pos.setXYZ(i, x, y + BODY_Y, z);
  }
  g.computeVertexNormals();
  return g;
}

export function createPolarBear() {
  const tex = furTexture();
  const fur = new THREE.MeshStandardMaterial({ map: tex, color: 0xf2e3c2, roughness: 0.95, metalness: 0 });
  const furWarm = new THREE.MeshStandardMaterial({ map: tex, color: 0xe6d5b2, roughness: 0.97, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.45 });
  const pink = new THREE.MeshStandardMaterial({ color: 0x6a4a4a, roughness: 0.8 });

  const sphere = new THREE.SphereGeometry(1, 16, 12);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const blob = (mat, sx, sy, sz, x, y, z, parent = body) => {
    const m = new THREE.Mesh(sphere, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };

  // one continuous torso: rump, barrel, shoulders and the base of the neck in a single skin
  const torso = new THREE.Mesh(bodyGeometry(), fur);
  body.add(torso);
  blob(fur, 0.12, 0.10, 0.12, 0, 1.02, -1.24);   // stubby tail
  blob(fur, 0.30, 0.30, 0.40, 0, 1.12, 1.00);    // neck bulk

  // head: big skull, long snout, small wide-set ears — polar bear, not teddy bear
  const headRig = new THREE.Group();
  headRig.position.set(0, 1.30, 1.28);
  body.add(headRig);
  const skull = blob(fur, 0.35, 0.33, 0.42, 0, 0, 0.02, headRig);
  blob(fur, 0.18, 0.17, 0.21, -0.16, -0.05, 0.13, headRig);   // jowl
  blob(fur, 0.18, 0.17, 0.21, 0.16, -0.05, 0.13, headRig);    // jowl
  const muzzle = blob(furWarm, 0.165, 0.14, 0.30, 0, -0.075, 0.39, headRig);   // long snout
  const nosePad = blob(dark, 0.088, 0.070, 0.075, 0, -0.030, 0.635, headRig);
  const eyeL = blob(dark, 0.052, 0.052, 0.052, -0.175, 0.075, 0.32, headRig);
  const eyeR = blob(dark, 0.052, 0.052, 0.052, 0.175, 0.075, 0.32, headRig);
  for (const s of [-1, 1]) {
    const ear = blob(fur, 0.105, 0.115, 0.055, s * 0.255, 0.225, -0.04, headRig);
    ear.rotation.z = s * 0.32;
    blob(pink, 0.05, 0.055, 0.028, s * 0.255, 0.22, 0.0, headRig);
  }
  // jaw drops open when the bear growls
  const jawRig = new THREE.Group();
  jawRig.position.set(0, -0.12, 0.14);
  headRig.add(jawRig);
  const jaw = blob(furWarm, 0.135, 0.072, 0.24, 0, -0.05, 0.27, jawRig);
  jaw.scale.set(0.135, 0.072, 0.24);
  const mouth = blob(dark, 0.085, 0.04, 0.16, 0, -0.02, 0.30, jawRig);
  mouth.scale.set(0.085, 0.04, 0.16);

  // four legs: hip -> knee -> paw, thick and short with big paws
  const legs = [];
  for (const zs of [0.58, -0.66]) {
    for (const xs of [-0.38, 0.38]) {
      const hip = new THREE.Group();
      hip.position.set(xs, 0.98, zs);
      body.add(hip);
      blob(fur, 0.215, 0.235, 0.25, 0, -0.05, 0, hip);        // shoulder / thigh muscle
      const up = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.155, 0.42, 10), fur);
      up.position.y = -0.22; hip.add(up);
      const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee);
      blob(fur, 0.145, 0.15, 0.15, 0, 0, 0, knee);            // knee
      const low = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.36, 10), fur);
      low.position.y = -0.18; knee.add(low);
      const paw = new THREE.Group(); paw.position.y = -0.38; knee.add(paw);
      const pad = blob(furWarm, 0.19, 0.10, 0.27, 0, -0.06, 0.06, paw);
      pad.scale.set(0.19, 0.10, 0.27);
      for (const c of [-0.088, 0, 0.088]) blob(dark, 0.027, 0.023, 0.036, c, -0.115, 0.255, paw);
      legs.push({ hip, knee, paw, front: zs > 0 });
    }
  }
  const phase = (front, right) => (front === right ? 0 : Math.PI);   // diagonal gait
  legs.forEach((L, i) => { L.phase = phase(L.front, i % 2 === 1); });

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 3.2),
    new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.02, 0.1);
  root.add(shadow);

  root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  root.visible = false;
  root.scale.setScalar(1.12);

  let t = 0;
  const state = { growl: 0, look: 0, turn: 0 };

  function update(dt, { walking = true, growl = 0, look = 0, dir = 1 } = {}) {
    t += dt * (walking ? 1 : 0.25);
    state.growl += (Math.max(0, Math.min(1, growl)) - state.growl) * Math.min(1, dt * 8);
    state.look += (look - state.look) * Math.min(1, dt * 4);
    state.turn += (dir * 0.08 - state.turn) * Math.min(1, dt * 3);

    const g = state.growl, speed = walking ? 1 : 0.25;
    body.position.y = Math.abs(Math.sin(t * 4.4)) * 0.05 * speed - g * 0.05;
    body.rotation.z = Math.sin(t * 4.4) * 0.03 * speed;
    body.rotation.y = state.turn + Math.sin(t * 2.3) * 0.02 * speed;

    for (const L of legs) {
      const p = t * 4.4 + L.phase;
      L.hip.rotation.x = Math.sin(p) * 0.44 * speed;
      L.knee.rotation.x = -Math.max(0, Math.sin(p - 0.7)) * 0.9 * speed;
      L.paw.rotation.x = -L.knee.rotation.x * 0.5;
      L.paw.position.z = Math.sin(p) * 0.05 * speed;
    }

    headRig.rotation.x = -0.05 - g * 0.3 + Math.sin(t * 1.6) * 0.03;
    headRig.rotation.y = state.look;
    jawRig.rotation.x = g * 0.55;
    headRig.position.y = 1.30 + g * 0.035;
  }

  const v = new THREE.Vector3();
  function muzzleWorld(target = v) {
    nosePad.updateWorldMatrix(true, false);
    return target.setFromMatrixPosition(nosePad.matrixWorld);
  }

  return { root, update, muzzleWorld, setVisible(v2) { root.visible = !!v2; }, get headRig() { return headRig; } };
}
