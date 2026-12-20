import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

function bearerMatches(req: IncomingMessage, expectedToken: string): boolean {
  const header = req.headers.authorization ?? "";
  const presented = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${expectedToken}`);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/**
 * HTTP handler for our MCP endpoint (Streamable HTTP, stateless: a new server per request).
 * The bearer token keeps other local processes from driving the board.
 */
export function createMcpRequestHandler(options: {
  readonly token: string;
  readonly createServer: () => McpServer;
}) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!bearerMatches(req, options.token)) {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end("Unauthorized");
      return;
    }
    const server = options.createServer();
    // No `sessionIdGenerator`: stateless mode.
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  };
}
