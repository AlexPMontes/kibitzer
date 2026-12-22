// The server of `npm run dev`, where Vite serves the web app. The installed command is cli.ts.
import { startServer } from "./app.ts";
import { checkClaude, describeClaude } from "./startup/claudeStatus.ts";
import { recordInstance } from "./startup/runningInstance.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.KIBITZER_PORT ?? 5174);
const WEB_PORT = Number(process.env.KIBITZER_WEB_PORT ?? 5173);
const DEV_WEB_ORIGINS = [`http://127.0.0.1:${WEB_PORT}`, `http://localhost:${WEB_PORT}`];

const claude = await checkClaude();
for (const line of describeClaude(claude)) console.log(line);
const server = await startServer({
  host: HOST,
  port: PORT,
  extraAllowedOrigins: DEV_WEB_ORIGINS,
  claudeEnv: claude.env,
});
await recordInstance(server, DEV_WEB_ORIGINS[0]!);
console.log(`kibitzer server listening on http://${HOST}:${server.port}`);
