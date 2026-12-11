import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** Today's YouTube API use, kept across restarts. Git-ignored, like all of data/. */
export const QUOTA_PATH = resolve(process.cwd(), "data/youtube-quota.json");

/** YouTube's quota day: it resets at midnight Pacific time. "2026-12-10" */
export const pacificDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** Counts quota units spent today, the way Google counts them (an estimate: Google's console has the real number). */
export class QuotaMeter {
  private day: string;
  private spent: number;

  constructor(
    private readonly path = QUOTA_PATH,
    private readonly now: () => number = Date.now,
  ) {
    this.day = pacificDay(now());
    this.spent = 0;
    try {
      if (existsSync(path)) {
        const raw = JSON.parse(readFileSync(path, "utf8")) as { day?: unknown; used?: unknown };
        if (raw.day === this.day && typeof raw.used === "number" && raw.used >= 0) this.spent = raw.used;
      }
    } catch {
      // A broken file just starts the count again.
    }
  }

  get used(): number {
    this.roll();
    return this.spent;
  }

  spend(units: number) {
    this.roll();
    this.spent += units;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ day: this.day, used: this.spent })}\n`);
      renameSync(tmp, this.path);
    } catch {
      // Counting matters more than saving.
    }
  }

  private roll() {
    const today = pacificDay(this.now());
    if (today !== this.day) {
      this.day = today;
      this.spent = 0;
    }
  }
}
