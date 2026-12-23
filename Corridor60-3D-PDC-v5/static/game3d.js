// Corridor60 3D v5 — Aesthetic Smart City Loop + Fixed P&DC Scaling Graphs

// === Tab Switching ===
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'benchTab' && lastBenchData) {
      renderBenchmarkCharts(lastBenchData);
    } else if (btn.dataset.tab === 'benchTab') {
      drawEmptyBenchCharts();
    }
  });
});

// === Zone & Weather Config ===
const WEATHER_FACTOR = { clear: 1.0, rain: 0.80, fog: 0.65, night: 0.85, school_rush: 0.67 };
const ZONES = [
  { id: 0, cam: 'A', name: 'CAM A → B', type: 'School Zone',   distKm: 2.0, baseLimit: 30, hump: true,  color: '#f59e0b', hex: 0xf59e0b },
  { id: 1, cam: 'B', name: 'CAM B → C', type: 'Hospital Zone', distKm: 2.0, baseLimit: 40, hump: true,  color: '#38bdf8', hex: 0x38bdf8 },
  { id: 2, cam: 'C', name: 'CAM C → D', type: 'Residential',   distKm: 2.0, baseLimit: 50, hump: false, color: '#34d399', hex: 0x34d399 },
  { id: 3, cam: 'D', name: 'CAM D → E', type: 'Downtown',      distKm: 2.0, baseLimit: 60, hump: false, color: '#818cf8', hex: 0x818cf8 },
  { id: 4, cam: 'E', name: 'CAM E → F', type: 'School Zone 2', distKm: 2.0, baseLimit: 30, hump: true,  color: '#f59e0b', hex: 0xf59e0b },
  { id: 5, cam: 'F', name: 'CAM F → A', type: 'Arterial Loop', distKm: 2.0, baseLimit: 70, hump: false, color: '#2dd4bf', hex: 0x2dd4bf },
];
const TOTAL_LOOP_KM = 12.0;
const ROAD_HALF_W = 7.4;
const LANE_OFFSETS = [-3.6, 0.0, 3.6];

let currentWeather = 'clear';
let isaEnabled = false;
let audioAlertEnabled = true;
let cameraMode = 0; // 0: Chase, 1: Low Sport, 2: Aerial Overview, 3: Hood
let aiViolationsCaught = 0;
let laneChangeTimestamps = [];
let laneWeavingFlag = false;
let wrongWayFlag = false;
let autoDrive = false;
const benchmarkHistory = [];
let lastBenchData = null;

function getZoneLimit(zoneIdx) {
  const f = WEATHER_FACTOR[currentWeather] || 1.0;
  const n = ZONES.length;
  const safeIdx = Number.isFinite(zoneIdx) ? ((Math.floor(zoneIdx) % n) + n) % n : 0;
  return Math.max(20, Math.round(ZONES[safeIdx].baseLimit * f));
}

// Gentle Web Audio warning beep
let audioCtx = null;
let lastBeepAt = 0;
function playSpeedBeep() {
  if (!audioAlertEnabled) return;
  const now = performance.now();
  if (now - lastBeepAt < 700) return;
  lastBeepAt = now;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.12);
  } catch {}
}

// === Plate Input Sync ===
const plateInput = document.getElementById('plateInput');
plateInput.addEventListener('input', () => {
  document.getElementById('hudPlate').textContent = plateInput.value.toUpperCase() || 'ICT-2026';
});
plateInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === 'Escape') plateInput.blur();
});

// === Keyboard Controls ===
const keys = {};
window.addEventListener('keydown', e => {
  const ae = document.activeElement;
  if (ae && ae.tagName === 'INPUT' && ae.type !== 'checkbox' && ae.type !== 'range') return;
  keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
    if (player.laneIdx > 0) { player.laneIdx--; recordLaneChange(); }
  }
  if (e.code === 'KeyD' || e.code === 'ArrowRight') {
    if (player.laneIdx < 2) { player.laneIdx++; recordLaneChange(); }
  }
  if (e.code === 'KeyC') {
    cameraMode = (cameraMode + 1) % 4;
    const names = ['Chase View', 'Low Sport View', 'Aerial Overview', 'Hood View'];
    showToast(`Camera: ${names[cameraMode]}`);
  }
  if (e.code === 'KeyI') toggleISA();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

function recordLaneChange() {
  const now = performance.now();
  laneChangeTimestamps.push(now);
  laneChangeTimestamps = laneChangeTimestamps.filter(t => now - t < 4000);
  if (laneChangeTimestamps.length >= 4 && !laneWeavingFlag) {
    laneWeavingFlag = true;
    showToast('LANE-WEAVING DETECTED (+PKR 2,500)', true);
  }
}

// === Three.js Scene ===
const container = document.getElementById('threeContainer');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1b2a);
scene.fog = new THREE.FogExp2(0x0d1b2a, 0.0022);

const initW = container.clientWidth || 860;
const initH = container.clientHeight || 520;
const camera = new THREE.PerspectiveCamera(60, initW / initH, 0.2, 1100);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
renderer.setSize(initW, initH);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.domElement.setAttribute('tabindex', '0');
renderer.domElement.style.outline = 'none';
renderer.domElement.addEventListener('pointerdown', () => {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  renderer.domElement.focus();
});
container.appendChild(renderer.domElement);

// Aesthetic Lighting Rig
const hemiLight = new THREE.HemisphereLight(0xc7d2fe, 0x1e3a2f, 0.95);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xfff7ed, 1.05);
dirLight.position.set(100, 180, 70);
scene.add(dirLight);
const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
rimLight.position.set(-90, 65, -100);
scene.add(rimLight);
const warmFill = new THREE.DirectionalLight(0xfbbf24, 0.22);
warmFill.position.set(40, 30, -140);
scene.add(warmFill);

// Soft Sky Gradient Dome + Horizon Moon/Glow
function createSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#070f21');
  grad.addColorStop(0.45, '#112240');
  grad.addColorStop(0.75, '#1e3a5f');
  grad.addColorStop(1.0, '#0f2922');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);
  return new THREE.CanvasTexture(c);
}
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(520, 24, 16),
  new THREE.MeshBasicMaterial({ map: createSkyTexture(), side: THREE.BackSide, fog: false })
);
scene.add(skyDome);

const moonOrb = new THREE.Mesh(
  new THREE.SphereGeometry(14, 18, 18),
  new THREE.MeshBasicMaterial({ color: 0xfef3c7, fog: false })
);
moonOrb.position.set(-180, 145, -260);
scene.add(moonOrb);

// Subtle Twinkling Starfield
const starGeo = new THREE.BufferGeometry();
const starCount = 260;
const starPos = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.random() * Math.PI * 0.42;
  const r = 460;
  starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
  starPos[i * 3 + 1] = Math.max(40, r * Math.cos(phi));
  starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
}
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xe2e8f0, size: 1.5, transparent: true, opacity: 0.75, fog: false }));
scene.add(stars);

// Irregular Winding Closed Smart City Loop (CatmullRomCurve3)
const controlPts = [
  new THREE.Vector3(-120, 0, -90),
  new THREE.Vector3(-45,  0, -145),
  new THREE.Vector3(55,   0, -120),
  new THREE.Vector3(145,  0, -75),
  new THREE.Vector3(165,  0, 15),
  new THREE.Vector3(110,  0, 105),
  new THREE.Vector3(35,   0, 130),
  new THREE.Vector3(-35,  0, 72),
  new THREE.Vector3(-115, 0, 95),
  new THREE.Vector3(-165, 0, 20),
];
const roadCurve = new THREE.CatmullRomCurve3(controlPts, true, 'catmullrom', 0.55);

function getRoadFrame(tNorm) {
  const t = ((tNorm % 1) + 1) % 1;
  const pos = roadCurve.getPointAt(t);
  const forward = roadCurve.getTangentAt(t).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(forward, up).normalize();
  return { pos, forward, right, up };
}
function getHeadingAngle(forward) {
  return Math.atan2(forward.x, forward.z);
}

// Rich Textured Ground Plane
function createGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f2920';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2500; i++) {
    const shade = Math.random() > 0.5 ? '#14382b' : '#0b2019';
    ctx.fillStyle = shade;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  return tex;
}
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1000, 1000),
  new THREE.MeshStandardMaterial({ map: createGrassTexture(), roughness: 0.95 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.35;
scene.add(ground);

// Distant Rolling Horizon Hills
const hillMatA = new THREE.MeshStandardMaterial({ color: 0x0f2d26, roughness: 0.95 });
const hillMatB = new THREE.MeshStandardMaterial({ color: 0x133830, roughness: 0.92 });
for (let i = 0; i < 18; i++) {
  const ang = (i / 18) * Math.PI * 2;
  const dist = 290 + (i % 3) * 45;
  const radius = 55 + (i % 4) * 18;
  const height = 28 + (i % 5) * 12;
  const hill = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 10), i % 2 === 0 ? hillMatA : hillMatB);
  hill.position.set(Math.cos(ang) * dist, height * 0.42 - 4, Math.sin(ang) * dist);
  hill.scale.set(1.4, 1, 1.1);
  scene.add(hill);
}

