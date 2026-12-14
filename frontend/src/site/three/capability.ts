/**
 * Decides, once and synchronously, whether this device gets the live 3D arena.
 * Live 3D needs WebGL2 on a real GPU: software renderers (SwiftShader, llvmpipe) get the still image, which also
 * keeps lab tools such as Lighthouse measuring the fast version. Phones get a lighter tier.
 * `?force3d=1` forces the arena on, for testing.
 */
import type { Tier } from "./arena";

let cached: Tier | null | undefined;

function gpuRenderer(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  } catch {
    return null;
  }
}

export function liveTier(): Tier | null {
  if (cached !== undefined) return cached;
  cached = decide();
  return cached;
}

function decide(): Tier | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  const force = new URLSearchParams(window.location.search).has("force3d");
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string } };
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saveData = Boolean(nav.connection?.saveData) || /2g/.test(nav.connection?.effectiveType ?? "");
  if (!force && (reduced || saveData)) return null;
  // Decide from cheap signals first; only a device that could get 3D pays for the GPU probe.
  const fine = window.matchMedia("(pointer: fine)").matches;
  const memory = nav.deviceMemory ?? 4;
  const cores = nav.hardwareConcurrency ?? 4;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const want: Tier | null = fine
    ? memory >= 4 && cores >= 4
      ? "high"
      : "low"
    : ios || (memory >= 4 && cores >= 6) || force
      ? "low"
      : null;
  if (!want) return null;
  const gpu = gpuRenderer();
  if (!gpu) return null;
  if (!force && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu)) return null;
  return want;
}
