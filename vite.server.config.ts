import { defineConfig } from "vite";

/** Bundles the server and its dependencies into one file, so installing Kibitzer installs nothing else. */
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: "src/server/cli.ts",
    outDir: "dist/server",
    emptyOutDir: true,
    target: "node22",
    license: { fileName: "THIRD-PARTY-LICENSES.md" },
  },
});
