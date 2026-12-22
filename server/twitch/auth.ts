import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** Where the dashboard's Twitch login is kept. Git-ignored, like all of data/. */
export const TOKEN_PATH = resolve(process.cwd(), "data/twitch-token.json");

const ID_BASE = "https://id.twitch.tv/oauth2";
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Everything Trixie does on Twitch, signed in as her own account:
 * read chat, follows (as the channel's owner/moderator), subs.
 * Raids need no scope.
 */
export const TWITCH_SCOPES = [
  "user:read:chat",
  "moderator:read:followers",
  "channel:read:subscriptions",
] as const;

export interface TwitchTokens {
  accessToken: string;
  refreshToken: string;
}

export interface TokenInfo {
  login: string;
  userId: string;
  scopes: string[];
  expiresIn: number;
}

export class TwitchAuthError extends Error {
  constructor(
    message: string,
    /** The saved login can't be used any more; sign in again. */
    readonly needsSignIn = false,
  ) {
    super(message);
    this.name = "TwitchAuthError";
  }
}

export function missingScopes(granted: readonly string[]): string[] {
  return TWITCH_SCOPES.filter((s) => !granted.includes(s));
}

export function loadTokens(path = TOKEN_PATH): TwitchTokens | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<TwitchTokens>;
    if (typeof raw.accessToken === "string" && typeof raw.refreshToken === "string" && raw.accessToken && raw.refreshToken) {
      return { accessToken: raw.accessToken, refreshToken: raw.refreshToken };
    }
  } catch {
    // Unreadable file: treated as signed out.
  }
  return null;
}

/** Writes atomically so a crash mid-write can't lose the login. */
export function saveTokens(tokens: TwitchTokens, path = TOKEN_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

export function deleteTokens(path = TOKEN_PATH) {
  rmSync(path, { force: true });
}

async function postForm(path: string, form: Record<string, string>) {
  const res = await fetch(`${ID_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, body };
}

function readTokens(body: Record<string, unknown>): TwitchTokens {
  const accessToken = body.access_token;
  const refreshToken = body.refresh_token;
  if (typeof accessToken !== "string" || typeof refreshToken !== "string") {
    throw new TwitchAuthError("Twitch sent no token");
  }
  return { accessToken, refreshToken };
}

/**
 * Holds Trixie's Twitch user token: signs in (authorization code flow),
 * refreshes it when Twitch says it expired, and saves each new pair.
 */
export class TwitchAuth {
  private tokens: TwitchTokens | null;
  private refreshing: Promise<void> | null = null;
  /** OAuth `state` values handed out by the Connect button, with their expiry. */
  private states = new Map<string, number>();

  constructor(
    readonly clientId: string,
    private readonly clientSecret: string,
    private readonly redirectUri: string,
    /** Tokens from .env, used only when nothing is saved yet. */
    initial: TwitchTokens | null,
    private readonly path = TOKEN_PATH,
  ) {
    this.tokens = loadTokens(path) ?? initial;
  }

  get signedIn() {
    return this.tokens !== null;
  }

  get accessToken(): string {
    if (!this.tokens) throw new TwitchAuthError("Not signed in to Twitch", true);
    return this.tokens.accessToken;
  }

  /** The Twitch page that asks Trixie's account for permission. */
  authorizeUrl(): string {
    const now = Date.now();
    for (const [s, exp] of this.states) if (exp < now) this.states.delete(s);
    const state = randomBytes(16).toString("hex");
    this.states.set(state, now + 10 * 60_000);
    const q = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: TWITCH_SCOPES.join(" "),
      state,
      // Always show the account picker, so the right account can be chosen.
      force_verify: "true",
    });
    return `${ID_BASE}/authorize?${q.toString()}`;
  }

  /** Checks the `state` from the callback (single use). */
  takeState(state: string): boolean {
    const exp = this.states.get(state);
    this.states.delete(state);
    return exp !== undefined && exp >= Date.now();
  }

  /** Swaps the code from the callback for tokens. Not saved until `adopt`. */
  async exchangeCode(code: string): Promise<TwitchTokens> {
    const { res, body } = await postForm("/token", {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: this.redirectUri,
    });
    if (!res.ok) throw new TwitchAuthError(`Twitch refused the sign-in (${res.status}): ${String(body.message ?? "")}`);
    return readTokens(body);
  }

  /** Uses and saves a new token pair. */
  adopt(tokens: TwitchTokens) {
    this.tokens = tokens;
    saveTokens(tokens, this.path);
  }

  signOut() {
    this.tokens = null;
    this.states.clear();
    deleteTokens(this.path);
  }

  /** Who the token belongs to. Twitch asks apps to call this at start-up and every hour. Null = expired. */
  async validate(token = this.accessToken): Promise<TokenInfo | null> {
    const res = await fetch(`${ID_BASE}/validate`, {
      headers: { Authorization: `OAuth ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 401) return null;
    if (!res.ok) throw new TwitchAuthError(`Token check failed (${res.status})`);
    const body = (await res.json()) as { login: string; user_id: string; scopes?: string[]; expires_in: number };
    return { login: body.login, userId: body.user_id, scopes: body.scopes ?? [], expiresIn: body.expires_in };
  }

  /** Validates, refreshing once if the token expired. */
  async check(): Promise<TokenInfo> {
    const info = await this.validate();
    if (info) return info;
    await this.refresh();
    const again = await this.validate();
    if (!again) throw new TwitchAuthError("Twitch rejected the new token. Sign in again.", true);
    return again;
  }

  /** Gets a new access token. Concurrent callers share one refresh. */
  refresh(): Promise<void> {
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async doRefresh() {
    if (!this.tokens) throw new TwitchAuthError("Not signed in to Twitch", true);
    const previous = this.tokens;
    const { res, body } = await postForm("/token", {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      grant_type: "refresh_token",
      refresh_token: this.tokens.refreshToken,
    });
    if (this.tokens !== previous) throw new TwitchAuthError("Twitch login changed during refresh");
    if (res.status === 400 || res.status === 401) {
      throw new TwitchAuthError("Twitch login expired or was revoked. Sign in again from the dashboard.", true);
    }
    if (!res.ok) throw new TwitchAuthError(`Token refresh failed (${res.status})`);
    this.adopt(readTokens(body));
  }
}
