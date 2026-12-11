import { store } from "./store";
import type { LogEntry } from "../shared/types";

function write(level: LogEntry["level"], scope: string, message: string) {
  const line = `[${new Date().toLocaleTimeString()}] ${level.toUpperCase()} ${scope}: ${message}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
  store.addLog({ level, scope, message });
}

export const log = {
  info: (scope: string, message: string) => write("info", scope, message),
  warn: (scope: string, message: string) => write("warn", scope, message),
  error: (scope: string, message: string) => write("error", scope, message),
};
