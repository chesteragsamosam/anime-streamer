/** Newline-delimited JSON, as Lichess streams it. Empty lines are keep-alives. */

/** Splits a byte stream (already decoded to text) into complete lines. */
export class LineSplitter {
  private buf = "";

  push(text: string): string[] {
    this.buf += text;
    const parts = this.buf.split("\n");
    this.buf = parts.pop() ?? "";
    return parts.map((l) => l.replace(/\r$/, ""));
  }

  /** Whatever is left when the stream ends. */
  flush(): string[] {
    const rest = this.buf.replace(/\r$/, "");
    this.buf = "";
    return rest ? [rest] : [];
  }
}

export class StreamIdleError extends Error {
  constructor(ms: number) {
    super(`No data for ${Math.round(ms / 1000)}s`);
    this.name = "StreamIdleError";
  }
}

/**
 * Reads an NDJSON body, calling `onMessage` for each JSON line (in order).
 * Resolves when the stream ends. If nothing at all (not even a keep-alive)
 * arrives for `idleMs`, the read is cancelled and it rejects with StreamIdleError,
 * so the caller can reconnect instead of hanging on a dead connection.
 */
export async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onMessage: (msg: unknown) => void,
  opts: { idleMs?: number; onBadLine?: (line: string) => void } = {},
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const splitter = new LineSplitter();
  let idle: NodeJS.Timeout | null = null;
  let idleFired = false;

  const arm = () => {
    if (!opts.idleMs) return;
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      idleFired = true;
      reader.cancel().catch(() => {});
    }, opts.idleMs);
  };

  const handle = (lines: string[]) => {
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        opts.onBadLine?.(line);
        continue;
      }
      onMessage(msg);
    }
  };

  try {
    arm();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      handle(splitter.push(decoder.decode(value, { stream: true })));
    }
    handle(splitter.push(decoder.decode()));
    handle(splitter.flush());
  } finally {
    if (idle) clearTimeout(idle);
    reader.releaseLock();
  }
  if (idleFired) throw new StreamIdleError(opts.idleMs ?? 0);
}
