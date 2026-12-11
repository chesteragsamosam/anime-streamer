import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** Where the dashboard's Google login is kept. Git-ignored, like all of data/. */
export const TOKEN_PATH = resolve(process.cwd(), "data/youtube-token.json");

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const REQUEST_TIMEOUT_MS = 15_000;
/** Refresh this long before the access token runs out. */
const EARLY_MS = 60_000;

/** Read-only: find her live broadcast and read its chat. She never posts on YouTube. */
export const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

export interface GoogleTokens {
  refreshToken: string;
  accessToken: string;
  /** Epoch ms when the access token stops working. */
  expiresAt: number;
}

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    /** The saved login can't be used any more; sign in again. */
    readonly needsSignIn = false,
  ) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

export function loadTokens(path = TOKEN_PATH): GoogleTokens | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<GoogleTokens>;
    if (typeof raw.refreshToken === "string" && raw.refreshToken) {
      return {
        refreshToken: raw.refreshToken,
        accessToken: typeof raw.accessToken === "string" ? raw.accessToken : "",
        expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : 0,
      };
    }
  } catch {
    // Unreadable file: treated as signed out.
  }
  return null;
}

/** Writes atomically so a crash mid-write can't lose the login. */
export function saveTokens(tokens: GoogleTokens, path = TOKEN_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

async function postForm(url: string, form: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, body };
}

const describe = (body: Record<string, unknown>) => String(body.error_description ?? body.error ?? "");

/**
 * Holds the Google login for Trixie's YouTube channel: signs in (authorization code flow with
 * offline access), refreshes the hour-long access token before it runs out, and saves it.
 */
export class GoogleAuth {
  private tokens: GoogleTokens | null;
  private refreshing: Promise<string> | null = null;
  /** OAuth `state` values handed out by the Connect button, with their expiry. */
  private states = new Map<string, number>();

  constructor(
    readonly clientId: string,
    private readonly clientSecret: string,
    private readonly redirectUri: string,
    private readonly path = TOKEN_PATH,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = loadTokens(path);
  }

  get signedIn() {
    return this.tokens !== null;
  }

  /** Google's page that asks the channel's account for permission. */
  authorizeUrl(): string {
    const now = this.now();
    for (const [s, exp] of this.states) if (exp < now) this.states.delete(s);
    const state = randomBytes(16).toString("hex");
    this.states.set(state, now + 10 * 60_000);
    const q = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: YOUTUBE_SCOPE,
      state,
      // A refresh token every time, and the account picker so the right channel can be chosen.
      access_type: "offline",
      prompt: "consent select_account",
      include_granted_scopes: "true",
    });
    return `${AUTH_URL}?${q.toString()}`;
  }

  /** Checks the `state` from the callback (single use). */
  takeState(state: string): boolean {
    const exp = this.states.get(state);
    this.states.delete(state);
    return exp !== undefined && exp >= this.now();
  }

  /** Swaps the code from the callback for tokens and saves them. */
  async signIn(code: string): Promise<void> {
    const { res, body } = await postForm(TOKEN_URL, {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: this.redirectUri,
    });
    if (!res.ok) throw new GoogleAuthError(`Google refused the sign-in (${res.status}): ${describe(body)}`);
    const { access_token, refresh_token, expires_in, scope } = body;
    if (typeof access_token !== "string" || typeof refresh_token !== "string") throw new GoogleAuthError("Google sent no token");
    if (typeof scope === "string" && !scope.split(" ").includes(YOUTUBE_SCOPE)) {
      throw new GoogleAuthError("YouTube access wasn't allowed. Press Connect YouTube again and tick the YouTube box.");
    }
    this.adopt({ refreshToken: refresh_token, accessToken: access_token, expiresAt: this.now() + Number(expires_in ?? 3600) * 1000 });
  }

  private adopt(tokens: GoogleTokens) {
    this.tokens = tokens;
    saveTokens(tokens, this.path);
  }

  /** Forgets the login here and asks Google to revoke it (best effort). */
  signOut() {
    const token = this.tokens?.refreshToken;
    this.tokens = null;
    rmSync(this.path, { force: true });
    if (token) void postForm(REVOKE_URL, { token }).catch(() => {});
  }

  /** A working access token, refreshed first when it's about to run out. */
  async accessToken(): Promise<string> {
    if (!this.tokens) throw new GoogleAuthError("Not signed in to YouTube", true);
    if (this.tokens.accessToken && this.tokens.expiresAt - EARLY_MS > this.now()) return this.tokens.accessToken;
    return this.refresh();
  }

  /** Gets a new access token. Concurrent callers share one refresh. */
  refresh(): Promise<string> {
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async doRefresh(): Promise<string> {
    if (!this.tokens) throw new GoogleAuthError("Not signed in to YouTube", true);
    const { res, body } = await postForm(TOKEN_URL, {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      grant_type: "refresh_token",
      refresh_token: this.tokens.refreshToken,
    });
    if (res.status === 400 || res.status === 401) {
      throw new GoogleAuthError(`YouTube login expired or was revoked (${describe(body) || res.status}). Sign in again from the dashboard.`, true);
    }
    if (!res.ok || typeof body.access_token !== "string") throw new GoogleAuthError(`Token refresh failed (${res.status})`);
    // Google keeps the same refresh token unless it sends a new one.
    this.adopt({
      refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : this.tokens.refreshToken,
      accessToken: body.access_token,
      expiresAt: this.now() + Number(body.expires_in ?? 3600) * 1000,
    });
    return body.access_token;
  }
}
