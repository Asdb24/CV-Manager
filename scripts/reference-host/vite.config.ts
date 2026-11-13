import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Isolated fixture host. Never imported by either product entrypoint.
export default defineConfig(({ mode }) => {
  if (mode !== "desktop" && mode !== "website")
    throw new Error("REFERENCE_MODE_REQUIRED");
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    publicDir: fileURLToPath(
      new URL("../../apps/desktop/public", import.meta.url),
    ),
    plugins: [react(), tailwindcss()],
    server: { strictPort: true },
    build: {
      outDir: fileURLToPath(
        new URL(
          `../../.local/ui-reference-20261031/build/${mode}`,
          import.meta.url,
        ),
      ),
      emptyOutDir: false,
      rollupOptions: {
        input: fileURLToPath(
          new URL(
            mode === "desktop" ? "index.html" : "web.html",
            import.meta.url,
          ),
        ),
      },
    },
  };
});
