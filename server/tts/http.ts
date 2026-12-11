import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { clipFileName } from "../../shared/voice";
import { voice } from "./index";

const ROUTE = /^\/voice\/([0-9a-f-]{36})\.mp3$/;

/**
 * GET /voice/<id>.mp3 plays a saved clip (the overlay and the dashboard use it);
 * add ?download=1 to save it with a readable file name.
 */
export function voiceRoute(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://local");
  const match = ROUTE.exec(url.pathname);
  if (!match) return false;

  const clip = voice.findClip(match[1]);
  if (!clip || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(clip ? 405 : 404, { "Content-Type": "text/plain" });
    res.end(clip ? "Method not allowed" : "No such clip");
    return true;
  }

  const path = voice.audioPath(clip.id);
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("No such clip");
    return true;
  }

  const headers: Record<string, string | number> = {
    "Content-Type": "audio/mpeg",
    // A clip never changes once saved.
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
  };
  if (url.searchParams.has("download")) {
    const name = clipFileName(clip);
    headers["Content-Disposition"] = `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }

  // Browsers ask for byte ranges when seeking in an <audio> player.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return true;
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") res.end();
    else createReadStream(path, { start, end }).pipe(res);
    return true;
  }

  res.writeHead(200, { ...headers, "Content-Length": size });
  if (req.method === "HEAD") res.end();
  else createReadStream(path).pipe(res);
  return true;
}
