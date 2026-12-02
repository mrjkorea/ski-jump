import * as THREE from "three";
import { makeRenderer, guardContext, SoftRenderer, clearGlMsg } from "./gl-guard.js";
import { createSkier } from "./skier.js";
import { createParticles, createSnowfall, createSkiTracks } from "./fx.js";
import { createPolarBear } from "./bear.js";

const LANES = [-5, 0, 5];
const RAMP_W = 3.4, RAMP_L = 5, RAMP_H = 1.25, HIT_HALF = 1.85;
const ROW_START = -140, BASE_SPEED = 13, BOOST_SPEED = 9;
const TRACK = 10.5;
// polar bear: it walks across the slope between the skier and the next ramp row
const BEAR_WALK = 4.7;      // sideways speed, units/s
const BEAR_HALF = 1.9;      // half of its length along the slope — the part you must not ski into
const BEAR_Z = 1.25;        // how near the skier's line it has to be to count as a hit
const BEAR_SPAWN_Z = -62;   // where it appears ahead of the skier

function colorGeo(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}

function rampGeometry() {
  const w = RAMP_W / 2, L = RAMP_L, H = RAMP_H;
  const v = [
    -w, 0, 0,  w, 0, 0,  w, H, -L,   -w, 0, 0,  w, H, -L,  -w, H, -L,      // slope top
    -w, 0, -L, w, H, -L, w, 0, -L,   -w, 0, -L, -w, H, -L,  w, H, -L,      // lip face
    w, 0, 0,  w, 0, -L,  w, H, -L,   -w, 0, 0, -w, H, -L, -w, 0, -L,       // sides
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  const c = [];
  const top = new THREE.Color(0xf2f9ff), lip = new THREE.Color(0x1f62f0), side = new THREE.Color(0x3f84ff);
  for (let i = 0; i < 18; i++) {
    const k = i < 6 ? top : i < 12 ? lip : side;
    c.push(k.r, k.g, k.b);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

function rampChevronTexture() {
  const c = document.createElement("canvas"); c.width = 256; c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 256, 0, 0);
  gr.addColorStop(0, "#eef7ff");
  gr.addColorStop(0.75, "#dff0ff");
  gr.addColorStop(1, "#ffca3a");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  // bold upward chevron arrows pointing to launch lip
  g.strokeStyle = "rgba(47, 109, 246, 0.34)";
  g.lineWidth = 22; g.lineCap = "round"; g.lineJoin = "round";
  for (const y of [210, 145, 80]) {
    g.beginPath(); g.moveTo(48, y + 26); g.lineTo(128, y - 18); g.lineTo(208, y + 26); g.stroke();
  }
  // crisp gold launch lip bar at top
  g.fillStyle = "#ffca3a"; g.fillRect(0, 0, 256, 20);
  g.fillStyle = "#2f6df6"; g.fillRect(0, 20, 256, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function trackOverlayTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 512, 256);
  // subtle groomed corduroy lines
  g.fillStyle = "rgba(130, 175, 230, 0.12)";
  for (let x = 16; x < 512; x += 16) g.fillRect(x, 0, 3, 256);
  // red/blue edge stripes
  g.fillStyle = "rgba(47, 109, 246, 0.38)";
  g.fillRect(4, 0, 10, 256); g.fillRect(498, 0, 10, 256);
  // soft dashed lane dividers at x = ±2.5 (track is -10.5..10.5 => width 21; -2.5 is 8/21=0.381, +2.5 is 13/21=0.619)
  g.fillStyle = "rgba(47, 109, 246, 0.22)";
  for (const frac of [8 / 21, 13 / 21]) {
    const x = Math.round(frac * 512) - 3;
    for (let y = 16; y < 256; y += 64) g.fillRect(x, y, 6, 32);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 24); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function mountainLayer(seed, width, peak, base, colTop, colBottom, segs = 70) {
  const pos = [], col = [];
  const rnd = (i) => { const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
  const top = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, x = (t - 0.5) * width;
    const y = base + peak * (0.45 + 0.35 * Math.sin(t * 7.1 + seed) + 0.2 * Math.sin(t * 17.3 + seed * 2) + 0.25 * (rnd(i) - 0.5));
    top.push([x, Math.max(base + 2, y)]);
  }
  const cT = new THREE.Color(colTop), cB = new THREE.Color(colBottom), snow = new THREE.Color(0xfffdf9);
  for (let i = 0; i < segs; i++) {
    const [x0, y0] = top[i], [x1, y1] = top[i + 1];
    const quad = [[x0, -6], [x1, -6], [x1, y1], [x0, -6], [x1, y1], [x0, y0]];
    for (const [x, y] of quad) {
      pos.push(x, y, 0);
      const h = (y + 6) / (peak + base + 6);
      const c = cB.clone().lerp(cT, Math.min(1, h * 1.2));
      const sn = THREE.MathUtils.smoothstep(y, base + peak * 0.52, base + peak * 0.74);
      c.lerp(snow, sn * 0.92);
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
}

function blobTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, "rgba(28,52,102,0.52)"); gr.addColorStop(1, "rgba(28,52,102,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

function bannerTexture(text) {
  const c = document.createElement("canvas"); c.width = 1024; c.height = 160;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 1024, 0);
  gr.addColorStop(0, "#ff4757"); gr.addColorStop(0.5, "#ffca3a"); gr.addColorStop(1, "#ff4757");
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 160);
  for (let x = 0; x < 1024; x += 64) {
    g.fillStyle = (x / 64) % 2 ? "#10224a" : "#fff"; g.fillRect(x, 0, 64, 18);
    g.fillStyle = (x / 64) % 2 ? "#fff" : "#10224a"; g.fillRect(x, 142, 64, 18);
  }
  g.font = "700 96px Fredoka, 'Arial Rounded MT Bold', sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 10; g.strokeStyle = "#7a2e00"; g.strokeText(text, 512, 84); g.fillStyle = "#fff"; g.fillText(text, 512, 84);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createWorld(container, labels, { quality: forceQ } = {}) {
  const dpr = window.devicePixelRatio || 1;
  let renderer = makeRenderer(THREE, { antialias: dpr < 1.5, powerPreference: "high-performance", alpha: false });
  let weak = !!renderer.mrjWeak, fpsCap = renderer.isSoft ? 24 : weak ? 30 : 0, lastDraw = 0, drawN = 0, drawT = 0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.setClearColor(0xc4e6ff);
  container.appendChild(renderer.domElement);
  renderer.domElement.className = "stage";

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color(0xdcf1ff);
  scene.fog = new THREE.Fog(HORIZON, 48, 200);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 900);

  // sky dome with alpine gradient, golden sun halo, and gently drifting procedural clouds
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(0x2878ff) },
      mid: { value: new THREE.Color(0x88ccff) },
      bot: { value: HORIZON },
      sun: { value: new THREE.Vector3(0.36, 0.34, -1).normalize() },
      uTime: { value: 0 },
    },
    vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 sun; uniform float uTime; varying vec3 vP;
      void main(){
        float h = vP.y;
        vec3 c = h > 0.12 ? mix(mid, top, smoothstep(0.12, 0.72, h)) : mix(bot, mid, smoothstep(-0.02, 0.12, h));
        float s = max(0.0, dot(normalize(vP), sun));
        c += vec3(1.0, 0.94, 0.76) * (pow(s, 500.0) * 1.35 + pow(s, 14.0) * 0.28 + pow(s, 3.0) * 0.08);
        // soft alpine clouds above the horizon
        if (h > 0.04) {
          vec2 uv = vP.xz / (h + 0.32) * 1.6 + vec2(uTime * 0.018, uTime * 0.008);
          float cl = sin(uv.x * 2.1 + sin(uv.y * 1.7)) * 0.5 + 0.5;
          cl *= sin(uv.y * 2.4 - uv.x * 1.1 + 1.3) * 0.5 + 0.5;
          float band = smoothstep(0.05, 0.22, h) * (1.0 - smoothstep(0.45, 0.85, h));
          float wisp = smoothstep(0.52, 0.86, cl) * band * 0.42;
          c = mix(c, vec3(1.0, 0.99, 0.96), wisp);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 24, 12), skyMat);
  scene.add(sky); scene.userData.softSky = ["#2878ff", "#88ccff", "#dcf1ff"];

  // layered mountains (parallax against steering)
  const mountains = [
    mountainLayer(1.3, 1500, 125, 10, 0x89ade0, 0xc9def7),
    mountainLayer(4.1, 1100, 82, 2, 0x5781c4, 0xacc8ee),
    mountainLayer(7.7, 800, 48, -2, 0x3b66a8, 0x99bae6),
  ];
  const mz = [-560, -430, -300], mpar = [0.02, 0.06, 0.12];
  mountains.forEach((m, i) => { m.position.set(0, -4, mz[i]); m.renderOrder = -1; scene.add(m); });

  // real 3-point alpine lighting: sky/snow hemisphere + warm key sun + cool rim light
  scene.add(new THREE.HemisphereLight(0xeef6ff, 0x8fb0dc, 1.35));
  const sunL = new THREE.DirectionalLight(0xfff1d6, 1.85); sunL.position.set(12, 18, 8); scene.add(sunL);
  const rimL = new THREE.DirectionalLight(0x9ecaff, 0.55); rimL.position.set(-10, 8, -14); scene.add(rimL);

  // snow ground
  const tl = new THREE.TextureLoader();
  const snowTex = tl.load("./textures/snow.webp");
  snowTex.wrapS = snowTex.wrapT = THREE.RepeatWrapping; snowTex.repeat.set(10, 50); snowTex.colorSpace = THREE.SRGBColorSpace;
  snowTex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 320), new THREE.MeshLambertMaterial({ map: snowTex, color: 0xffffff, emissive: 0x4b5c78 }));
  ground.rotation.x = -Math.PI / 2; ground.position.z = -120; scene.add(ground); ground.material.userData.softBack = 1;

  // groomed track + subtle corduroy & lane guides
  const trackTex = snowTex.clone(); trackTex.repeat.set(3, 60); trackTex.needsUpdate = true;
  const track = new THREE.Mesh(new THREE.PlaneGeometry(TRACK * 2, 320), new THREE.MeshLambertMaterial({ map: trackTex, color: 0xf0f8ff, emissive: 0x455876 }));
  track.rotation.x = -Math.PI / 2; track.position.set(0, 0.01, -120); scene.add(track); track.material.userData.softBack = 2;

  const laneTex = trackOverlayTexture();
  const laneOverlay = new THREE.Mesh(
    new THREE.PlaneGeometry(TRACK * 2, 320),
    new THREE.MeshBasicMaterial({ map: laneTex, transparent: true, depthWrite: false })
  );
  laneOverlay.rotation.x = -Math.PI / 2; laneOverlay.position.set(0, 0.018, -120);
  laneOverlay.material.userData.softBack = 3;
  scene.add(laneOverlay);

  // instanced pines + slalom gates with pennants
  const pineTex = tl.load("./textures/pine.webp"); pineTex.colorSpace = THREE.SRGBColorSpace;
  pineTex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const PINE_H = 7.2, PINE_W = PINE_H * (356 / 640);
  const pineGeo = new THREE.PlaneGeometry(PINE_W, PINE_H).translate(0, PINE_H / 2 - 0.15, 0);
  const pineMat = new THREE.MeshBasicMaterial({ map: pineTex, alphaTest: 0.5, color: 0xf4f9ff });
  const PINES = 190;
  const pines = new THREE.InstancedMesh(pineGeo, pineMat, PINES); pines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(pines);
  const pineData = [];
  const placePine = (p, z) => {
    const side = Math.random() < 0.5 ? -1 : 1;
    const edge = Math.random() < 0.42;
    p.x = side * (edge ? TRACK + 1.6 + Math.random() * 2.6 : TRACK + 4.5 + Math.pow(Math.random(), 1.6) * 60);
    p.z = z; p.s = 0.75 + Math.random() * 0.75; p.edge = edge;
  };
  for (let i = 0; i < PINES; i++) { const p = {}; placePine(p, 20 - Math.random() * 260); pineData.push(p); }

  const POLES = 40;
  const poleGeo = colorGeo(new THREE.CylinderGeometry(0.065, 0.065, 1.75, 5).translate(0, 0.875, 0), 0xffffff);
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 }), POLES);
  poles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const poleFlagGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 1.72, 0), new THREE.Vector3(0.55, 1.52, 0), new THREE.Vector3(0, 1.32, 0),
  ]);
  poleFlagGeo.computeVertexNormals();
  const poleFlags = new THREE.InstancedMesh(poleFlagGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), POLES);
  poleFlags.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const poleZ = []; const pc = new THREE.Color();
  for (let i = 0; i < POLES; i++) {
    poleZ.push(20 - (i >> 1) * 13);
    const colHex = (i >> 1) % 2 ? 0xff4757 : 0x2f6df6;
    poles.setColorAt(i, pc.set(colHex));
    poleFlags.setColorAt(i, pc.set(colHex));
  }
  scene.add(poles); scene.add(poleFlags);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  // ramps with chevron guide tops, gold launch lips, and waving lane flags
  const rampGeo = rampGeometry();
  const rampMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.4, metalness: 0.05 });
  const rampTopMat = new THREE.MeshStandardMaterial({ map: rampChevronTexture(), roughness: 0.35, metalness: 0.05 });
  const rampTopLen = Math.hypot(RAMP_L, RAMP_H);
  const rampTopGeo = new THREE.PlaneGeometry(RAMP_W - 0.14, rampTopLen);
  const flagGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.95, -0.32, 0), new THREE.Vector3(0, -0.64, 0)]);
  const laneFlagCols = [0xffca3a, 0x14d4a8, 0xff6b81];
  const ramps = LANES.map((x, idx) => {
    const g = new THREE.Group(); g.position.x = x;
    g.add(new THREE.Mesh(rampGeo, rampMat));
    // chevron top sheet slightly raised above slope
    const topDeck = new THREE.Mesh(rampTopGeo, rampTopMat);
    topDeck.position.set(0, RAMP_H / 2 + 0.025, -RAMP_L / 2);
    topDeck.rotation.x = -Math.PI / 2 + Math.atan2(RAMP_H, RAMP_L);
    g.add(topDeck);
    // bright gold lip bar
    const lipBar = new THREE.Mesh(new THREE.BoxGeometry(RAMP_W + 0.08, 0.14, 0.18), new THREE.MeshStandardMaterial({ color: 0xffca3a, emissive: 0x5c3c00, emissiveIntensity: 0.35, roughness: 0.3 }));
    lipBar.position.set(0, RAMP_H + 0.02, -RAMP_L + 0.04);
    g.add(lipBar);
    g.userData.lip = lipBar;
    for (const s of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.3, 5), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
      pole.position.set(s * (RAMP_W / 2 + 0.16), 1.15 + RAMP_H, -RAMP_L); g.add(pole);
      const flag = new THREE.Mesh(flagGeo, new THREE.MeshBasicMaterial({ color: laneFlagCols[idx], side: THREE.DoubleSide }));
      flag.position.set(s * (RAMP_W / 2 + 0.16), 2.3 + RAMP_H, -RAMP_L); flag.rotation.y = s > 0 ? Math.PI : 0;
      g.add(flag); g.userData.flags = (g.userData.flags || []).concat(flag);
    }
    scene.add(g); g.visible = false; return g;
  });

  // finish arch + festive star + cheering crowd
  const finish = new THREE.Group(); finish.visible = false; scene.add(finish);
  let finishStar = null;
  const crowdMeshes = [];
  {
    const postM = new THREE.MeshStandardMaterial({ color: 0x2f6df6, roughness: 0.35 });
    const trimM = new THREE.MeshStandardMaterial({ color: 0xffca3a, roughness: 0.3, metalness: 0.25 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.65, 6.2, 0.65), postM); p.position.set(s * 9, 3.1, 0); finish.add(p);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.35, 0.9), trimM); cap.position.set(s * 9, 6.2, 0); finish.add(cap);
    }
    finishStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.75, 0), new THREE.MeshStandardMaterial({ color: 0xffd447, emissive: 0x9e6200, emissiveIntensity: 0.5, roughness: 0.2, metalness: 0.4, flatShading: true }));
    finishStar.position.set(0, 8.35, 0);
    finish.add(finishStar);
    const banTex = bannerTexture("FINISH");
    for (const ry of [0, Math.PI]) {
      const ban = new THREE.Mesh(new THREE.PlaneGeometry(18.6, 2.9), new THREE.MeshBasicMaterial({ map: banTex }));
      ban.position.set(0, 6.2, ry ? -0.06 : 0.06); ban.rotation.y = ry; finish.add(ban);
    }
    const crowdTex = tl.load("./textures/crowd.webp"); crowdTex.colorSpace = THREE.SRGBColorSpace;
    for (const s of [-1, 1]) {
      const cr = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 5.8), new THREE.MeshBasicMaterial({ map: crowdTex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide }));
      cr.position.set(s * 15, 2.85, 2); cr.rotation.y = s * 0.5; finish.add(cr);
      crowdMeshes.push(cr);
    }
  }

  // skier + blob shadow + ski tracks
  const skier = createSkier(); scene.add(skier.root);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.7), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03; scene.add(blob);

  const tracks = createSkiTracks(70); scene.add(tracks.mesh);
  const fx = createParticles(600); scene.add(fx.points);
  const snow = createSnowfall(900); scene.add(snow.points);

  // the polar bear that crosses the slope
  const bear = createPolarBear(); scene.add(bear.root);
  const bearVec = new THREE.Vector3();

  // ---- state
  const S = {
    x: 0, vx: 0, y: 0, vy: 0, steer: 0, boost: 0, speed: 0, speedBonus: 0, skiing: false, paused: false,
    mode: "idle", // idle|ski|ramp|air|crash|ceremony
    rowZ: null, rowVisible: false, rowLane: -1, rowDecided: false, treeLane: -1, activeLane: -1,
    timeScale: 1, tsTarget: 1, hitStop: 0, trauma: 0, fovKick: 0, crashT: 0, cerT: 0, cerCb: null, t: 0, landed: false,
    airLane: -1, streak: 1, apexBurst: false, carveCd: 0,
    bearDue: -1,                                  // seconds until the next bear walks out
    bear: { on: false, x: 0, z: 0, dir: 1, growlT: 0, nextGrowl: 0, hit: false },
  };
  const events = [];
  let quality = forceQ || (weak ? "ultra" : "high"), fpsAcc = 0, fpsN = 0, fpsWin = 0, lowLocked = !!forceQ || weak;

  function setQuality(q) {
    quality = q;
    const cap = q === "high" ? 1.75 : q === "low" ? 1 : weak ? 0.6 : 0.75, soft = !!renderer.isSoft;
    renderer.setPixelRatio(Math.min(dpr, cap));
    pines.count = soft ? 36 : q === "high" ? PINES : q === "low" ? 100 : 60;
    snow.setCount(soft ? 70 : q === "high" ? 900 : q === "low" ? 350 : 150);
    fx.setBudget(q === "high" ? 1 : q === "low" ? 0.5 : 0.3);
    tracks.mesh.visible = !soft;
    resize();
  }
  function resize() {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.userData.baseFov = w / h < 0.8 ? 72 : 60;
    camera.updateProjectionMatrix();
    fx.setScale((h * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360)));
  }
  window.addEventListener("resize", resize);
  setQuality(quality);

  function toSoft() {
    const old = renderer.domElement, soft = new SoftRenderer(); soft.mrjGpu = "canvas2d"; soft.mrjWeak = true;
    soft.domElement.className = old.className; soft.setClearColor(0xc4e6ff); old.replaceWith(soft.domElement);
    try { renderer.dispose(); } catch (e) { /* ignore */ }
    renderer = soft; weak = true; fpsCap = 24; lowLocked = true; glState = { lost: false, count: 0 }; clearGlMsg(container); setQuality("ultra");
  }
  let glState = guardContext(renderer, container, { onRestored: () => { if (quality === "high") setQuality("low"); }, onFallback: toSoft });

  // ---- API
  function showRow() {
    S.rowZ = ROW_START; S.rowVisible = true; S.rowDecided = false; S.treeLane = -1; S.activeLane = -1;
    S.bearDue = 1.5 + Math.random() * 0.9;
    ramps.forEach((r) => { r.visible = true; r.scale.set(1, 1, 1); });
  }
  function hideRow() {
    S.rowVisible = false; S.activeLane = -1;
    ramps.forEach((r) => (r.visible = false));
    labels.forEach((el) => el.classList.remove("aligned"));
  }

  // A bear steps out just outside one edge and walks across the slope. It keeps walking after it
  // passes the skier so nothing pops away in view.
  function spawnBear() {
    const B = S.bear, dir = Math.random() < 0.5 ? -1 : 1;
    B.on = true; B.hit = false; B.dir = dir;
    B.x = -dir * (TRACK + 3.2);
    B.z = BEAR_SPAWN_Z - Math.random() * 16;
    B.nextGrowl = 0.05; B.growlT = 0;
    bear.root.rotation.y = dir * Math.PI / 2;
    bear.root.visible = true;
    bear.root.position.set(B.x, 0, B.z);
    events.push({ type: "bear" });
  }
  function hideBear() {
    S.bear.on = false; S.bear.hit = false; S.bearDue = -1;
    bear.root.visible = false;
  }
  function bearCrash() {
    S.bear.hit = true;
    groundCrash(true);
    S.trauma = 1.1;
    fx.burst(S.x, 1.1, 0, 60, { speed: 5.2, up: 4.4, size: 0.62, life: 1.5, colors: [0xffffff, 0xf3efe2, 0xdfeaff], force: true });
    events.push({ type: "bearcrash" });
  }
  // growl + frost breath while the bear is walking, louder as it gets near
  function bearVoice(dt) {
    const B = S.bear;
    if (!B.on) return;
    B.nextGrowl -= dt;
    if (B.nextGrowl > 0) return;
    B.nextGrowl = 1.35 + Math.random() * 0.9;
    B.growlT = 1;
    const near = THREE.MathUtils.clamp(1 - Math.abs(B.z) / 110, 0.18, 1);
    events.push({ type: "growl", vol: 0.32 + near * 0.68, rate: 0.92 + Math.random() * 0.16 });
    bear.muzzleWorld(bearVec);
    for (let i = 0; i < 5; i++) {
      fx.emit({
        x: bearVec.x + (Math.random() - 0.5) * 0.25, y: bearVec.y, z: bearVec.z,
        vx: (Math.random() - 0.5) * 0.8, vy: 0.25 + Math.random() * 0.5, vz: 1.1 + Math.random(),
        life: 0.9, size: 0.30 + Math.random() * 0.22, color: 0xffffff, g: -0.6, drag: 1.6,
      });
    }
  }
  function launch(lane, streak = 1) {
    S.mode = "ramp"; S.airLane = lane; S.streak = streak; S.apexBurst = false;
    ramps.forEach((r, i) => { if (i !== lane) r.visible = true; });
    skier.setPose("crouch");
  }
  function crash(lane) {
    S.mode = "ramp"; S.airLane = lane; S.wrong = true;
    skier.setPose("crouch");
  }
  function groundCrash(big) {
    S.mode = "crash"; S.crashT = 0; S.crashDone = false; S.vy = 0;
    skier.setPose("crash"); skier.kick(-4.2);
    S.trauma = 1; S.hitStop = 0.06;
    fx.burst(S.x, 0.4, -0.4, big ? 95 : 75, { speed: 7.5, up: 6.2, size: 0.65, life: 1.3, colors: [0xffffff, 0xe8f3ff, 0xdfeaff], force: true });
  }
  function treeCrash(p) {
    S.airLane = -1;
    groundCrash(false);
    fx.burst(p.x, 3, 0, 32, { speed: 3.2, up: 2.2, size: 0.5, life: 1.6, colors: [0xffffff, 0xf2f7ff], g: 5, force: true });
    fx.burst(p.x, 2.2, 0, 18, { speed: 3.2, up: 2.6, size: 0.32, life: 1.3, colors: [0x2a6b3f, 0x1f5a35, 0x6b4a2a], g: 6, force: true });
    events.push({ type: "treecrash" });
  }

  function ceremony(cb) {
    S.mode = "ceremony"; S.cerT = 0; S.cerCb = cb; hideRow();
    finish.visible = true; finish.position.set(0, 0, -17);
  }
  function reset() {
    S.x = 0; S.vx = 0; S.y = 0; S.vy = 0; S.mode = S.skiing ? "ski" : "idle"; S.rowZ = null; S.timeScale = 1; S.tsTarget = 1;
    S.trauma = 0; S.hitStop = 0; S.wrong = false; S.paused = false; S.activeLane = -1;
    finish.visible = false; hideRow(); hideBear(); skier.reset(); tracks.reset(); events.length = 0;
  }
  function setSkiing(on) {
    S.skiing = !!on;
    if (on && (S.mode === "idle" || S.mode === "crash" || S.mode === "ceremony")) S.mode = "ski";
    if (!on) { if (S.mode === "ski") S.mode = "idle"; hideBear(); }
  }
  function pullEvents() { return events.splice(0, events.length); }

  const proj = new THREE.Vector3();
  function toScreen(x, y, z) {
    proj.set(x, y, z).project(camera);
    const w = container.clientWidth, h = container.clientHeight;
    return { x: (proj.x * 0.5 + 0.5) * w, y: (-proj.y * 0.5 + 0.5) * h, vis: proj.z < 1 && proj.z > -1 };
  }
  function skierScreen() { return toScreen(S.x, S.y + 2.4, 0); }

  // ---- simulation
  function stepSim(dt) {
    S.t += dt;
    skyMat.uniforms.uTime.value = S.t;
    // forward speed (with gentle session ramp via speedBonus)
    let want = 0;
    const baseSpd = BASE_SPEED + S.speedBonus;
    if (S.mode === "ski" || S.mode === "ramp" || S.mode === "air") want = baseSpd + BOOST_SPEED * S.boost;
    if (S.mode === "crash") want = 0;
    if (S.mode === "ceremony") want = Math.max(0, BASE_SPEED * (1 - S.cerT / 3));
    const accel = S.mode === "crash" ? 10 : S.mode === "ceremony" ? 50 : 3.6;
    S.speed += (want - S.speed) * Math.min(1, dt * accel);
    if (S.mode === "ceremony") S.speed = want;
    const dz = S.speed * dt;

    // steering (ground only)
    if (S.mode === "ski") {
      const target = S.steer * 9.4;
      S.vx += (target - S.vx) * Math.min(1, dt * 6.5);
      S.x = THREE.MathUtils.clamp(S.x + S.vx * dt, -TRACK - 4.5, TRACK + 4.5);
      // carving audio trigger when carving hard
      if (S.carveCd > 0) S.carveCd -= dt;
      const carveAmt = Math.min(1, Math.abs(S.vx) / 7.5);
      if (carveAmt > 0.72 && Math.abs(S.steer) > 0.5 && S.carveCd <= 0) {
        S.carveCd = 0.42;
        events.push({ type: "carve", amount: carveAmt });
      }
    } else if (S.mode === "air" || S.mode === "ramp") {
      S.vx *= Math.exp(-dt * 3); S.x += S.vx * dt;
      if (S.airLane >= 0) S.x += (LANES[S.airLane] - S.x) * Math.min(1, dt * 3);
    } else S.vx *= Math.exp(-dt * 4);

    // row of ramps moving toward the skier
    if (S.rowVisible && S.rowZ != null) {
      S.rowZ += dz;
      let aligned = -1;
      if (S.mode === "ski" && !S.rowDecided) {
        LANES.forEach((lx, i) => { if (Math.abs(S.x - lx) < HIT_HALF) aligned = i; });
      }
      S.activeLane = aligned;
      ramps.forEach((r, i) => {
        r.position.z = S.rowZ;
        const isOn = i === aligned;
        const targetSc = isOn ? 1.055 : 1.0;
        r.scale.x += (targetSc - r.scale.x) * Math.min(1, dt * 12);
        r.scale.y += (targetSc - r.scale.y) * Math.min(1, dt * 12);
        if (r.userData.lip) {
          r.userData.lip.material.emissiveIntensity = isOn ? 0.85 : 0.3;
        }
        for (const f of r.userData.flags) f.rotation.z = Math.sin(S.t * (isOn ? 13 : 8) + i) * (isOn ? 0.24 : 0.15);
      });
      if (!S.rowDecided && S.rowZ >= 0 && S.mode === "ski") {
        S.rowDecided = true;
        let lane = -1;
        LANES.forEach((lx, i) => { if (Math.abs(S.x - lx) < HIT_HALF) lane = i; });
        events.push(lane >= 0 ? { type: "hit", lane } : { type: "pending-miss" });
      }
      if (S.rowDecided && S.rowZ > RAMP_L + 4 && S.mode === "ski") {
        hideRow();
        if (S._pendingMiss) { S._pendingMiss = false; events.push({ type: "missed" }); }
      }
      if (S.rowZ > 40) hideRow();
    }

    // polar bear: steps out ahead of the skier and walks across the slope
    const B = S.bear;
    if (S.mode === "ski" && S.rowVisible && !B.on && S.bearDue > 0) {
      S.bearDue -= dt;
      if (S.bearDue <= 0) spawnBear();
    }
    if (B.on) {
      B.z += dz;
      B.x += B.dir * BEAR_WALK * dt;
      B.growlT = Math.max(0, B.growlT - dt);
      // head finds the skier; jaw drops while it growls
      const look = THREE.MathUtils.clamp(Math.atan2(B.z * B.dir, Math.max(0.6, (S.x - B.x) * B.dir)), -0.6, 0.6);
      bear.root.position.set(B.x, 0, B.z);
      bear.update(dt, { walking: true, growl: B.growlT, dir: B.dir, look });
      bearVoice(dt);
      if (!B.hit && S.mode === "ski" && Math.abs(B.z) < BEAR_Z && Math.abs(S.x - B.x) < BEAR_HALF) bearCrash();
      if (B.z > 16 || Math.abs(B.x) > TRACK + 8) hideBear();
    }

    // vertical: ramp ride -> flight -> landing
    if (S.mode === "ramp") {
      const over = S.rowZ;
      S.y = THREE.MathUtils.clamp(over / RAMP_L, 0, 1) * RAMP_H;
      if (over >= RAMP_L) {
        S.mode = "air"; S.vy = 9.6; skier.setPose(S.wrong ? "twirl" : "jump"); skier.kick(1.5);
        const burstCols = S.wrong ? [0xff4757, 0xffb3c0, 0xffffff]
          : S.streak >= 3 ? [0xffca3a, 0xff4757, 0x14d4a8, 0xffffff]
          : S.streak >= 2 ? [0xffd447, 0x70d6ff, 0xffffff]
          : [0xffffff, 0xe0efff, 0x9fd2ff];
        fx.burst(S.x, RAMP_H, 0, S.streak >= 3 ? 48 : 34, { speed: 4, up: 4.5, size: 0.45, life: 0.9, colors: burstCols, force: !S.wrong && S.streak >= 2 });
        if (!S.wrong) S.hitStop = 0.04;
        S.fovKick = S.streak >= 3 ? 1.35 : 1;
      }
    } else if (S.mode === "air") {
      S.vy -= 13 * dt; S.y += S.vy * dt;
      if (S.wrong) S.tsTarget = 1;
      else if (S.vy < 5 && S.vy > -4) {
        skier.setPose("tuck"); S.tsTarget = 0.38;
        if (!S.apexBurst && S.vy < 1.2 && S.streak >= 4) {
          S.apexBurst = true;
          fx.burst(S.x, S.y + 0.6, 0, 36, { speed: 5, up: 3.5, size: 0.38, life: 1.2, g: 3, colors: [0xff4757, 0xffca3a, 0x14d4a8, 0x26b0ff, 0xb15cff], force: true, spin: 2 });
        }
      } else S.tsTarget = 1;
      // air sparkle trail on combo streaks
      if (!S.wrong && S.streak >= 2 && Math.random() < dt * (22 + S.streak * 6)) {
        const trailCols = S.streak >= 4 ? [0xff4757, 0xffca3a, 0x14d4a8, 0x26b0ff] : [0xffd447, 0xfff3b0, 0x80e5ff];
        fx.emit({
          x: S.x + (Math.random() - 0.5) * 0.5, y: S.y + 0.25 + Math.random() * 0.4, z: 0.25,
          vx: (Math.random() - 0.5) * 1.2, vy: (Math.random() - 0.5) * 1.2, vz: 1.2,
          life: 0.55, size: 0.28 + Math.min(0.18, S.streak * 0.04),
          color: trailCols[(Math.random() * trailCols.length) | 0], g: 0.8, drag: 1.4,
        });
      }
      if (S.y <= 0 && S.wrong) {
        S.y = 0; S.wrong = false; S.airLane = -1; S.tsTarget = 1;
        groundCrash(true); events.push({ type: "fall" });
      } else if (S.y <= 0) {
        S.y = 0; S.vy = 0; S.mode = "ski"; S.tsTarget = 1; S.airLane = -1;
        skier.setPose("land"); skier.kick(-3.4); S.trauma = Math.max(S.trauma, 0.28);
        fx.burst(S.x, 0.1, 0.2, 65, { speed: 6.2, up: 3.8, size: 0.55, life: 0.9, colors: [0xffffff, 0xeaf4ff, 0xd8e9ff] });
        events.push({ type: "land" }); S.landT = 0.35;
      }
    } else if (S.mode === "crash") {
      S.crashT += dt; S.y = Math.max(0, Math.sin(Math.min(1, S.crashT * 2.2) * Math.PI) * 0.45);
      if (S.crashT < 0.6 && Math.random() < dt * 30) fx.emit({ x: S.x + (Math.random() - 0.5), y: 0.2, z: (Math.random() - 0.5), vx: (Math.random() - 0.5) * 4, vy: 2 + Math.random() * 2, vz: 2, life: 0.7, size: 0.5, color: 0xffffff, force: true });
      if (S.crashT > 1.7 && !S.crashDone) { S.crashDone = true; events.push({ type: "crashdone" }); }
    } else if (S.mode === "ceremony") {
      S.cerT += dt; S.y = 0;
      finish.position.z += dz;
      if (finishStar) { finishStar.rotation.y += dt * 2.6; finishStar.position.y = 8.35 + Math.sin(S.cerT * 4) * 0.18; }
      for (let i = 0; i < crowdMeshes.length; i++) {
        crowdMeshes[i].position.y = 2.85 + Math.abs(Math.sin(S.cerT * 7.5 + i * 1.4)) * 0.35;
      }
      if (S.cerT > 2.6) skier.setPose("cheer");
      if (S.cerT > 2.4 && Math.random() < dt * 12) {
        fx.burst(S.x + (Math.random() - 0.5) * 10, 6 + Math.random() * 3, -2 + Math.random() * 4, 16,
          { speed: 3.4, up: 3.2, size: 0.34, life: 2.2, g: 2.2, drag: 1.2, world: 0, spin: 2, colors: [0xff4757, 0xffca3a, 0x26b0ff, 0x14d4a8, 0xffffff, 0xb15cff], force: true });
      }
      if (S.cerT > 5 && S.cerCb) { const cb = S.cerCb; S.cerCb = null; cb(); }
    }
    if (S.mode !== "crash") S.crashDone = false;
    if (S.landT > 0) { S.landT -= dt; if (S.landT <= 0 && S.mode === "ski") skier.setPose(S.boost > 0.3 ? "crouch" : "ski"); }
    if (S.mode === "ski" && !(S.landT > 0)) skier.setPose(S.boost > 0.3 ? "crouch" : "ski");
    if (S.mode === "idle") skier.setPose("idle");

    // spray from skis while carving or boosting
    if ((S.mode === "ski" || S.mode === "ceremony") && S.speed > 2) {
      const carve = Math.min(1, Math.abs(S.vx) / 7);
      const n = (S.speed / BASE_SPEED) * (1.1 + carve * 4.5 + S.boost * 1.6) * dt * 30;
      for (let i = 0; i < n; i++) {
        const side = S.vx >= 0 ? -1 : 1;
        fx.emit({
          x: S.x + (Math.random() - 0.5) * 0.45, y: 0.08, z: 0.6 + Math.random() * 0.4,
          vx: side * carve * (2.2 + Math.random() * 3.2) + (Math.random() - 0.5), vy: 1 + Math.random() * 2.2 * (0.4 + carve), vz: 1 + Math.random() * 2,
          life: 0.45 + Math.random() * 0.4, size: 0.22 + carve * 0.32 + Math.random() * 0.15, color: 0xffffff, g: 7, drag: 2.5,
        });
      }
    }

    // carved snow tracks
    tracks.update(dt, S.speed, S.x, S.mode === "ski" || S.mode === "ceremony", S.vx / 9);

    // scenery treadmill
    for (let i = 0; i < pineData.length; i++) {
      const p = pineData[i]; p.z += dz; if (p.z > 45) placePine(p, p.z - 270);
      v3.set(p.x, 0, p.z); q.setFromAxisAngle(up, Math.atan2(camPos.x - p.x, camPos.z - p.z)); sc.setScalar(p.s); m4.compose(v3, q, sc); pines.setMatrixAt(i, m4);
      if (S.mode === "ski" && i < pines.count && Math.abs(p.z) < 0.75 && Math.abs(p.x - S.x) < 0.5 * p.s + 0.35) treeCrash(p);
    }
    pines.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < POLES; i++) {
      poleZ[i] += dz; if (poleZ[i] > 22) poleZ[i] -= (POLES / 2) * 13;
      const side = i % 2 ? 1 : -1;
      v3.set(side * (TRACK + 0.3), 0, poleZ[i]); q.identity(); sc.setScalar(1); m4.compose(v3, q, sc);
      poles.setMatrixAt(i, m4);
      q.setFromAxisAngle(up, (side > 0 ? Math.PI : 0) + Math.sin(S.t * 7 + i) * 0.16);
      m4.compose(v3, q, sc);
      poleFlags.setMatrixAt(i, m4);
    }
    poles.instanceMatrix.needsUpdate = true;
    poleFlags.instanceMatrix.needsUpdate = true;
    snowTex.offset.y += dz / (320 / 50);
    trackTex.offset.y += dz / (320 / 60);
    laneTex.offset.y += dz / (320 / 24);
    fx.update(dt, S.speed);

    skier.root.position.set(S.x, S.y, 0);
    skier.update(dt, { steer: S.mode === "ski" ? S.vx / 9 : 0, speed: S.speed });
    blob.position.x = S.x; const bs = 1 / (1 + S.y * 0.35); blob.scale.set(bs, bs, 1); blob.material.opacity = bs;
  }

  // ---- camera
  const camPos = new THREE.Vector3(0, 3.6, 8), camLook = new THREE.Vector3(0, 1.2, -8);
  const tp = new THREE.Vector3(), tl2 = new THREE.Vector3();
  function stepCamera(dtReal) {
    if (S.mode === "ceremony" && S.cerT > 1.8) {
      const a = Math.min(1, (S.cerT - 1.8) / 1.5), ang = a * Math.PI * 0.62 + S.cerT * 0.02;
      tp.set(S.x + Math.sin(ang) * 6.5, 2.2 + a * 0.6, Math.cos(ang) * 6.5); tl2.set(S.x, 1.4, 0);
    } else if (S.mode === "idle") {
      // gentle alpine drift on start screen
      tp.set(Math.sin(S.t * 0.45) * 1.4, 3.45 + Math.cos(S.t * 0.6) * 0.18, 7.6);
      tl2.set(0, 1.5, -10);
    } else {
      tp.set(S.x * 0.75, 3.5 + S.y * 0.55, 7.8 - S.boost * 1.25); tl2.set(S.x * 0.9, 1.3 + S.y * 0.6, -9);
    }
    const k = 1 - Math.exp(-dtReal * 5);
    camPos.lerp(tp, k); camLook.lerp(tl2, k);
    camera.position.copy(camPos);
    if (S.trauma > 0) {
      const s = S.trauma * S.trauma * 0.58, t = S.t * 42;
      camera.position.x += Math.sin(t * 1.3) * s; camera.position.y += Math.sin(t * 1.7 + 1) * s; camera.position.z += Math.sin(t * 1.1 + 2) * s * 0.5;
      S.trauma = Math.max(0, S.trauma - dtReal * 1.4);
    }
    camera.lookAt(camLook);
    S.fovKick = Math.max(0, S.fovKick - dtReal * 1.2);
    const fov = (camera.userData.baseFov || 60) + S.boost * 9.5 + S.fovKick * 6.5 + (S.speed / BASE_SPEED - 1) * 4;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dtReal * 4); camera.updateProjectionMatrix(); }
    mountains.forEach((m, i) => { m.position.x = -camPos.x * mpar[i] * 10; });
    sky.position.copy(camera.position);
  }

  // ---- labels on ramps (DOM, crisp text)
  const labelW = [0, 0, 0];
  function stepLabels() {
    const show = S.rowVisible && S.rowZ != null && S.rowZ <= 2 && (S.mode === "ski" || S.mode === "ramp");
    let spacing = 0;
    if (show) {
      const a = toScreen(LANES[0], RAMP_H + 2.6, S.rowZ - RAMP_L), b = toScreen(LANES[1], RAMP_H + 2.6, S.rowZ - RAMP_L);
      spacing = Math.abs(b.x - a.x);
    }
    let maxW = 1;
    labels.forEach((el, i) => { if (!labelW[i] || el.dataset.w !== el.textContent) { labelW[i] = el.offsetWidth || 120; el.dataset.w = el.textContent; } maxW = Math.max(maxW, labelW[i]); });
    const scale = THREE.MathUtils.clamp((spacing * 0.94) / maxW, 0.34, 1.16);
    const fade = show ? THREE.MathUtils.clamp((S.rowZ + 62) / 10, 0, 1) : 0;
    labels.forEach((el, i) => {
      if (!show) { el.style.opacity = "0"; el.classList.remove("aligned"); return; }
      const p = toScreen(LANES[i], RAMP_H + 2.6, S.rowZ - RAMP_L);
      const isAligned = i === S.activeLane;
      el.classList.toggle("aligned", isAligned);
      const scFinal = isAligned ? scale * 1.08 : scale;
      el.style.opacity = p.vis ? fade.toFixed(2) : "0";
      el.style.transform = `translate(-50%, -100%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${scFinal.toFixed(3)})`;
    });
  }

  // ---- adaptive quality
  function watchFps(dtReal) {
    if (lowLocked || !S.skiing || S.paused) return;
    fpsAcc += dtReal; fpsN++; fpsWin += dtReal;
    if (fpsWin >= 2) {
      const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; fpsWin = 0;
      if (fps < 42 && quality === "high") setQuality("low");
      else if (fps < 28 && quality === "low") { setQuality("ultra"); lowLocked = true; }
    }
  }

  function tick(dtReal) {
    if (!S.paused) {
      if (S.hitStop > 0) {
        S.hitStop = Math.max(0, S.hitStop - dtReal);
      } else {
        S.timeScale += (S.tsTarget - S.timeScale) * Math.min(1, dtReal * (S.tsTarget < 1 ? 10 : 4));
        const dt = dtReal * S.timeScale;
        stepSim(dt);
        snow.update(dtReal, S.speed, camPos.x);
      }
      stepCamera(dtReal);
      stepLabels();
      watchFps(dtReal);
    }
    if (glState.lost) return;
    const now = performance.now(); if (fpsCap && now - lastDraw < 1000 / fpsCap - 4) return;
    lastDraw = now; drawN++; if (now - drawT >= 1000) { diag.drawFps = (drawN * 1000) / (now - drawT); drawN = 0; drawT = now; }
    renderer.render(scene, camera);
  }

  // A miss is reported after the row passes (so the kid sees the gap).
  const _push = events.push.bind(events);
  events.push = (e) => { if (e.type === "pending-miss") { S._pendingMiss = true; return events.length; } return _push(e); };

  resize();
  const diag = { get renderer() { return renderer; }, get gpu() { return renderer.mrjGpu || ""; }, get weak() { return weak; }, get soft() { return !!renderer.isSoft; }, get quality() { return quality; }, get fpsCap() { return fpsCap; }, drawFps: 0,
    bear, spawnBear, hideBear, get state() { return S; } };
  window.MRJ_STAGE3D = diag;
  return {
    get renderer() { return renderer; }, camera, scene, S,
    showRow, hideRow, launch, crash, ceremony, reset, setSkiing, pullEvents, tick, skierScreen, toScreen,
    setSteer(v) { S.steer = THREE.MathUtils.clamp(v, -1, 1); },
    setBoost(b) { S.boost = b; },
    setSpeedBonus(v) { S.speedBonus = THREE.MathUtils.clamp(v || 0, 0, 4.5); },
    setPaused(p) { S.paused = !!p; },
    setQuality, get quality() { return quality; },
    getBear: () => ({ on: S.bear.on, x: S.bear.x, z: S.bear.z, dir: S.bear.dir, hit: S.bear.hit }),
    spawnBear, hideBear,
    isAirborne: () => S.mode === "air" || S.mode === "ramp",
    lanes: LANES,
  };
}
