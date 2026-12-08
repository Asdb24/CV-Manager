import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { environment } from "../../scripts/config.mjs";

// The installed copy learns its API port only when it starts, so a release build reads the
// client configuration the desktop shell injects before the page runs
// (docs/architecture/PACKAGING.md, section 5). Development builds embed it from the config.
const release = process.env.CV_DESKTOP_RELEASE === "1";
const client = release ? null : environment("desktop");
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __CLIENT_CONFIGURATION__: client
      ? JSON.stringify(client)
      : "globalThis.__CV_CLIENT_CONFIGURATION__",
  },
  ...(client
    ? {
        server: {
          host: client.desktop_host,
          port: client.desktop_port,
          strictPort: true,
        },
      }
    : {}),
  build: { outDir: "dist", emptyOutDir: true },
});
