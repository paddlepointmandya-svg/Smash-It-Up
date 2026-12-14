/**
 * The home page's 3D arena: two pickleball courts in the venue's colours, nets, overhead floodlights with visible
 * beams, and the paddle (real logo) and ball. Scroll drives one camera move: close-up on the paddle → the camera backs
 * away down the court as the floodlights strike one after another → both courts → the ball is served over the net →
 * the camera ends at the net, where the real "Through the net" footage takes over. Built in code; loaded only on
 * devices with a real GPU.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DoubleSide,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  QuadraticBezierCurve3,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SpotLight,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { LIME, buildBall, buildPaddle, loadImage } from "./parts";

export type Tier = "high" | "low";

export interface Arena {
  setProgress(p: number): void;
  setPointer(x: number, y: number): void;
  setActive(active: boolean): void;
  resize(): void;
  capture(): string;
  dispose(): void;
}

interface Options {
  tier: Tier;
  logoUrl: string;
  /** Called after the first real frame, and again after the GPU context comes back. */
  onReady: () => void;
  /** Called when the GPU context is lost: show the still until it is back. */
  onLost?: () => void;
}

// Real dimensions in metres.
const COURT_W = 6.1;
const COURT_L = 13.41;
const KITCHEN = 2.13;
const LINE = 0.05;
const COURTS_X = [-4.9, 4.9];
const A = -4.9; // the court the story plays out on
const LAMP_Y = 7.2; // floodlight height
const P = new Vector3(A + 0.9, 1.35, 5.1); // where paddle and ball float in the opening shot
const SCALE = 0.12; // paddle/ball built in "face units" → metres

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const span = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
const smooth = (t: number) => t * t * (3 - 2 * t);
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Seeded random, so the surface textures are the same on every load. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

function netTexture(): HTMLCanvasElement {
  // One 0.5 m wide tile of net: dark mesh, white tape along the top.
  const { c, g } = canvas(256, 448);
  g.strokeStyle = "rgba(8, 18, 28, 0.95)";
  g.lineWidth = 3;
  for (let x = 0; x <= 256; x += 16) {
    g.beginPath();
    g.moveTo(x, 28);
    g.lineTo(x, 448);
    g.stroke();
  }
  for (let y = 28; y <= 448; y += 16) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(256, y);
    g.stroke();
  }
  g.fillStyle = "#f6f7f9";
  g.fillRect(0, 0, 256, 28);
  return c;
}

function nettingTexture(): HTMLCanvasElement {
  const { c, g } = canvas(128);
  g.strokeStyle = "rgba(40, 150, 80, 0.55)";
  g.lineWidth = 2;
  for (let i = 0; i <= 128; i += 16) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 128);
    g.moveTo(0, i);
    g.lineTo(128, i);
    g.stroke();
  }
  return c;
}

/** Fine speckle and soft scuffs, multiplied into the acrylic court colour and its roughness so it reads as a surface. */
function grainTexture(): HTMLCanvasElement {
  const { c, g } = canvas(256);
  const r = seeded(7);
  g.fillStyle = "#f3f3f3";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const t = 196 + Math.floor(r() * 59);
    g.fillStyle = `rgba(${t},${t},${t},0.55)`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 1.2, 1 + r() * 1.2);
  }
  for (let i = 0; i < 14; i++) {
    const x = 36 + r() * 184;
    const y = 36 + r() * 184;
    const rad = 12 + r() * 22;
    const tone = r() < 0.5 ? "255,255,255" : "185,185,185";
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, `rgba(${tone},0.12)`);
    grad.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return c;
}

/** Short upright strokes: artificial turf. */
function turfTexture(): HTMLCanvasElement {
  const { c, g } = canvas(256);
  const r = seeded(11);
  g.fillStyle = "#d6d6d6";
  g.fillRect(0, 0, 256, 256);
  g.lineWidth = 1;
  for (let i = 0; i < 7000; i++) {
    const t = 140 + Math.floor(r() * 115);
    const x = r() * 256;
    const y = r() * 256;
    g.strokeStyle = `rgba(${t},${t},${t},0.75)`;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 2, y - 2 - r() * 3);
    g.stroke();
  }
  return c;
}

