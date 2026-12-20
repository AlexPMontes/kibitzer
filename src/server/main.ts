import { startServer } from "./app.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.KIBITZER_PORT ?? 5174);
const DEV_WEB_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"];

const server = await startServer({ host: HOST, port: PORT, extraAllowedOrigins: DEV_WEB_ORIGINS });
console.log(`kibitzer server listening on http://${HOST}:${server.port}`);
