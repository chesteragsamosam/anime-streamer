import { DIALOGUE, isTwitchFollowLine, lineContext, type DialogueLine } from "../shared/dialogue";
import { QUICK_ACTIONS, type QuickAction } from "../shared/quick";

/**
 * Where a line joins a queue (speech-queue.ts): at the back, or, for a quick line, behind the other
 * quick lines and ahead of everything else, so quick lines play next, in the order you pressed them.
 */
export function placeLine<T extends { id: string }>(list: T[], item: T, isFirst: (id: string) => boolean): void {
  if (!isFirst(item.id)) return void list.push(item);
  const at = list.findIndex((s) => !isFirst(s.id));
  list.splice(at === -1 ? list.length : at, 0, item);
}

/**
 * Picks the line for a quick button (shared/quick.ts): one from its library groups that fits the
 * moment (a line about the board only during a game, a between-games line only between games, a
 * line about the last result never) and that the button hasn't used lately: a button goes through
 * all its lines before saying one again, and never says the same one twice in a row.
 */
export class QuickLines {
  private readonly recent = new Map<QuickAction, string[]>();

  constructor(private readonly deps: { lines?: readonly DialogueLine[]; random?: () => number; twitchActive?: () => boolean } = {}) {}

  pick(action: QuickAction, inGame: boolean): DialogueLine | null {
    const groups = QUICK_ACTIONS.find((a) => a.id === action)?.groups ?? [];
    const fits = ["any", inGame ? "game" : "lobby"];
    const allowTwitch = this.deps.twitchActive?.() ?? true;
    const pool = (this.deps.lines ?? DIALOGUE).filter(
      (l) => l.enabled && groups.includes(l.group) && fits.includes(lineContext(l)) && (allowTwitch || !isTwitchFollowLine(l)),
    );
    if (!pool.length) return null;
    const recent = this.recent.get(action) ?? [];
    const fresh = pool.filter((l) => !recent.includes(l.id));
    const from = fresh.length ? fresh : pool;
    const line = from[Math.floor((this.deps.random ?? Math.random)() * from.length)] ?? from[0];
    this.recent.set(action, [line.id, ...recent.filter((id) => id !== line.id)].slice(0, pool.length - 1));
    return line;
  }
}
