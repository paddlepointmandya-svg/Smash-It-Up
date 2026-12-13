/**
 * Hero 3D scene: a pickleball paddle carrying the Smash It Up logo and a lime pickleball, built in code
 * (no model files to download). Loaded lazily after first paint; the page never waits for it.
 */
import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PMREMGenerator,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  Shape,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export interface HeroScene {
  setPointer(x: number, y: number): void;
  setScroll(p: number): void;
  setActive(active: boolean): void;
  resize(): void;
  capture(): string;
  dispose(): void;
}

interface Options {
  reducedMotion: boolean;
  lowPower: boolean;
  logoUrl: string;
  onReady: () => void;
}

const LIME = "#c7f317";
const FACE_W = 2.0;
const FACE_H = 2.9;

/** Seeded random so the paddle pattern is identical on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function paddleFace(logo: HTMLImageElement | null): HTMLCanvasElement {
  const W = 1024;
  const H = Math.round((W * FACE_H) / FACE_W);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const base = g.createLinearGradient(0, 0, W, H);
  base.addColorStop(0, "#0a2a72");
  base.addColorStop(0.55, "#1450b8");
  base.addColorStop(1, "#0b2f80");
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);

  // Faceted "crystal" pattern, like the venue's own paddles.
  const rand = rng(7);
  const cols = 9;
  const rows = 13;
  const pts: [number, number][][] = [];
  for (let r = 0; r <= rows; r++) {
    pts.push([]);
    for (let q = 0; q <= cols; q++) {
      const jitter = r > 0 && r < rows && q > 0 && q < cols ? 0.42 : 0;
      pts[r]!.push([((q + (rand() - 0.5) * jitter) * W) / cols, ((r + (rand() - 0.5) * jitter) * H) / rows]);
    }
  }
  g.lineWidth = 2;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const a = pts[r]![q]!;
      const b = pts[r]![q + 1]!;
      const d = pts[r + 1]![q]!;
      const e = pts[r + 1]![q + 1]!;
      for (const tri of [
        [a, b, e],
        [a, e, d],
      ]) {
        const light = 26 + rand() * 26;
        g.fillStyle = `hsla(${214 + rand() * 26}, 78%, ${light}%, ${0.35 + rand() * 0.35})`;
        g.strokeStyle = "rgba(140, 190, 255, 0.16)";
        g.beginPath();
        g.moveTo(tri[0]![0], tri[0]![1]);
        g.lineTo(tri[1]![0], tri[1]![1]);
        g.lineTo(tri[2]![0], tri[2]![1]);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
  }
  // Soft vignette and a lime stripe at the throat.
  const vig = g.createRadialGradient(W / 2, H * 0.42, W * 0.2, W / 2, H * 0.5, W * 0.95);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(2,8,24,0.55)");
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);
  g.fillStyle = LIME;
  g.fillRect(W * 0.3, H * 0.9, W * 0.4, H * 0.012);

  if (logo) {
    const lw = W * 0.74;
    const lh = (lw * logo.naturalHeight) / logo.naturalWidth;
    const cx = W / 2;
    const cy = H * 0.42;
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, lw * 0.62);
    glow.addColorStop(0, "rgba(4,12,32,0.55)");
    glow.addColorStop(1, "rgba(4,12,32,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
    g.drawImage(logo, cx - lw / 2, cy - lh / 2, lw, lh);
  }
  return c;
}

function gripTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#121417";
  g.fillRect(0, 0, 64, 256);
  g.strokeStyle = "#2a2e35";
  g.lineWidth = 6;
  for (let y = -64; y < 320; y += 22) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(64, y + 40);
    g.stroke();
  }
  return c;
}

function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape();
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  s.quadraticCurveTo(w, 0, w, r);
  s.lineTo(w, h - r);
  s.quadraticCurveTo(w, h, w - r, h);
  s.lineTo(r, h);
  s.quadraticCurveTo(0, h, 0, h - r);
  s.lineTo(0, r);
  s.quadraticCurveTo(0, 0, r, 0);
  return s;
}

/** Evenly spread directions for the ball's holes (golden-angle spiral). */
function holeDirections(n: number): Vector3[] {
  const dirs: Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const r = Math.sqrt(1 - y * y);
    dirs.push(new Vector3(Math.cos(golden * i) * r, y, Math.sin(golden * i) * r));
  }
  return dirs;
}

