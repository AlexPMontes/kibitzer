import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHESS_MCP_SERVER_NAME } from "../mcp/tools.ts";

export interface McpConfigFile {
  readonly path: string;
  dispose(): Promise<void>;
}

/** Writes the `--mcp-config` file to a private temp dir, so the token never appears in argv. */
export async function writeMcpConfig(url: string, token: string): Promise<McpConfigFile> {
  const dir = await mkdtemp(join(tmpdir(), "kibitzer-mcp-"));
  const path = join(dir, "mcp.json");
  const config = {
    mcpServers: {
      [CHESS_MCP_SERVER_NAME]: {
        type: "http",
        url,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  };
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  return { path, dispose: () => rm(dir, { recursive: true, force: true }) };
}
