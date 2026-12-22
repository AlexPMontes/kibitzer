import { defineConfig } from "vite";

/** The landing page: static files, served from https://alexpmontes.github.io/kibitzer/. */
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  server: { host: "127.0.0.1", port: Number(process.env.KIBITZER_SITE_PORT ?? 5175), strictPort: true },
  build: {
    outDir: "../build/site",
    emptyOutDir: true,
    license: { fileName: "THIRD-PARTY-LICENSES.md" },
  },
});
