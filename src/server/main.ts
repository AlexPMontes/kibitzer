import { startServer } from "./app.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.KIBITZER_PORT ?? 5174);
const WEB_PORT = Number(process.env.KIBITZER_WEB_PORT ?? 5173);
const DEV_WEB_ORIGINS = [`http://127.0.0.1:${WEB_PORT}`, `http://localhost:${WEB_PORT}`];

const server = await startServer({ host: HOST, port: PORT, extraAllowedOrigins: DEV_WEB_ORIGINS });
console.log(`kibitzer server listening on http://${HOST}:${server.port}`);
