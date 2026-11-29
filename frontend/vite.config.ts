import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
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

export default defineConfig({
  plugins: [react(), tailwindcss(), publicOrigin()],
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
