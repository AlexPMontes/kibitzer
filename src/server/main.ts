import { createServer } from "node:http";

const HOST = "127.0.0.1";
const PORT = Number(process.env.KIBITZER_PORT ?? 5174);

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, HOST, () => {
  console.log(`kibitzer server listening on http://${HOST}:${PORT}`);
});