function pickleballMaterial(): MeshPhysicalMaterial {
  const holes = holeDirections(40);
  const mat = new MeshPhysicalMaterial({
    color: new Color("#d2f21e"),
    roughness: 0.42,
    clearcoat: 0.55,
    clearcoatRoughness: 0.35,
    side: DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHoles = { value: holes };
    shader.uniforms.uCosR = { value: Math.cos(0.145) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBallDir;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBallDir = normalize(position);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBallDir;\nuniform vec3 uHoles[40];\nuniform float uCosR;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float nearest = -1.0;
        for (int i = 0; i < 40; i++) nearest = max(nearest, dot(normalize(vBallDir), uHoles[i]));
        if (nearest > uCosR) discard;
        diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(uCosR - 0.025, uCosR, nearest);
        if (!gl_FrontFacing) diffuseColor.rgb *= 0.35;`,
      );
  };
  mat.customProgramCacheKey = () => "siu-pickleball";
  return mat;
}

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

export async function createHeroScene(canvas: HTMLCanvasElement, opts: Options): Promise<HeroScene> {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.lowPower ? 1.25 : 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.75;

  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, 10);

  const key = new DirectionalLight("#ffffff", 2.2);
  key.position.set(3, 5, 6);
  const rim = new DirectionalLight("#2d8cff", 4.2);
  rim.position.set(-6, 2.5, -4);
  const kick = new DirectionalLight(LIME, 0.9);
  kick.position.set(5, -4, 3);
  scene.add(key, rim, kick);

  const logo = await loadImage(opts.logoUrl);
  const faceTex = new CanvasTexture(paddleFace(logo));
  faceTex.colorSpace = SRGBColorSpace;
  faceTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  faceTex.repeat.set(1 / FACE_W, 1 / FACE_H);
  const grip = new CanvasTexture(gripTexture());
  grip.colorSpace = SRGBColorSpace;
  grip.wrapS = grip.wrapT = RepeatWrapping;
  grip.repeat.set(3, 2);

  const disposables: { dispose(): void }[] = [envMap, pmrem, faceTex, grip];
  const track = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // Paddle: extruded rounded face (logo on the face, lime edge guard), collar, wrapped grip, butt cap.
  const paddle = new Group();
  const faceGeo = track(
    new ExtrudeGeometry(roundedRect(FACE_W, FACE_H, 0.62), {
      depth: 0.1,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.045,
      bevelSegments: 4,
      curveSegments: 28,
    }),
  );
  faceGeo.center();
  const faceMat = track(new MeshPhysicalMaterial({ map: faceTex, roughness: 0.38, clearcoat: 0.9, clearcoatRoughness: 0.22 }));
  const edgeMat = track(new MeshStandardMaterial({ color: LIME, roughness: 0.4, metalness: 0.05 }));
  paddle.add(new Mesh(faceGeo, [faceMat, edgeMat]));

  const handleLen = 1.3;
  const collar = new Mesh(track(new CylinderGeometry(0.21, 0.19, 0.14, 32)), edgeMat);
  collar.position.y = -FACE_H / 2 - 0.07;
  const handle = new Mesh(
    track(new CylinderGeometry(0.165, 0.18, handleLen, 32)),
    track(new MeshStandardMaterial({ map: grip, roughness: 0.85 })),
  );
  handle.position.y = -FACE_H / 2 - 0.14 - handleLen / 2;
  const cap = new Mesh(track(new CylinderGeometry(0.2, 0.2, 0.08, 32)), edgeMat);
  cap.position.y = handle.position.y - handleLen / 2 - 0.04;
  paddle.add(collar, handle, cap);
  paddle.position.set(-0.55, 0.78, 0);
  paddle.rotation.set(0.12, 0.18, -0.38);

  const ballMat = track(pickleballMaterial());
  const ball = new Mesh(track(new SphereGeometry(0.5, 96, 64)), ballMat);

  const stage = new Group();
  stage.add(paddle, ball);
  scene.add(stage);

  // Compile once up front so the first animated frame doesn't stutter.
  renderer.compile(scene, camera);

  let raf = 0;
  let active = true;
  let readySent = false;
  let last = performance.now();
  let t = 0;
  let intro = opts.reducedMotion ? 1 : 0;
  let px = 0;
  let py = 0;
  let tx = 0;
  let ty = 0;
  let scroll = 0;

  const pose = () => {
    const e = 1 - Math.pow(1 - intro, 3);
    px += (tx - px) * 0.06;
    py += (ty - py) * 0.06;
    stage.rotation.y = -0.85 * (1 - e) + Math.sin(t * 0.38) * 0.2 + px * 0.32 + scroll * 0.9;
    stage.rotation.x = py * 0.16 + scroll * 0.25;
    stage.position.y = Math.sin(t * 0.8) * 0.06 + scroll * 1.1 - (1 - e) * 0.5;
    stage.scale.setScalar(0.84 + 0.16 * e);
    ball.position.set(1.42 + Math.cos(t * 0.7) * 0.1, 1.72 + Math.sin(t * 1.05) * 0.14, 0.7);
    ball.rotation.set(t * 0.45, t * 0.7, 0);
  };

  const render = () => {
    pose();
    renderer.render(scene, camera);
    if (!readySent) {
      readySent = true;
      opts.onReady();
    }
  };

  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    if (intro < 1) intro = Math.min(1, intro + dt / 1.6);
    render();
    raf = active ? requestAnimationFrame(loop) : 0;
  };

  const resize = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (opts.reducedMotion || !active) render();
  };
  resize();

  const start = () => {
    if (opts.reducedMotion) {
      render();
      return;
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  };
  start();

  return {
    setPointer(x, y) {
      if (opts.reducedMotion) return;
      tx = x;
      ty = y;
    },
    setScroll(p) {
      scroll = Math.max(0, Math.min(1, p));
      if (opts.reducedMotion) render();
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
      render();
      return renderer.domElement.toDataURL("image/png");
    },
    dispose() {
      active = false;
      if (raf) cancelAnimationFrame(raf);
      for (const d of disposables) d.dispose();
      (edgeMat as Material).dispose();
      renderer.dispose();
    },
  };
}
