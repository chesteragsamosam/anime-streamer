"use client";

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { ClientRole, ClientToServerEvents, ServerToClientEvents, StreamAlert, StreamState } from "@/shared/types";
import type { VoiceClip } from "@/shared/voice";

export type StreamSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function readAdminToken(): string | undefined {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("token");
    if (fromUrl) {
      localStorage.setItem("trixie-admin-token", fromUrl);
      return fromUrl;
    }
    return localStorage.getItem("trixie-admin-token") ?? undefined;
  } catch {
    return undefined;
  }
}

/** Live connection to the Node server: the shared state, transient alerts and (dashboard only) the saved voice clips. */
export function useStream(role: ClientRole, options: { preview?: boolean; onAlert?: (a: StreamAlert) => void } = {}) {
  const [state, setState] = useState<StreamState | null>(null);
  const [connected, setConnected] = useState(false);
  const [socket, setSocket] = useState<StreamSocket | null>(null);
  const [clips, setClips] = useState<VoiceClip[]>([]);
  const onAlert = useRef(options.onAlert);
  onAlert.current = options.onAlert;

  useEffect(() => {
    const s: StreamSocket = io({
      auth: {
        role,
        preview: options.preview ?? false,
        token: role === "admin" ? readAdminToken() : undefined,
      },
      reconnectionDelayMax: 3_000,
    });
    s.on("connect", () => setConnected(true));
    s.on("disconnect", () => setConnected(false));
    s.on("state", setState);
    s.on("alert", (a) => onAlert.current?.(a));
    s.on("voiceLibrary", setClips);
    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, [role, options.preview]);

  return { state, connected, socket, clips };
}