/** Soft round glow for the lamp faces and the dust in the beams. */
function glowTexture(): HTMLCanvasElement {
  const { c, g } = canvas(128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.12, "rgba(255,255,255,0.6)");
  grad.addColorStop(0.36, "rgba(255,255,255,0.14)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

interface Key {
  p: number;
  pos: Vector3;
  look: Vector3;
  fov: number;
  /** Turn about the view axis, in radians. */
  roll?: number;
}

/**
 * Camera keyframes. Wide screens: the paddle sits right of the headline, then a low shot down the court as the lamps
 * strike, then a three-quarter view of both courts. Tall screens: the paddle above the headline, then the same low
 * shot, then straight down from above with the frame turned so the two courts stack.
 */
function cameraKeys(aspect: number): Key[] {
  if (aspect >= 1) {
    // Keeps the paddle about 62% across the frame (clear of the headline) at any width.
    const lx = -0.06 - 0.0836 * aspect;
    return [
      { p: 0, pos: P.clone().add(v(lx + 0.02, 0.03, 1.3)), look: P.clone().add(v(lx, 0.02, 0)), fov: 30 },
      { p: 0.15, pos: P.clone().add(v(-0.08, 0.32, 2.05)), look: P.clone().add(v(-0.06, 0, 0)), fov: 32 },
      { p: 0.3, pos: v(A + 2.2, 1.9, 11.5), look: v(A + 0.3, 3.2, -4), fov: 52 },
      { p: 0.45, pos: v(7.8, 5.2, 16.5), look: v(-1.2, 1.5, -0.5), fov: 44 },
      { p: 0.64, pos: v(A + 2.6, 2.3, 9.6), look: v(A - 0.4, 1, -2.5), fov: 40 },
      { p: 0.82, pos: v(A + 2, 1.7, 4.2), look: v(A - 0.9, 0.6, -5.2), fov: 42 },
      { p: 1, pos: v(A + 1.2, 0.85, 1.9), look: v(A - 0.3, 0.62, -3), fov: 38 },
    ];
  }
  return [
    { p: 0, pos: P.clone().add(v(0.02, -0.3, 3.5)), look: P.clone().add(v(0.02, -0.545, 0)), fov: 30 },
    { p: 0.15, pos: P.clone().add(v(-0.08, 0.2, 3.6)), look: P.clone().add(v(-0.06, -0.1, 0)), fov: 34 },
    { p: 0.3, pos: v(A + 1.4, 1.5, 14), look: v(A + 0.2, 3.6, -4), fov: 62 },
    { p: 0.45, pos: v(0.15, 33, 2.6), look: v(0, 0, 0), fov: 54, roll: Math.PI / 2 },
    { p: 0.64, pos: v(A + 1.6, 2.6, 11), look: v(A - 0.3, 1.1, -2), fov: 58 },
    { p: 0.82, pos: v(A + 2, 1.9, 4.4), look: v(A - 0.8, 0.6, -5.5), fov: 56 },
    { p: 1, pos: v(A + 1.2, 0.9, 2.2), look: v(A - 0.3, 0.62, -3), fov: 52 },
  ];
}

interface Lamp {
  spot: SpotLight;
  fixture: Mesh[];
  beam: ShaderMaterial;
  face: MeshBasicMaterial;
  glow: SpriteMaterial;
  /** Scroll progress at which this lamp strikes. */
  start: number;
}

const BEAM_VERTEX =
  "varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }";
// Brightest at the lamp, fading toward the floor and at the silhouette, with a slow drifting haze.
const BEAM_FRAGMENT =
  "uniform vec3 uColor; uniform float uStrength; uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW; void main(){ float facing = abs(dot(vN, vV)); float along = pow(vUv.y, 1.25); float edge = 0.22 + 0.78 * pow(facing, 1.8); float haze = 0.82 + 0.18 * sin(vW.y * 2.3 + vW.x * 1.7 + uTime * 0.6) * sin(vW.z * 1.9 - uTime * 0.4); gl_FragColor = vec4(mix(vec3(1.0), uColor, 0.3), along * edge * haze * uStrength); }";

export async function createArena(canvasEl: HTMLCanvasElement, opts: Options): Promise<Arena> {
  const high = opts.tier === "high";
  const renderer = new WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: "high-performance" });
  // Sharpness adapts: if frames run slow on this GPU, render fewer pixels (never below 0.85×).
  let ratio = Math.min(window.devicePixelRatio || 1, high ? 1.5 : 1.35);
  renderer.setPixelRatio(ratio);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor("#050b14", 1);
  renderer.shadowMap.enabled = high;
  renderer.shadowMap.type = PCFSoftShadowMap;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const gl = renderer.getContext();

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };
  const texture = (source: HTMLCanvasElement, rx: number, ry: number, color = true) => {
    const t = keep(new CanvasTexture(source));
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    if (color) t.colorSpace = SRGBColorSpace;
    return t;
  };

  const scene = new Scene();
  const fogFar = high ? 46 : 40;
  const fog = new Fog("#050b14", 16, fogFar);
  scene.fog = fog;
  const pmrem = keep(new PMREMGenerator(renderer));
  const env = keep(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);

  // ---------- Floor, turf, courts, lines, nets ----------
  const flat = (w: number, l: number, m: MeshStandardMaterial, x: number, y: number, z: number) => {
    const mesh = new Mesh(keep(new PlaneGeometry(w, l)), m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.receiveShadow = high;
    scene.add(mesh);
    return mesh;
  };
  flat(120, 120, keep(new MeshStandardMaterial({ color: "#060f1a", roughness: 0.95 })), 0, -0.004, 0);
  const turf = turfTexture();
  flat(19.8, 18.6, keep(new MeshStandardMaterial({ color: "#23803f", roughness: 0.9, map: texture(turf, 11, 10) })), 0, 0, 0);
  const grain = grainTexture();
  const acrylic = (color: string, rx: number, ry: number) =>
    keep(
      new MeshStandardMaterial({
        color,
        roughness: 0.52,
        map: texture(grain, rx, ry),
        roughnessMap: texture(grain, rx, ry, false),
      }),
    );
  const surface = acrylic("#1d57b6", 4, 8.8);
  const kitchen = acrylic("#3291e0", 4, 2.8);
  const lineMat = keep(new MeshStandardMaterial({ color: "#ffffff", roughness: 0.45, emissive: new Color("#ffffff"), emissiveIntensity: 0.16 }));
  const netMap = texture(netTexture(), 6.7 / 0.5, 1);
  netMap.wrapT = RepeatWrapping;
  const netMat = keep(new MeshStandardMaterial({ map: netMap, transparent: true, alphaTest: 0.3, side: DoubleSide, roughness: 0.85 }));
  const postMat = keep(new MeshStandardMaterial({ color: "#1b2733", roughness: 0.35, metalness: 0.7 }));
  const postGeo = keep(new CylinderGeometry(0.035, 0.035, 0.95, 16));
  const netGeo = keep(new PlaneGeometry(6.7, 0.86));

  for (const cx of COURTS_X) {
    flat(COURT_W, COURT_L, surface, cx, 0.002, 0);
    flat(COURT_W, KITCHEN * 2, kitchen, cx, 0.003, 0);
    const half = COURT_L / 2;
    const lines: [number, number, number, number][] = [
      [cx - COURT_W / 2 + LINE / 2, 0, LINE, COURT_L],
      [cx + COURT_W / 2 - LINE / 2, 0, LINE, COURT_L],
      [cx, half - LINE / 2, COURT_W, LINE],
      [cx, -half + LINE / 2, COURT_W, LINE],
      [cx, KITCHEN, COURT_W, LINE],
      [cx, -KITCHEN, COURT_W, LINE],
      [cx, (KITCHEN + half) / 2, LINE, half - KITCHEN],
      [cx, -(KITCHEN + half) / 2, LINE, half - KITCHEN],
    ];
    for (const [x, z, w, l] of lines) flat(w, l, lineMat, x, 0.005, z);

    const net = new Mesh(netGeo, netMat);
    net.position.set(cx, 0.48, 0);
    net.castShadow = high;
    scene.add(net);
    for (const side of [-1, 1]) {
      const post = new Mesh(postGeo, postMat);
      post.position.set(cx + side * 3.35, 0.475, 0);
      post.castShadow = high;
      scene.add(post);
    }
  }
  // Green safety netting between the two courts and behind them, as in the venue.
  const netting = nettingTexture();
  const nettingMat = (rx: number, ry: number) =>
    keep(
      new MeshStandardMaterial({ map: texture(netting, rx, ry, false), transparent: true, opacity: 0.55, depthWrite: false, side: DoubleSide, roughness: 1 }),
    );
  const middle = new Mesh(keep(new PlaneGeometry(18, 3.2)), nettingMat(36, 6));
  middle.rotation.y = Math.PI / 2;
  middle.position.set(0, 1.6, 0);
  const back = new Mesh(keep(new PlaneGeometry(19.8, 4.4)), nettingMat(40, 8.8));
  back.position.set(0, 2.2, -9.3);
  scene.add(middle, back);

  // ---------- Floodlights: fixture, glow, light and visible beam per lamp ----------
  const hemi = new HemisphereLight("#2d8cff", "#050b14", 0.3);
  scene.add(hemi);
  const lamps: Lamp[] = [];
  const angle = high ? 0.42 : 0.72; // light spread; phones have one lamp per court, so it covers the whole court
  const beamAngle = high ? 0.42 : 0.5; // how wide the visible beam is drawn
  const spotMax = high ? 86 : 190;
  const beamMax = high ? 0.16 : 0.13;
  const glowMap = texture(glowTexture(), 1, 1);
  const beamGeo = keep(new CylinderGeometry(0.34, (LAMP_Y - 0.1) * Math.tan(beamAngle) * 0.92, LAMP_Y - 0.1, 48, 1, true));
  const housingGeo = keep(new BoxGeometry(1.15, 0.14, 0.6));
  const housingMat = keep(new MeshStandardMaterial({ color: "#121a24", roughness: 0.5, metalness: 0.6 }));
  const faceGeo = keep(new PlaneGeometry(1, 0.46));
  // Far row first, court A before court B: they strike one after another as the camera backs away.
  const rows = high ? [-3.4, 3.4] : [0];
  const order = rows.flatMap((z) => COURTS_X.map((x) => ({ x, z })));
  order.forEach(({ x, z }, i) => {
    const spot = new SpotLight("#f2f6ff", 0, 0, angle, 0.75, 1.2);
    spot.position.set(x, LAMP_Y - 0.1, z);
    spot.target.position.set(x, 0, z);
    if (high && x === A) {
      spot.castShadow = true;
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.bias = -0.0004;
      spot.shadow.camera.near = 3;
      spot.shadow.camera.far = 12;
    }
    const beam = keep(
      new ShaderMaterial({
        uniforms: { uColor: { value: new Color(x === A ? "#2d8cff" : LIME) }, uStrength: { value: 0 }, uTime: { value: 0 } },
        vertexShader: BEAM_VERTEX,
        fragmentShader: BEAM_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      }),
    );
    const cone = new Mesh(beamGeo, beam);
    cone.position.set(x, (LAMP_Y - 0.1) / 2, z);
    const housing = new Mesh(housingGeo, housingMat);
    housing.position.set(x, LAMP_Y + 0.07, z);
    const faceMat = keep(new MeshBasicMaterial({ color: "#ffffff" }));
    const face = new Mesh(faceGeo, faceMat);
    face.rotation.x = Math.PI / 2;
    face.position.set(x, LAMP_Y - 0.005, z);
    const glowMat = keep(new SpriteMaterial({ map: glowMap, color: "#dce8ff", transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }));
    const glow = new Sprite(glowMat);
    glow.scale.setScalar(3.4);
    glow.position.set(x, LAMP_Y - 0.25, z);
    scene.add(spot, spot.target, cone, housing, face, glow);
    lamps.push({ spot, fixture: [housing, face], beam, face: faceMat, glow: glowMat, start: 0.16 + i * (high ? 0.035 : 0.06) });
  });

  // Lights that sculpt the paddle in the opening shot only (short range, so the courts stay dark).
  const key = new SpotLight("#ffffff", 9, 6, 0.5, 0.8, 1.5);
  key.position.copy(P).add(v(1.0, 1.4, 1.8));
  key.target.position.copy(P);
  const rim = new PointLight("#2d8cff", 7, 3, 1.6);
  rim.position.copy(P).add(v(-0.6, 0.45, -0.7));
  const kick = new PointLight(LIME, 2.2, 2.2, 1.6);
  kick.position.copy(P).add(v(0.55, -0.45, 0.45));
  scene.add(key, key.target, rim, kick);

  // ---------- Paddle and ball ----------
  const logo = await loadImage(opts.logoUrl);
  const paddle = buildPaddle(logo, maxAniso, env);
  disposables.push({ dispose: paddle.dispose });
  paddle.group.scale.setScalar(SCALE);
  paddle.group.position.copy(P);
  scene.add(paddle.group);
  const ball = buildBall(env, high ? 96 : 64);
  disposables.push({ dispose: ball.dispose });
  ball.mesh.scale.setScalar(SCALE);
  scene.add(ball.mesh);

  const B0 = P.clone().add(v(0.2, 0.17, 0.06));
  const L1 = v(A - 1.2, 0.06, -4.6);
  const flight = new QuadraticBezierCurve3(B0, v((B0.x + L1.x) / 2, 2.8, 0.8), L1);
  const L2 = v(A - 1.75, 0.06, -8.3);
  const bounce = new QuadraticBezierCurve3(L1, v(A - 1.5, 1.05, -6.5), L2);

  // ---------- Dust in the light ----------
  let dust: Points | null = null;
  if (high) {
    const n = 420;
    const pos = new Float32Array(n * 3);
    const r = seeded(3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = A + (r() - 0.5) * 8;
      pos[i * 3 + 1] = 0.3 + r() * 6.5;
      pos[i * 3 + 2] = (r() - 0.5) * 15;
    }
    const geo = keep(new BufferGeometry());
    geo.setAttribute("position", new BufferAttribute(pos, 3));
    dust = new Points(
      geo,
      keep(new PointsMaterial({ size: 0.04, map: glowMap, color: "#bfe0ff", transparent: true, opacity: 0.55, depthWrite: false, blending: AdditiveBlending })),
    );
    scene.add(dust);
  }

  // ---------- Camera ----------
  const camera = new PerspectiveCamera(30, 1, 0.05, 120);
  let keys = cameraKeys(1.6);
  const path = (k: Key[]) =>
    new CatmullRomCurve3(
      k.map((x) => x.pos),
      false,
      "centripetal",
    );
  let curve = path(keys);
  const look = new Vector3();

  let target = 0;
  let current = 0;
  let px = 0;
  let py = 0;
  let tx = 0;
  let ty = 0;
  let t = 0;
  let last = performance.now();
  let raf = 0;
  let active = true;
  let readySent = false;
  let warmup = 30; // frames to skip after (re)starting before timing
  let timed = 0;
  let spent = 0;

  const update = () => {
    const p = current;
    // Camera along the keyframes, eased per segment.
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1]!.p) i++;
    const k0 = keys[i]!;
    const k1 = keys[i + 1]!;
    const local = smooth(span(p, k0.p, k1.p));
    curve.getPoint((i + local) / (keys.length - 1), camera.position);
    look.lerpVectors(k0.look, k1.look, local);
    const hero = 1 - span(p, 0.05, 0.2); // pointer parallax only in the opening shot
    camera.position.x += px * 0.05 * hero;
    camera.position.y += -py * 0.03 * hero;
    camera.lookAt(look);
    const roll = (k0.roll ?? 0) + ((k1.roll ?? 0) - (k0.roll ?? 0)) * local;
    if (roll) camera.rotateZ(roll);
    camera.fov = k0.fov + (k1.fov - k0.fov) * local;
    camera.updateProjectionMatrix();

    // Floodlights strike one after another; a lamp's glow is hidden once the camera rises above the lamps.
    const above = clamp01((camera.position.y - (LAMP_Y - 0.6)) / 1.6);
    let lit = 0;
    for (const lamp of lamps) {
      const on = smooth(span(p, lamp.start, lamp.start + 0.06));
      const flare = Math.sin(Math.PI * on) * 0.6; // the panel flares as it strikes
      lit += on / lamps.length;
      lamp.spot.intensity = spotMax * (0.3 + 0.7 * on);
      lamp.beam.uniforms.uStrength!.value = beamMax * on * (1 - above); // seen from above, a beam is just a halo
      lamp.beam.uniforms.uTime!.value = t;
      lamp.face.color.setScalar(0.1 + 0.9 * on + flare);
      lamp.glow.opacity = (0.06 + 0.94 * on + flare * 0.5) * (1 - above);
      for (const m of lamp.fixture) m.visible = above < 0.5;
    }
    hemi.intensity = 0.18 + 0.22 * lit + 0.35 * above;
    // The overhead shot is far away: pull the haze back so the courts keep their colour.
    fog.near = 16 + 30 * above;
    fog.far = fogFar + 40 * above;
    const closeUp = 1 - span(p, 0.12, 0.3);
    key.intensity = 9 * closeUp;
    rim.intensity = 7 * closeUp + 1;
    kick.intensity = 2.2 * closeUp;

    // Paddle: idle float, the serve swing, then the follow-through takes it back and out of the camera's way.
    const swing = smooth(span(p, 0.5, 0.58));
    const follow = smooth(span(p, 0.58, 0.68));
    paddle.group.position.set(
      P.x - 0.06 - follow * 0.8,
      P.y + 0.04 + Math.sin(t * 0.8) * 0.012 * (1 - swing) - follow * 0.45,
      P.z - swing * 0.18 + follow * 0.9,
    );
    paddle.group.rotation.set(
      0.12 + py * 0.08 * hero,
      0.18 + Math.sin(t * 0.38) * 0.18 * (1 - swing) + px * 0.25 * hero,
      -0.38 + swing * 1.15 + follow * 0.6,
    );

    // Ball: hovers by the paddle, then flies over the net, lands and bounces on.
    const fly = span(p, 0.54, 0.9);
    if (fly <= 0) {
      ball.mesh.position.set(B0.x + Math.cos(t * 0.7) * 0.012, B0.y + Math.sin(t * 1.05) * 0.018, B0.z);
    } else if (fly < 0.7) {
      flight.getPoint(fly / 0.7, ball.mesh.position);
    } else {
      bounce.getPoint((fly - 0.7) / 0.3, ball.mesh.position);
    }
    ball.mesh.rotation.set(t * 0.45 + fly * 14, t * 0.7 + fly * 9, 0);

    if (dust) dust.rotation.y = t * 0.012;
  };

  const render = () => {
    update();
    renderer.render(scene, camera);
    // three.js skips drawing while the context is lost, so only a frame drawn on a live context counts as ready.
    if (!readySent && !gl.isContextLost()) {
      readySent = true;
      opts.onReady();
    }
  };
  const onLost = () => {
    readySent = false;
    opts.onLost?.();
  };
  const onRestored = () => {
    readySent = false; // the next drawn frame announces readiness again
  };
  canvasEl.addEventListener("webglcontextlost", onLost);
  canvasEl.addEventListener("webglcontextrestored", onRestored);

  const loop = (now: number) => {
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    if (warmup > 0) warmup--;
    else {
      timed++;
      spent += raw;
      if (timed === 90) {
        if (spent / timed > 1 / 45 && ratio > 0.85) {
          ratio = Math.max(0.85, ratio - 0.25);
          renderer.setPixelRatio(ratio);
          warmup = 30;
        }
        timed = 0;
        spent = 0;
      }
    }
    t += dt;
    current += (target - current) * Math.min(1, dt * 7);
    px += (tx - px) * Math.min(1, dt * 4);
    py += (ty - py) * Math.min(1, dt * 4);
    render();
    raf = active ? requestAnimationFrame(loop) : 0;
  };

  const resize = () => {
    const w = canvasEl.clientWidth || 1;
    const h = canvasEl.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    keys = cameraKeys(camera.aspect);
    curve = path(keys);
    if (!active) render();
  };
  resize();
  renderer.compile(scene, camera);

  const start = () => {
    if (!raf) {
      last = performance.now();
      warmup = 30;
      timed = 0;
      spent = 0;
      raf = requestAnimationFrame(loop);
    }
  };
  start();

  return {
    setProgress(p) {
      target = clamp01(p);
    },
    setPointer(x, y) {
      tx = x;
      ty = y;
    },
    setActive(next) {
      active = next;
      if (next) start();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    resize,
    capture() {
      current = target;
      render();
      return renderer.domElement.toDataURL("image/jpeg", 0.9);
    },
    dispose() {
      active = false;
      if (raf) cancelAnimationFrame(raf);
      canvasEl.removeEventListener("webglcontextlost", onLost);
      canvasEl.removeEventListener("webglcontextrestored", onRestored);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
