import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { type Plugin, defineConfig } from "vite";

const API_TARGET = process.env.COURTOS_API ?? "http://127.0.0.1:8000";
// Absolute origin for link-preview tags (og:image must be absolute for WhatsApp and friends).
const PUBLIC_ORIGIN = (process.env.VITE_PUBLIC_ORIGIN ?? "").replace(/\/+$/, "");

function publicOrigin(): Plugin {
  return {
    name: "courtos-public-origin",
    transformIndexHtml: (html) => html.replaceAll("__PUBLIC_ORIGIN__", PUBLIC_ORIGIN),
  };
}

/** Public pages for search engines. Booking, payment and desk pages stay out (they carry private links). */
const SITEMAP_PATHS = ["/", "/play", "/pricing", "/tour", "/gallery", "/about", "/contact", "/faq", "/book", "/privacy", "/terms", "/cancellation-policy"];

const ROBOTS = `# Booking, payment and desk pages carry private links; keep them out of search results.
User-agent: *
Disallow: /admin
Disallow: /booking/
Disallow: /booking-status/
Disallow: /pay/
Disallow: /checkout
Disallow: /my-bookings
Disallow: /q/
Disallow: /api/
`;

/** robots.txt always; sitemap.xml only when the public origin is known (sitemaps need absolute URLs). */
function seoFiles(): Plugin {
  return {
    name: "courtos-seo-files",
    apply: "build",
    generateBundle() {
      const sitemapLine = PUBLIC_ORIGIN ? `\nSitemap: ${PUBLIC_ORIGIN}/sitemap.xml\n` : "";
      this.emitFile({ type: "asset", fileName: "robots.txt", source: ROBOTS + sitemapLine });
      if (!PUBLIC_ORIGIN) return;
      const urls = SITEMAP_PATHS.map((p) => `  <url><loc>${PUBLIC_ORIGIN}${p}</loc></url>`).join("\n");
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
    },
  };
}

/**
 * Pre-compressed copies (.br, .gz) of text files, so the single-service host (FastAPI on Render) can send
 * ~70% fewer bytes without compressing on every request. nginx compresses on the fly in the Docker setup.
 */
function precompress(): Plugin {
  let outDir = "dist";
  return {
    name: "courtos-precompress",
    apply: "build",
    configResolved: (c) => void (outDir = c.build.outDir),
    writeBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (!/\.(js|css|html|svg|json|webmanifest|xml|txt)$/.test(name)) continue;
        const file = join(outDir, name);
        const data = readFileSync(file);
        if (data.length < 1024) continue;
        writeFileSync(`${file}.br`, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
        writeFileSync(`${file}.gz`, gzipSync(data, { level: 9 }));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), publicOrigin(), seoFiles(), precompress()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin /api keeps the SameSite=Strict refresh cookie working in development.
    // `vite preview` reuses this proxy (preview.proxy defaults to server.proxy).
    proxy: { "/api": { target: API_TARGET, changeOrigin: false } },
  },
  preview: { port: 4173, strictPort: true },
  build: { sourcemap: true, target: "es2022" },
});
