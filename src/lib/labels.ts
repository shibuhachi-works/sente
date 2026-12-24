// Sorting a card is a GitHub label. GitHub is the source of truth; D1 only keeps a copy.
// `cc-` labels are separate from `on-hold`, which also stops workers in some setups.

export type Mark = "hold" | "wait" | "todo";

export const LABELS: Record<Exclude<Mark, "todo">, string> = {
  hold: "cc-hold", // will do some day, no date
  wait: "cc-wait", // waiting on someone else
};

/** Put on a card only when a person moved it to the other tab than the one sente would pick (see modeOf). */
export const MODE_LABELS = { judge: "cc-judge", work: "cc-work" } as const;

/** Every label sente itself puts on cards. */
export const OURS: readonly string[] = [...Object.values(LABELS), ...Object.values(MODE_LABELS)];

/** The mark a card has, from its labels. */
export function markOf(labels: readonly string[]): Mark {
  if (labels.includes(LABELS.hold)) return "hold";
  if (labels.includes(LABELS.wait)) return "wait";
  return "todo";
}

/** Labels to add and remove on GitHub to move a card to `next`. */
export function labelChanges(labels: readonly string[], next: Mark): { add: string[]; remove: string[] } {
  const ours = Object.values(LABELS);
  const want = next === "todo" ? [] : [LABELS[next]];
  return {
    add: want.filter((l) => !labels.includes(l)),
    remove: ours.filter((l) => labels.includes(l) && !want.includes(l)),
  };
}
