// Which card to deal with first. Worked out when the page is drawn, from what sente already copies: labels, the PR's
// group and size, whose turn it is and how long the card has been open. Pure functions, so they can be tested alone.

import { kindOf } from "./cards.ts";
import type { Group } from "./prlist.ts";
import type { Dict } from "./i18n.ts";

export type ScoreInput = {
  isPr: boolean; labels: readonly string[]; group?: Group; urgent: boolean; mine: boolean;
  lines?: number | null; createdAt?: string; now: number;
};
export type Score = { points: number; days: number; priority: string; small: boolean };

const PRIORITY: Record<string, number> = { P0: 300, P1: 200, P2: 100, P3: 30 };
const SMALL_LINES = 50;
const AGE_PER_DAY = 3, AGE_MAX = 120;

/** Points for a card, higher first. Urgent outweighs everything else; then the person's own cards and P0 to P3
 *  labels; then the kind of card; waiting adds a little each day, up to a limit, so nothing is left for ever. */
export function scoreOf(x: ScoreInput): Score {
  const kind = kindOf(x.isPr, x.labels);
  const base = kind === "decision" ? 190 : x.group === "ready" ? 150 : kind === "human" ? 130 : x.group === "fix" ? 100 : x.isPr ? 40 : 0;
  const priority = Object.keys(PRIORITY).find((p) => x.labels.some((l) => l.toUpperCase() === p)) ?? "";
  const opened = Date.parse(x.createdAt ?? "");
  const days = Number.isFinite(opened) ? Math.max(0, Math.floor((x.now - opened) / 86_400_000)) : 0;
  const small = x.group === "ready" && typeof x.lines === "number" && x.lines <= SMALL_LINES;
  const points = (x.urgent ? 1000 : 0) + (x.mine ? 200 : 0) + (PRIORITY[priority] ?? 0) + base + Math.min(AGE_MAX, days * AGE_PER_DAY) + (small ? 20 : 0);
  return { points, days, priority, small };
}

/** Why a card is near the front, in the page's language. Urgent and "your turn" already have their own tags. */
export function reasons(s: Score, t: Dict): string[] {
  return [...(s.priority ? [s.priority] : []), ...(s.days >= 7 ? [t.whyDays(s.days)] : []), ...(s.small ? [t.whySmall] : [])];
}