// Procedural Asphalt Texture
function createAsphaltTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 7000; i++) {
    const g = 28 + Math.floor(Math.random() * 26);
    ctx.fillStyle = `rgb(${g},${g + 4},${g + 10})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Subtle tire wear lanes
  ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.fillRect(72, 0, 48, 512);
  ctx.fillRect(232, 0, 48, 512);
  ctx.fillRect(392, 0, 48, 512);
  // Crisp amber/yellow shoulder lines
  ctx.fillStyle = '#facc15';
  ctx.fillRect(14, 0, 9, 512);
  ctx.fillRect(489, 0, 9, 512);
  // Dashed white lane dividers
  ctx.fillStyle = '#f1f5f9';
  for (let y = 0; y < 512; y += 64) {
    ctx.fillRect(172, y, 7, 36);
    ctx.fillRect(333, y, 7, 36);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 76);
  return tex;
}

// Build smooth closed ribbon geometry along the loop (FIXED winding order!)
function buildClosedRibbon(steps, offL, offR, yOff) {
  const posArr = [], uvArr = [], idxArr = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const { pos, right } = getRoadFrame(t);
    const pL = pos.clone().addScaledVector(right, offL);
    const pR = pos.clone().addScaledVector(right, offR);
    posArr.push(pL.x, yOff, pL.z, pR.x, yOff, pR.z);
    uvArr.push(0, t, 1, t);
    if (i < steps) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idxArr.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  geo.setIndex(idxArr);
  geo.computeVertexNormals();
  return geo;
}

// Road surface, raised concrete curbs, sleek guardrails (DoubleSide for guaranteed visibility)
scene.add(new THREE.Mesh(
  buildClosedRibbon(540, -ROAD_HALF_W, ROAD_HALF_W, 0.04),
  new THREE.MeshStandardMaterial({ map: createAsphaltTexture(), roughness: 0.68, metalness: 0.1, side: THREE.DoubleSide })
));
const curbMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.78, side: THREE.DoubleSide });
scene.add(new THREE.Mesh(buildClosedRibbon(380, -ROAD_HALF_W - 1.0, -ROAD_HALF_W, 0.18), curbMat));
scene.add(new THREE.Mesh(buildClosedRibbon(380, ROAD_HALF_W, ROAD_HALF_W + 1.0, 0.18), curbMat));
const railMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7, roughness: 0.28, side: THREE.DoubleSide });
scene.add(new THREE.Mesh(buildClosedRibbon(380, -ROAD_HALF_W - 1.25, -ROAD_HALF_W - 1.05, 0.78), railMat));
scene.add(new THREE.Mesh(buildClosedRibbon(380, ROAD_HALF_W + 1.05, ROAD_HALF_W + 1.25, 0.78), railMat));

// Zone-colored neon edge guide strips on both sides
ZONES.forEach((z, idx) => {
  for (const s of [-1, 1]) {
    const pts = [];
    for (let k = 0; k <= 40; k++) {
      const t = (idx / ZONES.length) + (k / 40) * (1 / ZONES.length);
      const { pos, right } = getRoadFrame(t);
      const p = pos.clone().addScaledVector(right, s * (ROAD_HALF_W + 0.3));
      pts.push(new THREE.Vector3(p.x, 0.24, p.z));
    }
    scene.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: z.hex })
    ));
  }
});

// === Aesthetic Procedural Window Facade Textures ===
function createFacadeTexture(bgHex, winLitHex, winDarkHex, cols, rows, accentHex = null) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 256);
  const cw = 256 / cols;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const lit = Math.random() > 0.38;
      ctx.fillStyle = lit ? winLitHex : winDarkHex;
      ctx.fillRect(col * cw + 4, r * rh + 4, cw - 8, rh - 8);
    }
    if (accentHex && r % 3 === 0) {
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, r * rh, 256, 3);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const downtownTexA = createFacadeTexture('#0f172a', '#fde68a', '#1e3a5f', 6, 10, '#38bdf8');
const downtownTexB = createFacadeTexture('#172554', '#bae6fd', '#0f172a', 5, 12, '#818cf8');
const schoolTex    = createFacadeTexture('#b45309', '#fef3c7', '#451a03', 6, 4, '#facc15');
const hospitalTex  = createFacadeTexture('#f1f5f9', '#bae6fd', '#94a3b8', 6, 6, '#38bdf8');
const homeTexA     = createFacadeTexture('#475569', '#fde68a', '#1e293b', 4, 3);
const homeTexB     = createFacadeTexture('#57534e', '#fed7aa', '#292524', 4, 3);

// Reusable Aesthetic Materials
const trunkMat   = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.92 });
const pineDark   = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.85 });
const pineMid    = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.82 });
const pineLight  = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.80 });
const leafA      = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.78 });
const leafB      = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.82 });
const autumnLeaf = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.82 });
const roofDark   = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
const roofRed    = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.75 });
const poleMat    = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.3 });
const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
const glowSpriteMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.22, depthWrite: false });

// === Aesthetic Asset Builders ===
function buildPineTree(scale = 1.0) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 3.2, 7), trunkMat);
  trunk.position.y = 1.6;
  g.add(trunk);
  const t1 = new THREE.Mesh(new THREE.ConeGeometry(2.8, 4.0, 8), pineDark); t1.position.y = 4.2; g.add(t1);
  const t2 = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.5, 8), pineMid);  t2.position.y = 6.2; g.add(t2);
  const t3 = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.8, 8), pineLight);t3.position.y = 8.0; g.add(t3);
  g.scale.setScalar(scale);
  return g;
}

function buildLeafyTree(scale = 1.0, isAutumn = false) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.42, 3.6, 7), trunkMat);
  trunk.position.y = 1.8;
  g.add(trunk);
  const mainMat = isAutumn ? autumnLeaf : leafB;
  const topMat  = isAutumn ? autumnLeaf : leafA;
  const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(2.2, 1), mainMat); c1.position.set(0, 4.8, 0); g.add(c1);
  const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.5, 1), topMat);  c2.position.set(1.1, 4.3, 0.6); g.add(c2);
  const c3 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4, 1), mainMat); c3.position.set(-1.0, 4.5, -0.5); g.add(c3);
  g.scale.setScalar(scale);
  return g;
}

function buildStreetLamp() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.7, 8), poleMat);
  base.position.y = 0.35;
  g.add(base);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.16, 7.6, 8), poleMat);
  mast.position.y = 4.2;
  g.add(mast);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 0.16), poleMat);
  arm.position.set(1.2, 7.9, 0);
  arm.rotation.z = 0.12;
  g.add(arm);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.38), poleMat);
  housing.position.set(2.35, 8.0, 0);
  g.add(housing);
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.10, 0.30), lampHeadMat);
  bulb.position.set(2.35, 7.88, 0);
  g.add(bulb);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.3, 10, 10), glowSpriteMat);
  halo.position.set(2.35, 7.75, 0);
  g.add(halo);
  return g;
}

function buildSkyscraper(h, w, d, variant) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    map: variant === 0 ? downtownTexA : downtownTexB,
    roughness: 0.35,
    metalness: 0.55,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  body.position.y = h / 2;
  g.add(body);
  // Roof mechanical crown & glowing accent band
  const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, 2.2, d * 0.65), roofDark);
  crown.position.y = h + 1.1;
  g.add(crown);
  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.35, 0.45, d + 0.35),
    new THREE.MeshBasicMaterial({ color: variant === 0 ? 0x38bdf8 : 0x818cf8 })
  );
  trim.position.y = h - 0.3;
  g.add(trim);
  // Antenna spire
  if (h > 30) {
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 7, 6), poleMat);
    spire.position.y = h + 5.5;
    g.add(spire);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    beacon.position.y = h + 9.1;
    g.add(beacon);
  }
  return g;
}

function buildSchoolBuilding() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(16, 8.2, 10), new THREE.MeshStandardMaterial({ map: schoolTex, roughness: 0.68 }));
  body.position.y = 4.1;
  g.add(body);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(17.2, 1.0, 11.2), roofRed);
  roof.position.y = 8.7;
  g.add(roof);
  const porch = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.5, 2.8), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.6 }));
  porch.position.set(0, 3.8, -6.0);
  g.add(porch);
  const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 12, 6), poleMat);
  flagPole.position.set(-9.5, 6.0, -3);
  g.add(flagPole);
  const flag = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.4, 0.1), new THREE.MeshBasicMaterial({ color: 0x16a34a }));
  flag.position.set(-8.2, 11.0, -3);
  g.add(flag);
  return g;
}

function buildHospitalBuilding() {
  const g = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.BoxGeometry(16, 15, 11), new THREE.MeshStandardMaterial({ map: hospitalTex, roughness: 0.42, metalness: 0.15 }));
  tower.position.y = 7.5;
  g.add(tower);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.9, 11.6), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4 }));
  roof.position.y = 15.45;
  g.add(roof);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 0.4), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 0.4), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  const cGrp = new THREE.Group();
  cGrp.add(crossV, crossH);
  cGrp.position.set(0, 11.5, -5.75);
  g.add(cGrp);
  return g;
}

function buildResidentialHome(variant) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(8.8, 5.4, 8.2),
    new THREE.MeshStandardMaterial({ map: variant === 0 ? homeTexA : homeTexB, roughness: 0.78 })
  );
  body.position.y = 2.7;
  g.add(body);
  // Pitched pyramid/gable roof
  const roof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 3.6, 4), variant === 0 ? roofDark : roofRed);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 7.2;
  g.add(roof);
  return g;
}

// === Populate Loop with Streetlights, Aesthetic Trees & Zone Buildings ===
for (let i = 0; i < 66; i++) {
  const t = i / 66;
  const zIdx = Math.floor(t * ZONES.length) % ZONES.length;
  const { pos, right, forward } = getRoadFrame(t);
  const angle = getHeadingAngle(forward);

  // Curved modern streetlight alternating sides
  const side = i % 2 === 0 ? -1 : 1;
  const lp = pos.clone().addScaledVector(right, side * (ROAD_HALF_W + 1.8));
  const lamp = buildStreetLamp();
  lamp.position.set(lp.x, 0, lp.z);
  lamp.rotation.y = angle + (side === -1 ? Math.PI : 0);
  scene.add(lamp);

  // Zone-themed scenery outside both sides
  for (const s of [-1, 1]) {
    const distOut = ROAD_HALF_W + 16 + ((i * 11) % 14);
    const bp = pos.clone().addScaledVector(right, s * distOut);

    if (zIdx === 3) {
      if (i % 2 === 0) {
        const h = 22 + (i % 5) * 10;
        const b = buildSkyscraper(h, 11 + (i % 3) * 2, 11, (i + (s > 0 ? 1 : 0)) % 2);
        b.position.set(bp.x, 0, bp.z);
        b.rotation.y = angle;
        scene.add(b);
      } else {
        const tr = buildLeafyTree(0.95 + (i % 3) * 0.12, false);
        tr.position.set(pos.x + right.x * s * (ROAD_HALF_W + 8), 0, pos.z + right.z * s * (ROAD_HALF_W + 8));
        scene.add(tr);
      }
    } else if (zIdx === 0 || zIdx === 4) {
      if (i % 4 === 0 && s === 1) {
        const school = buildSchoolBuilding();
        school.position.set(bp.x, 0, bp.z);
        school.rotation.y = angle + (s === -1 ? Math.PI : 0);
        scene.add(school);
      } else {
        const tr = (i % 3 === 0)
          ? buildLeafyTree(1.0 + (i % 2) * 0.25, i % 6 === 0)
          : buildPineTree(0.9 + (i % 3) * 0.22);
        tr.position.set(bp.x - right.x * s * 6, 0, bp.z - right.z * s * 6);
        scene.add(tr);
      }
    } else if (zIdx === 1) {
      if (i % 5 === 0 && s === -1) {
        const hosp = buildHospitalBuilding();
        hosp.position.set(bp.x, 0, bp.z);
        hosp.rotation.y = angle + Math.PI;
        scene.add(hosp);
      } else {
        const tr = buildPineTree(1.0 + (i % 2) * 0.2);
        tr.position.set(bp.x - right.x * s * 5, 0, bp.z - right.z * s * 5);
        scene.add(tr);
      }
    } else if (zIdx === 2) {
      if (i % 2 === 0) {
        const home = buildResidentialHome((i + (s > 0 ? 1 : 0)) % 2);
        home.position.set(bp.x, 0, bp.z);
        home.rotation.y = angle;
        scene.add(home);
      } else {
        const tr = buildLeafyTree(0.95 + (i % 3) * 0.18, i % 5 === 0);
        tr.position.set(pos.x + right.x * s * (ROAD_HALF_W + 9), 0, pos.z + right.z * s * (ROAD_HALF_W + 9));
        scene.add(tr);
      }
    } else {
      // Arterial parkway: lush double row of pines & leafy trees
      const tr = (i % 2 === 0) ? buildPineTree(1.05 + (i % 3) * 0.2) : buildLeafyTree(1.0 + (i % 2) * 0.25, i % 7 === 0);
      tr.position.set(bp.x - right.x * s * 7, 0, bp.z - right.z * s * 7);
      scene.add(tr);
    }
  }
}

// === Overhead ANPR Gantries, Dynamic VMS Signs, Speed Humps & Flashing Beacons ===
const beacons = [];
const irLeds = [];
const gantrySigns = [];

function createSignCanvas(title, sub, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#090f1d'; ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = color; ctx.lineWidth = 10; ctx.strokeRect(5, 5, 502, 150);
  ctx.fillStyle = color; ctx.font = 'bold 58px Segoe UI, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(title, 256, 78);
  ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 28px Segoe UI, sans-serif';
  ctx.fillText(sub, 256, 128);
  return new THREE.CanvasTexture(c);
}

ZONES.forEach((zone, idx) => {
  const t = idx / ZONES.length;
  const { pos, forward } = getRoadFrame(t);
  const g = new THREE.Group();
  g.position.set(pos.x, 0, pos.z);
  g.rotation.y = getHeadingAngle(forward);

  const trussMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.78, roughness: 0.26 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.55 });

  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.75, 9.4, 0.75), trussMat);
    leg.position.set(sx * (ROAD_HALF_W + 1.5), 4.7, 0);
    g.add(leg);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.8, 1.8), darkMat);
    foot.position.set(sx * (ROAD_HALF_W + 1.5), 0.4, 0);
    g.add(foot);
  }
  const span = (ROAD_HALF_W + 1.9) * 2;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(span, 0.7, 1.35), trussMat);
  topBar.position.set(0, 9.1, 0);
  g.add(topBar);

  const tex = createSignCanvas(`CAM ${zone.cam} • ${getZoneLimit(idx)} km/h`, zone.type.toUpperCase(), zone.color);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(11.0, 3.2),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
  );
  sign.position.set(0, 10.75, 0);
  sign.rotation.y = Math.PI;
  g.add(sign);
  gantrySigns.push({ mesh: sign, zoneIdx: idx });

  const coneMat = new THREE.MeshBasicMaterial({ color: zone.hex, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false });
  LANE_OFFSETS.forEach(lx => {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.52, 1.25), darkMat);
    pod.position.set(lx, 8.35, 0.3);
    g.add(pod);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    led.position.set(lx, 8.25, 0.96);
    g.add(led);
    irLeds.push(led);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.2, 7.9, 12, 1, true), coneMat);
    cone.position.set(lx, 4.35, 0);
    g.add(cone);
  });

  if (zone.hump) {
    const hT = (t + 0.025) % 1;
    const hf = getRoadFrame(hT);
    const hg = new THREE.Group();
    hg.position.set(hf.pos.x, 0.10, hf.pos.z);
    hg.rotation.y = getHeadingAngle(hf.forward);
    const hump = new THREE.Mesh(
      new THREE.BoxGeometry(ROAD_HALF_W * 1.9, 0.24, 1.9),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x78350f, emissiveIntensity: 0.5 })
    );
    hg.add(hump);
    for (let sx = -5.5; sx <= 5.5; sx += 2.2) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 3.8), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
      stripe.position.set(sx, 0.04, 2.9);
      hg.add(stripe);
    }
    scene.add(hg);

    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 12), new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
    b1.position.set(-(ROAD_HALF_W + 1.5), 9.9, 0);
    const b2 = b1.clone(); b2.position.x = ROAD_HALF_W + 1.5;
    g.add(b1, b2);
    beacons.push(b1, b2);
  }
  scene.add(g);
});

function refreshGantrySigns() {
  gantrySigns.forEach(({ mesh, zoneIdx }) => {
    const z = ZONES[zoneIdx];
    mesh.material.map = createSignCanvas(`CAM ${z.cam} • ${getZoneLimit(zoneIdx)} km/h`, z.type.toUpperCase(), z.color);
    mesh.material.needsUpdate = true;
  });
}

// === Sleek Aesthetic 3D Vehicles (Mirrors, Spoilers, Alloy Rims, Glowing Lights) ===
function createVehicleMesh(type, colorHex, isPlayer = false) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.22, metalness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.95 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.16 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfefce8 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

  const wheels = [];
  function addWheel(wx, wy, wz, r = 0.44) {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.36, 16), wheelMat);
    tire.rotation.z = Math.PI / 2;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.40, 12), rimMat);
    rim.rotation.z = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.43, 8), trimMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(tire, rim, hub);
    g.add(wg);
    wheels.push(wg);
  }

  let tailLights = [];
  if (type === 'truck') {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.9, 2.1), bodyMat); cab.position.set(0, 1.38, 1.55); g.add(cab);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.78, 0.14), glassMat); windshield.position.set(0, 1.72, 2.58); g.add(windshield);
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(2.38, 2.45, 4.7), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45 })); cargo.position.set(0, 1.7, -1.9); g.add(cargo);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.28, 4.72), new THREE.MeshBasicMaterial({ color: colorHex })); stripe.position.set(0, 1.65, -1.9); g.add(stripe);
    addWheel(-1.12, 0.48, 1.72, 0.5); addWheel(1.12, 0.48, 1.72, 0.5);
    addWheel(-1.12, 0.48, -2.55, 0.5); addWheel(1.12, 0.48, -2.55, 0.5);
    const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.2, 0.12), headMat); hlL.position.set(-0.78, 0.85, 2.61);
    const hlR = hlL.clone(); hlR.position.x = 0.78; g.add(hlL, hlR);
    const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.12), tailMat.clone()); tlL.position.set(-0.82, 0.88, -4.26);
    const tlR = tlL.clone(); tlR.position.x = 0.82; g.add(tlL, tlR); tailLights = [tlL, tlR];
  } else {
    const isSuv = type === 'suv';
    const hBody = isSuv ? 0.88 : 0.62;
    const len = isSuv ? 4.65 : 4.55;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.22, len + 0.08), trimMat);
    chassis.position.set(0, 0.42, 0);
    g.add(chassis);
    const lower = new THREE.Mesh(new THREE.BoxGeometry(2.04, hBody, len), bodyMat);
    lower.position.set(0, isSuv ? 0.86 : 0.72, 0);
    g.add(lower);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, isSuv ? 0.72 : 0.58, isSuv ? 3.1 : 2.28), bodyMat);
    cabin.position.set(0, isSuv ? 1.56 : 1.28, isSuv ? -0.25 : -0.18);
    g.add(cabin);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.82, isSuv ? 0.54 : 0.44, isSuv ? 2.75 : 2.34), glassMat);
    glass.position.set(0, isSuv ? 1.54 : 1.26, isSuv ? -0.22 : -0.14);
    g.add(glass);

    // Side mirrors
    const mL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.2), bodyMat); mL.position.set(-1.12, 1.12, 0.55);
    const mR = mL.clone(); mR.position.x = 1.12; g.add(mL, mR);

    if (isSuv) {
      // Roof rack rails
      const rL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 2.7), rimMat); rL.position.set(-0.68, 1.98, -0.25);
      const rR = rL.clone(); rR.position.x = 0.68; g.add(rL, rR);
    } else {
      // Sport rear spoiler
      const sp = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.10, 0.34), trimMat); sp.position.set(0, 1.12, -2.14);
      g.add(sp);
    }

    addWheel(-1.02, 0.44, 1.38); addWheel(1.02, 0.44, 1.38);
    addWheel(-1.02, 0.44, -1.38); addWheel(1.02, 0.44, -1.38);

    const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.16, 0.14), headMat); hlL.position.set(-0.68, 0.78, len / 2 + 0.02);
    const hlR = hlL.clone(); hlR.position.x = 0.68; g.add(hlL, hlR);
    const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.14), tailMat.clone()); tlL.position.set(-0.66, 0.78, -len / 2 - 0.02);
    const tlR = tlL.clone(); tlR.position.x = 0.66; g.add(tlL, tlR); tailLights = [tlL, tlR];
  }

  let siren = null;
  if (isPlayer) {
    siren = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 0.3), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    siren.position.set(0, 1.72, -0.1);
    siren.visible = false;
    g.add(siren);
    const beam = new THREE.Mesh(
      new THREE.ConeGeometry(3.6, 20, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfef9c3, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.rotation.x = Math.PI / 2; beam.position.set(0, 0.76, 12);
    g.add(beam);
  }
  return { group: g, wheels, bodyMat, tailLights, siren };
}

const playerVeh = createVehicleMesh('sedan', 0x38bdf8, true);
scene.add(playerVeh.group);

// AI Traffic across the 6-zone loop
const aiCars = [];
const aiPalette = [0xe2e8f0, 0xfbbf24, 0x60a5fa, 0x10b981, 0xa78bfa, 0xec4899, 0x94a3b8];
const aiTypes = ['sedan', 'suv', 'sedan', 'truck', 'suv'];
for (let i = 0; i < 16; i++) {
  const isSpeeder = i % 4 === 1;
  const veh = createVehicleMesh(
    isSpeeder ? 'sedan' : aiTypes[i % aiTypes.length],
    isSpeeder ? 0xf97316 : aiPalette[i % aiPalette.length],
    false
  );
  scene.add(veh.group);
  aiCars.push({
    t: i / 16,
    lane: LANE_OFFSETS[i % 3],
    baseSpeed: isSpeeder ? 68 : 34 + (i % 5) * 6,
    isSpeeder,
    lastZone: Math.floor((i / 16) * ZONES.length),
    veh,
  });
}

// Rain particles
const rainCount = 700;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(rainCount * 3);
for (let i = 0; i < rainCount; i++) {
  rainPos[i * 3] = (Math.random() - 0.5) * 50;
  rainPos[i * 3 + 1] = Math.random() * 24;
  rainPos[i * 3 + 2] = (Math.random() - 0.5) * 60;
}
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainPoints = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0x93c5fd, size: 0.18 }));
rainPoints.visible = false;
scene.add(rainPoints);

// === Player State ===
const player = {
  t: 0.002,
  laneIdx: 1,
  laneOffset: 0.0,
  speedKmh: 0,
  peakSpeed: 0,
  simTimeMin: 0,
  activeZone: 0,
  zoneStartTimeMin: 0,
  zoneSpeedSum: 0,
  zoneSamples: 0,
  zoneStats: [],
  finished: false,
  telemetry: [],
};

// === Minimap (Irregular Loop + 6 Zones) ===
const mmCanvas = document.getElementById('minimapCanvas');
const mmCtx = mmCanvas.getContext('2d');
const roadPts2D = roadCurve.getPoints(140);
function worldToMini(x, z) {
  return [((x + 190) / 380) * mmCanvas.width, ((z + 170) / 340) * mmCanvas.height];
}
function drawMinimap() {
  mmCtx.clearRect(0, 0, mmCanvas.width, mmCanvas.height);
  for (let z = 0; z < ZONES.length; z++) {
    mmCtx.beginPath();
    mmCtx.strokeStyle = ZONES[z].color;
    mmCtx.lineWidth = 4;
    const i0 = Math.floor((z / ZONES.length) * 140);
    const i1 = Math.floor(((z + 1) / ZONES.length) * 140);
    for (let i = i0; i <= i1; i++) {
      const p = roadPts2D[i % 140];
      const [mx, my] = worldToMini(p.x, p.z);
      if (i === i0) mmCtx.moveTo(mx, my); else mmCtx.lineTo(mx, my);
    }
    mmCtx.stroke();
  }
  mmCtx.font = 'bold 9px Segoe UI, sans-serif';
  mmCtx.fillStyle = '#f8fafc';
  ZONES.forEach((z, idx) => {
    const p = roadCurve.getPointAt(idx / ZONES.length);
    const [mx, my] = worldToMini(p.x, p.z);
    mmCtx.fillText(z.cam, mx - 3, my - 4);
  });
  aiCars.forEach(ai => {
    const [mx, my] = worldToMini(ai.veh.group.position.x, ai.veh.group.position.z);
    mmCtx.fillStyle = ai.isSpeeder ? '#f97316' : '#94a3b8';
    mmCtx.beginPath(); mmCtx.arc(mx, my, 2.2, 0, Math.PI * 2); mmCtx.fill();
  });
  const [px, py] = worldToMini(playerVeh.group.position.x, playerVeh.group.position.z);
  mmCtx.fillStyle = '#38bdf8';
  mmCtx.beginPath(); mmCtx.arc(px, py, 4.2, 0, Math.PI * 2); mmCtx.fill();
}

// === UI Helpers ===
function triggerCameraFlash() {
  const fl = document.getElementById('cameraFlash');
  fl.classList.add('active');
  setTimeout(() => fl.classList.remove('active'), 140);
}
function showToast(msg, isDanger = false) {
  const el = document.getElementById('gantryToast');
  el.textContent = msg;
  el.style.borderColor = isDanger ? '#ef4444' : '#38bdf8';
  el.classList.remove('hidden');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add('hidden'), 2600);
}
function toggleISA() {
  isaEnabled = !isaEnabled;
  const btn = document.getElementById('btnISA');
  const pill = document.getElementById('isaStatusPill');
  btn.classList.toggle('active', isaEnabled);
  btn.textContent = isaEnabled ? 'ISA Shield: ON' : 'Safety Shield (ISA)';
  pill.textContent = isaEnabled ? 'ISA Shield: ACTIVE' : 'ISA Shield: OFF';
  pill.style.background = isaEnabled ? '#0f766e' : '';
  showToast(isaEnabled ? 'Safety Shield ON — Speed capped to active zone limit' : 'Safety Shield OFF');
}
document.getElementById('btnISA').onclick = toggleISA;

document.getElementById('btnBeep').onclick = e => {
  audioAlertEnabled = !audioAlertEnabled;
  e.target.textContent = `Alert Audio: ${audioAlertEnabled ? 'ON' : 'OFF'}`;
};
document.getElementById('btnAutoDrive').onclick = e => {
  autoDrive = !autoDrive;
  e.target.textContent = autoDrive ? 'Stop Demo AI' : 'Demo "Yo-Yo" AI';
  e.target.classList.toggle('primary', autoDrive);
};
document.getElementById('btnReset').onclick = resetRun;
document.getElementById('btnCloseChallan').onclick = () => document.getElementById('challanModal').classList.add('hidden');
document.getElementById('weatherSelect').onchange = e => {
  currentWeather = e.target.value;
  applyWeather(currentWeather);
  refreshGantrySigns();
};

function applyWeather(w) {
  rainPoints.visible = (w === 'rain');
  if (w === 'fog') {
    scene.background.setHex(0x334155); scene.fog = new THREE.FogExp2(0x334155, 0.011);
  } else if (w === 'rain') {
    scene.background.setHex(0x0f172a); scene.fog = new THREE.FogExp2(0x0f172a, 0.0055);
  } else if (w === 'night') {
    scene.background.setHex(0x030712); scene.fog = new THREE.FogExp2(0x030712, 0.004);
  } else {
    scene.background.setHex(0x0d1b2a); scene.fog = new THREE.FogExp2(0x0d1b2a, 0.0022);
  }
}

function resetRun() {
  player.t = 0.002;
  cameraInitialized = false;
  player.laneIdx = 1;
  player.laneOffset = 0;
  player.speedKmh = 0;
  player.peakSpeed = 0;
  player.simTimeMin = 0;
  player.activeZone = 0;
  player.zoneStartTimeMin = 0;
  player.zoneSpeedSum = 0;
  player.zoneSamples = 0;
  player.zoneStats = [];
  player.finished = false;
  player.telemetry = [];
  laneChangeTimestamps = [];
  laneWeavingFlag = false;
  wrongWayFlag = false;
  for (let i = 0; i < 6; i++) {
    const el = document.getElementById(`cp${i}Status`);
    if (el) { el.textContent = 'Waiting'; el.style.color = '#94a3b8'; }
  }
  document.getElementById('verdictBadge').textContent = 'Complete the loop CAM A → F';
  document.getElementById('verdictBadge').className = 'verdict-pill neutral';
  document.getElementById('challanModal').classList.add('hidden');
  drawTelemetry();
}

function renderLeaderboard(runs) {
  const tbody = document.querySelector('#leaderTable tbody');
  if (!runs || !runs.length) return;
  tbody.innerHTML = runs.map(r => `
    <tr>
      <td><b>${r.plate}</b></td>
      <td>${r.weather}</td>
      <td>${r.avg_speed}</td>
      <td>${r.fine}</td>
      <td>${r.verdict.split(' ')[0]}</td>
    </tr>
  `).join('');
}
fetch('/api/leaderboard').then(r => r.json()).then(d => renderLeaderboard(d.runs)).catch(() => {});

function drawTelemetry() {
  const c = document.getElementById('telemetryChart');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, c.width, c.height);
  if (player.telemetry.length < 2) return;
  const maxS = 110;
  ctx.beginPath(); ctx.setLineDash([4, 3]); ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5;
  player.telemetry.forEach((pt, i) => {
    const x = (i / Math.max(player.telemetry.length - 1, 1)) * c.width;
    const y = c.height - (Math.min(pt.lim, maxS) / maxS) * (c.height - 10) - 5;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
  player.telemetry.forEach((pt, i) => {
    const x = (i / Math.max(player.telemetry.length - 1, 1)) * c.width;
    const y = c.height - (Math.min(pt.spd, maxS) / maxS) * (c.height - 10) - 5;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

async function submitToBackend() {
  const payload = {
    plate: plateInput.value.toUpperCase() || 'ICT-2026',
    weather: currentWeather,
    is_emergency: document.getElementById('emergencyToggle').checked,
    isa_enabled: isaEnabled,
    peak_speed: player.peakSpeed,
    lane_weaving: laneWeavingFlag,
    wrong_way: wrongWayFlag,
    zone_stats: player.zoneStats,
    batch_size: 100000,
    mpi_ranks: 4,
  };
  try {
    const resp = await fetch('/api/evaluate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await resp.json();
    const p = data.player;
    const vb = document.getElementById('verdictBadge');
    vb.textContent = p.verdict;
    vb.className = 'verdict-pill ' + (p.fine_pkr > 0 ? 'bad' : 'ok');
    document.getElementById('vFine').textContent = p.fine_pkr.toLocaleString();
    document.getElementById('vPoints').textContent = `${p.points_remaining} / 100`;
    document.getElementById('vOffenses').textContent = p.offense_count;
    document.getElementById('vStatus').textContent = p.license_status;

    document.getElementById('chBadge').textContent = p.verdict;
    document.getElementById('chPlate').textContent = p.plate;
    document.getElementById('chTime').textContent = p.timestamp;
    document.getElementById('chSpeed').textContent = `${p.avg_ac} km/h (lim ${p.limit_kmh})`;
    document.getElementById('chZones').textContent = `${p.violated_zones} / 6`;
    document.getElementById('chFine').textContent = `PKR ${p.fine_pkr.toLocaleString()}`;
    document.getElementById('chTags').innerHTML = (p.reasons || []).map(r => `<span class="hm-seg amber">${r}</span>`).join(' ');
    document.getElementById('challanModal').classList.remove('hidden');

    renderLeaderboard(data.leaderboard);
    const seq = data.pdc.sequential_numpy;
    const mpi = data.pdc.mpi;
    const mpiMs = mpi ? (mpi.total_parallel_ms ?? mpi.total_ms) : null;
    document.getElementById('pdcLiveOut').innerHTML =
      `<b>NumPy (100k):</b> ${seq.elapsed_ms} ms (${seq.violations.toLocaleString()} violations)<br>` +
      (mpiMs !== null ? `<b>MS-MPI (${mpi.ranks} ranks):</b> ${mpiMs} ms` : `<b>MS-MPI:</b> not detected locally`);
  } catch {
    showToast('Could not reach Flask backend', true);
  }
}


// === 3D Smart Adaptive Traffic Signals (Road Loop Sensors in 3D Drive) ===
let sig3dAdaptive = true;
const sig3dConfig = [
  { id: 0, name: 'Signal 1 (Mid-Loop)', t: 0.25, sensorSpan: 0.045, maxGreen: 60, minGreen: 6, yellow: 2.5, redDur: 12 },
  { id: 1, name: 'Signal 2 (Downtown)', t: 0.75, sensorSpan: 0.045, maxGreen: 60, minGreen: 6, yellow: 2.5, redDur: 12 },
];

const smartSignals3D = [];

function createSignalBoardCanvas(title, sub, borderColor) {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#090f1d';
  ctx.fillRect(0, 0, 384, 128);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 376, 120);
  ctx.fillStyle = borderColor;
  ctx.font = 'bold 40px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 192, 58);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 24px Segoe UI, sans-serif';
  ctx.fillText(sub, 192, 100);
  return new THREE.CanvasTexture(c);
}

sig3dConfig.forEach(cfg => {
  const { pos, forward, right } = getRoadFrame(cfg.t);
  const g = new THREE.Group();
  g.position.set(pos.x, 0, pos.z);
  g.rotation.y = getHeadingAngle(forward);

  const poleMat3 = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.3 });
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.55, 8.2, 0.55), poleMat3);
    leg.position.set(sx * (ROAD_HALF_W + 1.3), 4.1, 0);
    g.add(leg);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry((ROAD_HALF_W + 1.6) * 2, 0.5, 0.9), poleMat3);
  bar.position.set(0, 8.0, 0);
  g.add(bar);

  // Stop line on road
  const stopLine = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF_W * 1.9, 0.75),
    new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
  );
  stopLine.rotation.x = -Math.PI / 2;
  stopLine.position.set(0, 0.09, -1.8);
  g.add(stopLine);

  // Signal light housing + 3 glowing lamps
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.0, 0.8), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
  box.position.set(0, 7.9, -0.55);
  g.add(box);
  const redLamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 12), new THREE.MeshBasicMaterial({ color: 0x450a0a }));
  redLamp.position.set(-0.75, 7.9, -0.95);
  const yelLamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 12), new THREE.MeshBasicMaterial({ color: 0x451a03 }));
  yelLamp.position.set(0, 7.9, -0.95);
  const grnLamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 12), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
  grnLamp.position.set(0.75, 7.9, -0.95);
  g.add(redLamp, yelLamp, grnLamp);

  // Dynamic overhead billboard (rotated so oncoming driver reads it correctly)
  const boardMat = new THREE.MeshBasicMaterial({
    map: createSignalBoardCanvas('GREEN • 60s', 'ADAPTIVE SENSOR', '#22c55e'),
    side: THREE.DoubleSide,
  });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.4), boardMat);
  board.position.set(0, 9.6, 0);
  board.rotation.y = Math.PI;
  g.add(board);
  scene.add(g);

  // Road Loop Sensor pad painted ahead of the stop line
  const sensorMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
  const sensorGeo = new THREE.PlaneGeometry(ROAD_HALF_W * 1.75, 22);
  const sf = getRoadFrame(cfg.t - cfg.sensorSpan * 0.45);
  const sensorPad = new THREE.Mesh(sensorGeo, sensorMat);
  sensorPad.rotation.x = -Math.PI / 2;
  sensorPad.rotation.z = -getHeadingAngle(sf.forward);
  sensorPad.position.set(sf.pos.x, 0.08, sf.pos.z);
  scene.add(sensorPad);

  // === Real Perpendicular Cross-Street + Cross-Traffic AI ===
  const crossRoadMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, side: THREE.DoubleSide });
  const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(180, 12.0), crossRoadMat);
  crossRoad.rotation.x = -Math.PI / 2;
  crossRoad.position.set(0, 0.02, 0);
  g.add(crossRoad);

  // Dashed yellow centerline along the cross-street
  for (let cx = -82; cx <= 82; cx += 9) {
    if (Math.abs(cx) < ROAD_HALF_W + 2) continue;
    const dash = new THREE.Mesh(
      new THREE.PlaneGeometry(4.5, 0.35),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
    );
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(cx, 0.05, 0);
    g.add(dash);
  }

  // Spawn 4 cross-traffic AI cars (2 driving +X, 2 driving -X)
  const crossCars = [];
  const crossColors = [0xf43f5e, 0xa855f7, 0x10b981, 0xfbbf24];
  for (let ci = 0; ci < 4; ci++) {
    const dir = ci % 2 === 0 ? 1 : -1;
    const laneZ = dir === 1 ? 3.0 : -3.0;
    const veh = createVehicleMesh(ci % 3 === 0 ? 'suv' : 'sedan', crossColors[ci], false);
    const startX = dir * (-38 - Math.floor(ci / 2) * 18);
    veh.group.position.set(startX, 0.16, laneZ);
    veh.group.rotation.y = dir === 1 ? Math.PI / 2 : -Math.PI / 2;
    g.add(veh.group);
    crossCars.push({ dir, laneZ, x: startX, speed: 14, veh });
  }

  smartSignals3D.push({
    crossCars,
    ...cfg,
    phase: 'GREEN', // 'GREEN' | 'YELLOW' | 'RED'
    timer: 0,
    allocated: cfg.maxGreen,
    emptyHold: 0,
    detectedCount: 0,
    lastBoardSec: -1,
    lastPlayerPass: false,
    redLamp, yelLamp, grnLamp, boardMat, sensorMat,
  });
});

function distBehindOnLoop(tObj, tSig) {
  let d = tSig - tObj;
  if (d < -0.5) d += 1.0;
  if (d > 0.5) d -= 1.0;
  return d; // >0 means approaching the signal
}

function updateSmartSignals3D(dt) {
  let nearestSig = null;
  let nearestDist = 999;

  smartSignals3D.forEach(sig => {
    // Count cars inside sensor zone ahead of signal
    let count = 0;
    const pDist = distBehindOnLoop(player.t, sig.t);
    if (pDist > 0 && pDist <= sig.sensorSpan) count++;
    aiCars.forEach(ai => {
      const ad = distBehindOnLoop(ai.t, sig.t);
      if (ad > 0 && ad <= sig.sensorSpan) count++;
    });
    sig.detectedCount = count;

    // Sensor pad glow feedback
    sig.sensorMat.opacity = count > 0 ? 0.36 : 0.12;
    sig.sensorMat.color.setHex(count > 0 ? 0x38bdf8 : 0x64748b);

    // Advance timer
    sig.timer += dt;
    if (sig.phase === 'GREEN') {
      if (count === 0) sig.emptyHold += dt; else sig.emptyHold = 0;
      if (sig3dAdaptive) {
        const target = Math.max(sig.minGreen, Math.min(sig.maxGreen, Math.round(2 + count * 4.5)));
        sig.allocated = Math.max(sig.minGreen, Math.min(sig.maxGreen, Math.max(sig.allocated, count > 0 ? target : sig.minGreen)));
        if (sig.timer >= sig.minGreen && sig.emptyHold >= 2.0) {
          sig.phase = 'YELLOW'; sig.timer = 0;
        } else if (sig.timer >= sig.allocated) {
          sig.phase = 'YELLOW'; sig.timer = 0;
        }
      } else {
        sig.allocated = sig.maxGreen;
        if (sig.timer >= sig.maxGreen) {
          sig.phase = 'YELLOW'; sig.timer = 0;
        }
      }
    } else if (sig.phase === 'YELLOW') {
      if (sig.timer >= sig.yellow) {
        sig.phase = 'RED'; sig.timer = 0;
      }
    } else if (sig.phase === 'RED') {
      if (sig.timer >= sig.redDur) {
        sig.phase = 'GREEN'; sig.timer = 0; sig.emptyHold = 0;
        sig.allocated = sig3dAdaptive
          ? Math.max(sig.minGreen, Math.min(sig.maxGreen, Math.round(2 + count * 4.5)))
          : sig.maxGreen;
      }
    }

    // Update perpendicular cross-traffic cars (wait on loop GREEN/YELLOW, cross on loop RED!)
    if (sig.crossCars) {
      const canCross = (sig.phase === 'RED');
      sig.crossCars.forEach(cc => {
        const stopLineX = -cc.dir * (ROAD_HALF_W + 4.8);
        const beforeStop = cc.dir === 1 ? (cc.x < stopLineX) : (cc.x > stopLineX);
        const nearStop = Math.abs(cc.x - stopLineX) < 3.5;
        let spd = 16;
        if (!canCross && beforeStop && nearStop) {
          spd = 0;
        }
        cc.x += cc.dir * spd * dt;
        if (cc.dir === 1 && cc.x > 84) cc.x = -84;
        if (cc.dir === -1 && cc.x < -84) cc.x = 84;
        cc.veh.group.position.x = cc.x;
        cc.veh.wheels.forEach(w => { w.rotation.x += spd * dt * 0.25; });
      });
    }

    // Update 3D lamp colors
    sig.redLamp.material.color.setHex(sig.phase === 'RED' ? 0xef4444 : 0x450a0a);
    sig.yelLamp.material.color.setHex(sig.phase === 'YELLOW' ? 0xfacc15 : 0x451a03);
    sig.grnLamp.material.color.setHex(sig.phase === 'GREEN' ? 0x22c55e : 0x052e16);

    // Refresh billboard texture once per second
    const dur = sig.phase === 'GREEN' ? sig.allocated : (sig.phase === 'YELLOW' ? sig.yellow : sig.redDur);
    const rem = Math.max(0, Math.ceil(dur - sig.timer));
    if (rem !== sig.lastBoardSec) {
      sig.lastBoardSec = rem;
      const col = sig.phase === 'GREEN' ? '#22c55e' : (sig.phase === 'YELLOW' ? '#facc15' : '#ef4444');
      const modeTxt = sig3dAdaptive ? `SENSOR: ${count} CAR${count === 1 ? '' : 'S'}` : 'FIXED 60s TIMER';
      sig.boardMat.map = createSignalBoardCanvas(`${sig.phase} • ${rem}s`, modeTxt, col);
      sig.boardMat.needsUpdate = true;
    }

    // Detect player crossing on RED
    const crossedNow = pDist <= 0 && pDist > -0.008;
    if (crossedNow && !sig.lastPlayerPass && sig.phase === 'RED' && !document.getElementById('emergencyToggle').checked) {
      showToast(`RED LIGHT VIOLATION at ${sig.name} (+PKR 1,500)`, true);
    }
    sig.lastPlayerPass = crossedNow;

    if (pDist > -0.01 && pDist < nearestDist) {
      nearestDist = pDist;
      nearestSig = { sig, rem };
    }
  });

  // Update 3D HUD pill
  const sigPill = document.getElementById('signal3dPill');
  if (sigPill && nearestSig) {
    const s = nearestSig.sig;
    sigPill.textContent = `Signal: ${s.phase} ${nearestSig.rem}s (${s.detectedCount} car${s.detectedCount === 1 ? '' : 's'})`;
    sigPill.style.background = s.phase === 'GREEN' ? '#065f46' : (s.phase === 'YELLOW' ? '#92400e' : '#991b1b');
  }
}

document.getElementById('btn3DSigMode')?.addEventListener('click', e => {
  sig3dAdaptive = !sig3dAdaptive;
  e.target.textContent = sig3dAdaptive ? '3D Signal: Adaptive' : '3D Signal: Fixed 60s';
  e.target.classList.toggle('shield', sig3dAdaptive);
  showToast(sig3dAdaptive ? '3D Signals switched to Adaptive Sensor Mode' : '3D Signals switched to Fixed 60s Timer');
});

// === Main Simulation Loop ===
let lastTime = performance.now();
let beaconTimer = 0;
let cameraInitialized = false;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
  lastTime = now;

  beaconTimer += dt * 5;
  const blink = Math.sin(beaconTimer) > 0;
  beacons.forEach(b => { b.visible = blink; });
  irLeds.forEach(l => { l.visible = Math.sin(beaconTimer * 1.7) > 0.2; });

  const isEmergency = document.getElementById('emergencyToggle').checked;
  if (playerVeh.siren) {
    playerVeh.siren.visible = isEmergency;
    playerVeh.siren.material.color.setHex(blink ? 0xef4444 : 0x38bdf8);
  }

  const activeZone = ZONES[player.activeZone];
  const activeLimit = getZoneLimit(player.activeZone);
  const localProgress = (player.t * ZONES.length) - player.activeZone;

  let braking = false;
  if (!player.finished) {
    if (autoDrive) {
      const target = localProgress > 0.72 ? activeLimit - 4 : activeLimit + 28;
      if (player.speedKmh < target) player.speedKmh += 24 * dt;
      else { player.speedKmh -= 34 * dt; braking = true; }
    } else {
      if (keys['KeyW'] || keys['ArrowUp']) player.speedKmh += (keys['Space'] ? 48 : 26) * dt;
      else if (keys['KeyS'] || keys['ArrowDown']) { player.speedKmh -= 42 * dt; braking = true; }
      else player.speedKmh = Math.max(0, player.speedKmh - 9 * dt);
    }

    if (isaEnabled && !isEmergency) {
      player.speedKmh = Math.min(player.speedKmh, activeLimit);
    }
    player.speedKmh = Math.max(0, Math.min(180, player.speedKmh));
    player.peakSpeed = Math.max(player.peakSpeed, player.speedKmh);

    const nearHump = activeZone.hump && localProgress > 0.14 && localProgress < 0.22;
    document.getElementById('humpWarnPill').classList.toggle('hidden', !nearHump);
    if (nearHump && player.speedKmh > activeLimit + 6 && !isaEnabled) {
      player.speedKmh -= 22 * dt;
    }

    const timeScale = 24.0;
    const kmMoved = (player.speedKmh / 3600) * dt * timeScale;
    player.t = Math.max(0, player.t + kmMoved / TOTAL_LOOP_KM);
    player.simTimeMin += (dt * timeScale) / 60;

    player.zoneSpeedSum += Math.max(0, player.speedKmh);
    player.zoneSamples++;

    if (player.telemetry.length === 0 || Math.floor(player.simTimeMin * 25) > player.telemetry.length) {
      player.telemetry.push({ spd: Math.max(0, player.speedKmh), lim: activeLimit });
      if (player.telemetry.length > 90) player.telemetry.shift();
      drawTelemetry();
    }

    const newZone = Math.floor(player.t * ZONES.length);
    if (newZone > player.activeZone || player.t >= 1.0) {
      const zIdx = player.activeZone;
      const zLim = getZoneLimit(zIdx);
      const tMin = Math.max(0.05, player.simTimeMin - player.zoneStartTimeMin);
      const avg = ZONES[zIdx].distKm / (tMin / 60);
      const over = avg > zLim && !isEmergency;
      player.zoneStats.push({ id: zIdx, dist_km: ZONES[zIdx].distKm, t_min: tMin, exit_speed: player.speedKmh });

      const cpEl = document.getElementById(`cp${zIdx}Status`);
      if (cpEl) {
        cpEl.textContent = `${avg.toFixed(1)} km/h ${over ? '⚠' : '✓'}`;
        cpEl.style.color = over ? '#f87171' : '#34d399';
      }
      triggerCameraFlash();
      showToast(`CAM ${ZONES[(zIdx + 1) % 6].cam}: ${ZONES[zIdx].type} Avg ${avg.toFixed(1)} km/h (lim ${zLim})`, over);

      player.zoneStartTimeMin = player.simTimeMin;
      player.zoneSpeedSum = 0;
      player.zoneSamples = 0;

      if (player.t >= 1.0) {
        player.t = 1.0;
        player.finished = true;
        autoDrive = false;
        document.getElementById('btnAutoDrive').textContent = 'Demo "Yo-Yo" AI';
        submitToBackend();
      } else {
        player.activeZone = newZone;
      }
    }
  }

  const targetLane = LANE_OFFSETS[player.laneIdx];
  player.laneOffset += (targetLane - player.laneOffset) * Math.min(1, dt * 8);

  const pf = getRoadFrame(player.t);
  const pPos = pf.pos.clone().addScaledVector(pf.right, player.laneOffset);
  playerVeh.group.position.set(pPos.x, 0.16, pPos.z);
  playerVeh.group.rotation.y = getHeadingAngle(pf.forward);
  playerVeh.group.rotation.z = (targetLane - player.laneOffset) * 0.04;
  playerVeh.wheels.forEach(w => { w.rotation.x += player.speedKmh * dt * 0.16; });
  playerVeh.tailLights.forEach(tl => { tl.material.color.setHex(braking ? 0xff3b30 : 0x7f1d1d); });

  const isOverNow = player.speedKmh > activeLimit && !isEmergency;
  if (isOverNow && !player.finished) playSpeedBeep();
  document.getElementById('hudSpeed').textContent = Math.max(0, Math.round(player.speedKmh));
  document.getElementById('hudSpeed').classList.toggle('over', isOverNow);
  document.getElementById('hudLimit').textContent = activeLimit;
  document.getElementById('hudLimit').classList.toggle('over', isOverNow);
  document.getElementById('hudZoneLim').textContent = `${activeLimit} km/h`;
  document.getElementById('hudDist').textContent = `${(player.t * TOTAL_LOOP_KM).toFixed(2)} / ${TOTAL_LOOP_KM.toFixed(2)} km`;
  document.getElementById('hudTime').textContent = `${player.simTimeMin.toFixed(1)} min`;
  document.getElementById('hudAvg').textContent = player.zoneSamples ? `${(player.zoneSpeedSum / player.zoneSamples).toFixed(1)} km/h` : '-- km/h';
  document.getElementById('activeZonePill').textContent = `Zone ${player.activeZone + 1}: ${activeZone.type} (${activeLimit} km/h)`;

  aiCars.forEach(ai => {
    const zIdx = Math.floor(ai.t * ZONES.length) % ZONES.length;
    const zLim = getZoneLimit(zIdx);
    let spd = isaEnabled ? Math.min(ai.baseSpeed, zLim) : ai.baseSpeed;
    for (const sig of smartSignals3D) {
      const dSig = distBehindOnLoop(ai.t, sig.t);
      if (sig.phase === 'RED' && dSig > 0.002 && dSig < 0.015) {
        spd = 0;
        break;
      }
    }
    ai.t = (((ai.t + ((spd / 3600) * dt * 20.0) / TOTAL_LOOP_KM) % 1) + 1) % 1;
    const newZ = Math.floor(ai.t * ZONES.length) % ZONES.length;
    if (newZ !== ai.lastZone) {
      if (spd > getZoneLimit(ai.lastZone)) {
        aiViolationsCaught++;
        document.getElementById('aiViolationBadge').textContent = `AI Caught: ${aiViolationsCaught}`;
      }
      ai.lastZone = newZ;
    }
    const af = getRoadFrame(ai.t);
    const ap = af.pos.clone().addScaledVector(af.right, ai.lane);
    ai.veh.group.position.set(ap.x, 0.16, ap.z);
    ai.veh.group.rotation.y = getHeadingAngle(af.forward);
    ai.veh.wheels.forEach(w => { w.rotation.x += spd * dt * 0.16; });
  });

  if (rainPoints.visible) rainPoints.position.set(pPos.x, 0, pPos.z);

  if (cameraMode === 0) {
    const camPos = pPos.clone().addScaledVector(pf.forward, -15).add(new THREE.Vector3(0, 7.6, 0));
    if (!cameraInitialized) {
      camera.position.copy(camPos);
      cameraInitialized = true;
    } else {
      camera.position.lerp(camPos, 0.18);
    }
    camera.lookAt(pPos.x + pf.forward.x * 8, 2.0, pPos.z + pf.forward.z * 8);
  } else if (cameraMode === 1) {
    const camPos = pPos.clone().addScaledVector(pf.forward, -10).add(new THREE.Vector3(0, 3.2, 0));
    camera.position.lerp(camPos, 0.16);
    camera.lookAt(pPos.x + pf.forward.x * 16, 1.5, pPos.z + pf.forward.z * 16);
  } else if (cameraMode === 2) {
    camera.position.lerp(new THREE.Vector3(0, 290, 20), 0.06);
    camera.lookAt(0, 0, 0);
  } else {
    const camPos = pPos.clone().addScaledVector(pf.forward, 1.2).add(new THREE.Vector3(0, 1.9, 0));
    camera.position.copy(camPos);
    camera.lookAt(pPos.x + pf.forward.x * 22, 1.6, pPos.z + pf.forward.z * 22);
  }

  updateSmartSignals3D(dt);
  drawMinimap();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  const w = container.clientWidth || 860;
  const h = container.clientHeight || 520;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

// ==============================================================================
// === P&DC Scaling Lab — FIXED Graphs (Exact Backend Keys + Fallback Note)  ===
// ==============================================================================
document.getElementById('btnRunBench').onclick = () =>
  executeBenchmark(parseInt(document.getElementById('benchVehicles').value, 10));
document.getElementById('btnRunSweep').onclick = async () => {
  for (const n of [50000, 100000, 250000, 500000]) await executeBenchmark(n);
};

function drawChartPlaceholder(canvasId, message) {
  const c = document.getElementById(canvasId);
  if (!c) return;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, c.width, c.height);
  // Subtle grid
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.lineWidth = 1;
  for (let y = 30; y < c.height - 25; y += 35) {
    ctx.beginPath(); ctx.moveTo(42, y); ctx.lineTo(c.width - 16, y); ctx.stroke();
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(message, c.width / 2, c.height / 2);
}

function drawEmptyBenchCharts() {
  drawChartPlaceholder('benchChart', 'Click "Run Scaling Benchmark" to plot execution times');
  drawChartPlaceholder('speedupChart', 'Speedup chart updates after benchmark runs');
  drawChartPlaceholder('efficiencyChart', 'Parallel efficiency updates after benchmark runs');
}
drawEmptyBenchCharts();

function renderBenchmarkCharts(data) {
  const rows = [
    {
      label: 'Pure Python',
      ms: Number(data.pure_loop.elapsed_ms) || 0,
      v: Number(data.pure_loop.violations) || 0,
      tg: Number(data.pure_loop.tailgating_flags) || 0,
      cl: 0,
    },
    {
      label: 'NumPy CPU',
      ms: Number(data.numpy_cpu.elapsed_ms) || 0,
      v: Number(data.numpy_cpu.violations) || 0,
      tg: Number(data.numpy_cpu.tailgating_flags) || 0,
      cl: Number(data.numpy_cpu.clone_flags) || 0,
    },
  ];

  const mpiList = Array.isArray(data.mpi_scaling) ? data.mpi_scaling : [];
  mpiList.forEach(m => {
    const msVal = Number(m.total_parallel_ms ?? m.total_ms ?? m.compute_ms ?? 0);
    rows.push({
      label: `MPI (${m.ranks}R)`,
      ms: msVal,
      v: Number(m.violations) || 0,
      tg: Number(m.tailgating_flags) || 0,
      cl: Number(m.clone_flags) || 0,
    });
  });

  if (data.cuda && data.cuda.available) {
    rows.push({
      label: 'CUDA Shared',
      ms: Number(data.cuda.shared_kernel_ms ?? data.cuda.shared_ms ?? 0),
      v: Number(data.cuda.violations) || 0,
      tg: 0,
      cl: Number(data.cuda.clone_flags ?? data.cuda.clones ?? 0),
    });
  }

  document.querySelector('#benchTable tbody').innerHTML = rows.map(r => `
    <tr>
      <td><b>${r.label}</b></td>
      <td>${r.ms.toFixed(3)}</td>
      <td>${r.v.toLocaleString()}</td>
      <td>${r.tg.toLocaleString()}</td>
      <td>${r.cl.toLocaleString()}</td>
    </tr>
  `).join('');

  // 1. Execution Time Bar Chart (always plotted)
  drawSimpleBar('benchChart', rows.map(r => r.label), rows.map(r => r.ms), '#38bdf8', ' ms');

  // 2. Speedup & Efficiency Charts
  if (mpiList.length > 0) {
    const t1 = Number(mpiList[0].total_parallel_ms ?? mpiList[0].total_ms ?? 1);
    const labels = mpiList.map(m => `${m.ranks} Rank${m.ranks > 1 ? 's' : ''}`);
    const sp = mpiList.map(m => {
      const tp = Math.max(0.001, Number(m.total_parallel_ms ?? m.total_ms ?? t1));
      return Number((t1 / tp).toFixed(2));
    });
    const eff = mpiList.map((m, i) => Number(((sp[i] / m.ranks) * 100).toFixed(1)));
    drawSimpleBar('speedupChart', labels, sp, '#2dd4bf', 'x');
    drawSimpleBar('efficiencyChart', labels, eff, '#f59e0b', '%');

    const lastMpi = mpiList[mpiList.length - 1];
    document.getElementById('rankBreakdown').innerHTML = (lastMpi.rank_breakdown || []).map(rb => {
      const maxCompute = Math.max(...(lastMpi.rank_breakdown || []).map(x => Number(x.compute_ms) || 1), 1);
      const pct = Math.min(100, Math.round(((Number(rb.compute_ms) || 0) / maxCompute) * 100));
      return `
        <div class="rank-item">
          <div class="rank-top">
            <span><b>Rank ${rb.rank}</b> (${Number(rb.vehicles).toLocaleString()} cars)</span>
            <span>Compute: <b>${rb.compute_ms} ms</b> • Halo: ${rb.halo_ms} ms</span>
          </div>
          <div class="rank-bar-bg"><div class="rank-bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }).join('');
  } else {
    // Fallback: plot Vectorization Speedup (Pure Python vs NumPy CPU) so charts are NEVER blank
    const tLoop = Math.max(0.001, Number(data.pure_loop.elapsed_ms) || 1);
    const tNumpy = Math.max(0.001, Number(data.numpy_cpu.elapsed_ms) || 1);
    const vecSpeedup = Number((tLoop / tNumpy).toFixed(2));
    drawSimpleBar('speedupChart', ['Pure Python', 'NumPy CPU'], [1.0, vecSpeedup], '#2dd4bf', 'x');
    drawChartPlaceholder('efficiencyChart', 'Install MS-MPI + mpi4py for multi-rank MPI efficiency');
    document.getElementById('rankBreakdown').innerHTML =
      '<div class="muted">MS-MPI not detected locally. Showing Pure Python vs. NumPy vectorization speedup above.</div>';
  }
}

