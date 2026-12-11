import { CLOCK_SPEEDS, type ChallengeSettings, type ClockSpeed, type ViewerQueueSettings } from "./types";

/**
 * Her challenge rules in words she can say: which speeds she takes on Lichess, which of them can be
 * rated, and how long a game may be. Spoken to viewers, so nothing about bots (none watch). Built from the bot settings, so it's always what
 * server/lichess/challenge-policy.ts would actually accept.
 */

const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/**
 * How long a game runs, both players together, in minutes: (starting minutes + increment seconds
 * as minutes, i.e. 60 moves' worth) × 2. 10+5 → 30, 10+0 → 20, 3+2 → 10.
 */
export function gameMinutes(limitSec: number, incrementSec: number): number {
  return Math.round(((limitSec + 60 * incrementSec) * 2) / 60);
}

/** Shortest game in each speed, as Lichess sorts them (starting seconds + 40 × increment, no increment). */
const SPEED_FLOOR_SEC: Record<ClockSpeed, number> = { bullet: 30, blitz: 180, rapid: 480, classical: 1500 };

/** Some game in this speed fits the settings' limits (a 20-minute cap rules out classical). */
export function speedFits(c: Pick<ChallengeSettings, "maxInitialSec" | "maxGameMin">, speed: ClockSpeed): boolean {
  const floor = SPEED_FLOOR_SEC[speed];
  return floor <= c.maxInitialSec && (!(c.maxGameMin > 0) || gameMinutes(floor, 0) <= c.maxGameMin);
}

/** Common time controls, longest first, for "like 10+0 or 5+3". */
const EXAMPLES: [number, number][] = [
  [30, 0], [15, 10], [10, 5], [15, 0], [10, 0], [5, 3], [5, 0], [3, 2], [3, 0], [1, 0],
];

/** Can a challenge in this speed be rated (against a bot: `bot`)? */
export function ratedAllowed(c: ChallengeSettings, speed: ClockSpeed, bot = false): boolean {
  return c.rated && c.ratedSpeeds.includes(speed) && (!bot || c.ratedBots);
}

/** "3+2", "½+0", "10+5". */
export function clockText(limitSec: number, incrementSec: number): string {
  const minutes = limitSec / 60;
  const fractions: Record<number, string> = { 0.25: "¼", 0.5: "½", 0.75: "¾", 1.5: "1½" };
  const m = Number.isInteger(minutes) ? String(minutes) : (fractions[minutes] ?? minutes.toFixed(1));
  return `${m}+${incrementSec}`;
}

/**
 * The Lichess challenges she takes, in one or two spoken sentences, or null when she takes none:
 * "On Lichess I take bullet, blitz and rapid games rated or casual, and a whole game has to fit
 * in 20 minutes, like 10+0 or 5+3." Null when she takes no challenges from people.
 */
export function lichessTerms(c: ChallengeSettings): string | null {
  const speeds = CLOCK_SPEEDS.filter((s) => c.speeds.includes(s) && speedFits(c, s));
  if (!speeds.length || (!c.rated && !c.casual) || !c.humans) return null;
  const groups: Record<"both" | "rated" | "casual", ClockSpeed[]> = { both: [], rated: [], casual: [] };
  for (const s of speeds) {
    const rated = ratedAllowed(c, s);
    if (rated && c.casual) groups.both.push(s);
    else if (rated) groups.rated.push(s);
    else if (c.casual) groups.casual.push(s);
  }
  const kinds = { both: "rated or casual", rated: "rated only", casual: "casual only" } as const;
  const parts = (Object.keys(groups) as (keyof typeof groups)[]).filter((k) => groups[k].length).map((k) => `${list(groups[k])} games ${kinds[k]}`);
  if (!parts.length) return null;

  // Two groups get a comma before "and", so the speeds inside each still read as one list.
  let first = `On Lichess I take ${parts.length === 2 ? parts.join(", and ") : list(parts)}`;
  if (c.maxGameMin > 0) {
    const fit = EXAMPLES.filter(([m, i]) => m * 60 <= c.maxInitialSec && gameMinutes(m * 60, i) <= c.maxGameMin)
      .slice(0, 2)
      .map(([m, i]) => `${m}+${i}`);
    first += `, and a whole game has to fit in ${c.maxGameMin} minutes${fit.length ? `, like ${fit.join(" or ")}` : ""}`;
  } else if (c.maxInitialSec < 10_800) first += `, up to ${Math.round(c.maxInitialSec / 60)} minutes on the clock`;
  if (c.minRating > 0 || c.maxRating < 4000) {
    first +=
      c.minRating > 0 && c.maxRating < 4000
        ? `, from players rated ${c.minRating} to ${c.maxRating}`
        : c.minRating > 0
          ? `, from players rated ${c.minRating} and up`
          : `, from players rated up to ${c.maxRating}`;
  }
  return `${first}.`;
}

type QueueTerms = Pick<ViewerQueueSettings, "open" | "limitSec" | "incrementSec" | "rated">;

/** The game a viewer gets with !challenge: "Games from !challenge are 3+2, casual." Null when the queue is closed. */
export function queueTerms(q: QueueTerms | undefined): string | null {
  if (!q?.open) return null;
  return `Games from !challenge are ${clockText(q.limitSec, q.incrementSec)}, ${q.rated ? "rated" : "casual"}.`;
}

/** Everything a challenger needs to know, for a line after "challenge me!". Null when she takes nothing. */
export function challengeTerms(c: ChallengeSettings | undefined, lichessOpen: boolean, q?: QueueTerms): string | null {
  const parts = [lichessOpen && c ? lichessTerms(c) : null, queueTerms(q)].filter((p): p is string => Boolean(p));
  return parts.length ? parts.join(" ") : null;
}
