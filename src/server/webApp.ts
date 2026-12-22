import { readdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, relative, sep } from "node:path";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Answers a request for a file of the web app. False when it is not one, with nothing sent. */
export type WebAppHandler = (req: IncomingMessage, res: ServerResponse) => boolean;

/**
 * Serves the built web app. Its files (about half a megabyte) are read once, at start-up, and only
 * those can be asked for: a request never becomes a path on the user's disk.
 */
export async function loadWebApp(root: string): Promise<WebAppHandler> {
  const files = new Map<string, { readonly body: Buffer; readonly type: string }>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const type = CONTENT_TYPES[extname(entry.name)] ?? "application/octet-stream";
    files.set(`/${relative(root, path).split(sep).join("/")}`, { body: await readFile(path), type });
  }
  const index = files.get("/index.html");
  if (index === undefined) throw new Error(`The web app is not built: there is no index.html in ${root}`);
  files.set("/", index);

  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    const path = (req.url ?? "/").split("?", 1)[0]!;
    const file = files.get(path);
    if (file === undefined) return false;
    res.writeHead(200, {
      "content-type": file.type,
      "content-length": file.body.length,
      "x-content-type-options": "nosniff",
      // Vite puts a hash of the content in the names under /assets/; the page itself can change.
      "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : file.body);
    return true;
  };
}