async function executeBenchmark(vehicles) {
  const st = document.getElementById('benchStatus');
  st.textContent = `Running benchmark for ${vehicles.toLocaleString()} vehicles...`;
  try {
    const resp = await fetch('/api/benchmark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicles, weather: currentWeather }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    lastBenchData = data;
    renderBenchmarkCharts(data);

    const rowsForCsv = [
      { label: 'Pure Python Loop', ms: data.pure_loop.elapsed_ms, v: data.pure_loop.violations },
      { label: 'NumPy Vectorized', ms: data.numpy_cpu.elapsed_ms, v: data.numpy_cpu.violations },
      ...(data.mpi_scaling || []).map(m => ({
        label: `MS-MPI (${m.ranks} ranks)`,
        ms: m.total_parallel_ms ?? m.total_ms ?? 0,
        v: m.violations,
      })),
    ];
    benchmarkHistory.push({ vehicles, rows: rowsForCsv });
    const cudaNote = data.cuda && data.cuda.available ? 'CUDA GPU included.' : 'No local CUDA GPU (Colab T4 supported).';
    st.textContent = `Done (${vehicles.toLocaleString()} cars). ${cudaNote}`;
  } catch (err) {
    st.textContent = `Benchmark failed: ${err.message}`;
    showToast('Benchmark request failed', true);
  }
}

function drawSimpleBar(canvasId, labels, vals, color, unit) {
  const c = document.getElementById(canvasId);
  if (!c) return;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, c.width, c.height);
  if (!vals.length) return;

  const padL = 44, padR = 16, padT = 28, padB = 34;
  const chartW = c.width - padL - padR;
  const chartH = c.height - padT - padB;
  const maxV = Math.max(...vals.map(v => Number(v) || 0), 0.01);

  // Horizontal gridlines + Y-axis labels
  ctx.font = '10px Segoe UI, sans-serif';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = padT + chartH - frac * chartH;
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(c.width - padR, y); ctx.stroke();
    ctx.fillStyle = '#64748b';
    const tick = maxV * frac;
    ctx.fillText(tick >= 10 ? tick.toFixed(0) : tick.toFixed(1), padL - 6, y + 3);
  }

  // Bars
  const slotW = chartW / vals.length;
  const bw = Math.min(68, slotW * 0.62);
  vals.forEach((rawV, i) => {
    const v = Number(rawV) || 0;
    const cx = padL + i * slotW + slotW / 2;
    const h = Math.max(3, (v / maxV) * chartH);
    const y = padT + chartH - h;

    const grad = ctx.createLinearGradient(0, y, 0, padT + chartH);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(15, 23, 42, 0.35)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - bw / 2, y, bw, h);
    ctx.fillStyle = color;
    ctx.fillRect(cx - bw / 2, y, bw, 3);

    // Value label
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    const formatted = v >= 100 ? v.toFixed(0) : v.toFixed(2);
    ctx.fillText(`${formatted}${unit}`, cx, y - 6);

    // X label
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10.5px Segoe UI, sans-serif';
    ctx.fillText(String(labels[i]).slice(0, 14), cx, c.height - 12);
  });
}

