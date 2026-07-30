import { defineConfig } from "vite";

export default defineConfig({
  // Same-origin with the Worker in production (served via the `assets`
  // binding), so no API base URL / CORS config needed anywhere in this app.
  server: {
    proxy: {
      // In `vite dev`, forward /api/* to a locally running `wrangler dev`
      // so the UI can be developed against the real resolver.
      "/api": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
