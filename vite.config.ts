import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const serverPort = Number(process.env.KIBITZER_PORT ?? 5174);
const serverUrl = `http://127.0.0.1:${serverPort}`;

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.KIBITZER_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: {
      "/health": serverUrl,
      "/ws": { target: serverUrl, ws: true },
    },
  },
  test: {
    root: import.meta.dirname,
    include: ["src/**/*.test.ts", "site/**/*.test.ts", "test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    license: { fileName: "THIRD-PARTY-LICENSES.md" },
  },
});