document.getElementById('btnExportCsv').onclick = () => {
  if (!benchmarkHistory.length) return showToast('Run a benchmark first');
  let csv = 'vehicles,platform,time_ms,violations\n';
  benchmarkHistory.forEach(b => b.rows.forEach(r => { csv += `${b.vehicles},"${r.label}",${r.ms},${r.v}\n`; }));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'corridor60_pdc_benchmarks.csv';
  a.click();
};

document.getElementById('btnUploadCsv').onclick = async () => {
  const inp = document.getElementById('csvFileInput');
  if (!inp.files.length) return showToast('Select a CSV file first');
  const fd = new FormData();
  fd.append('file', inp.files[0]);
  fd.append('weather', currentWeather);
  const resp = await fetch('/api/upload_csv', { method: 'POST', body: fd });
  const data = await resp.json();
  if (data.error) return showToast(data.error, true);
  document.getElementById('csvResultSummary').textContent =
    `${data.filename}: ${data.total_records} records | ${data.stats.violations} violations | ${data.stats.elapsed_ms} ms`;
  const tbl = document.getElementById('csvTable');
  tbl.style.display = 'table';
  tbl.querySelector('tbody').innerHTML = data.rows.map(r => `
    <tr><td><b>${r.plate}</b></td><td>${r.zone}</td><td>${r.avg_speed}</td><td>${r.limit}</td><td>${r.status}</td></tr>
  `).join('');
};
