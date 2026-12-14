/**
 * Code-built pickleball paddle (with the real Smash It Up logo on the face) and pickleball (with real holes).
 * Shared by the 3D arena. No model files to download.
 */
import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Shape,
  SphereGeometry,
  type Texture,
  Vector3,
} from "three";

export const LIME = "#c7f317";
export const FACE_W = 2.0;
export const FACE_H = 2.9;

/** Seeded random so the paddle pattern is identical on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function paddleFace(logo: HTMLImageElement | null): HTMLCanvasElement {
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

export function gripTexture(): HTMLCanvasElement {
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

export function roundedRect(w: number, h: number, r: number): Shape {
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
export function holeDirections(n: number): Vector3[] {
  const dirs: Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const r = Math.sqrt(1 - y * y);
    dirs.push(new Vector3(Math.cos(golden * i) * r, y, Math.sin(golden * i) * r));
  }
  return dirs;
}

export function pickleballMaterial(): MeshPhysicalMaterial {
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

export async function loadImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}


/** Paddle group in "face units" (face 2.0 wide): extruded face with the logo, lime edge guard, collar, grip, cap. */
export function buildPaddle(logo: HTMLImageElement | null, maxAnisotropy: number, envMap: Texture | null): { group: Group; dispose: () => void } {
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };
  const faceTex = keep(new CanvasTexture(paddleFace(logo)));
  faceTex.colorSpace = SRGBColorSpace;
  faceTex.anisotropy = Math.min(8, maxAnisotropy);
  faceTex.repeat.set(1 / FACE_W, 1 / FACE_H);
  const grip = keep(new CanvasTexture(gripTexture()));
  grip.colorSpace = SRGBColorSpace;
  grip.wrapS = grip.wrapT = RepeatWrapping;
  grip.repeat.set(3, 2);

  const group = new Group();
  const faceGeo = keep(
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
  const faceMat = keep(new MeshPhysicalMaterial({ map: faceTex, roughness: 0.38, clearcoat: 0.9, clearcoatRoughness: 0.22, envMap }));
  const edgeMat = keep(new MeshStandardMaterial({ color: LIME, roughness: 0.4, metalness: 0.05, envMap }));
  const face = new Mesh(faceGeo, [faceMat, edgeMat]);
  face.castShadow = true;
  group.add(face);

  const handleLen = 1.3;
  const collar = new Mesh(keep(new CylinderGeometry(0.21, 0.19, 0.14, 32)), edgeMat);
  collar.position.y = -FACE_H / 2 - 0.07;
  const handle = new Mesh(
    keep(new CylinderGeometry(0.165, 0.18, handleLen, 32)),
    keep(new MeshStandardMaterial({ map: grip, roughness: 0.85, envMap })),
  );
  handle.position.y = -FACE_H / 2 - 0.14 - handleLen / 2;
  handle.castShadow = true;
  const cap = new Mesh(keep(new CylinderGeometry(0.2, 0.2, 0.08, 32)), edgeMat);
  cap.position.y = handle.position.y - handleLen / 2 - 0.04;
  group.add(collar, handle, cap);
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}

/** Pickleball of radius 0.5 (face units) with 40 real holes. */
export function buildBall(envMap: Texture | null, segments = 96): { mesh: Mesh; dispose: () => void } {
  const geo = new SphereGeometry(0.5, segments, Math.round(segments * 0.66));
  const mat = pickleballMaterial();
  mat.envMap = envMap;
  const mesh = new Mesh(geo, mat);
  mesh.castShadow = true;
  return { mesh, dispose: () => (geo.dispose(), mat.dispose()) };
}
