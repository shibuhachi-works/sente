// The languages sente speaks. To add one: copy lang/en.ts to a file named after its language tag, translate it, and
// add it to DICT below. The language menu, the choice from the browser and the type check follow from that list.

import { en } from "./lang/en.ts";
import { ja } from "./lang/ja.ts";

export type Dict = typeof en;
export type ErrorCode = keyof Dict["errors"];

export const DICT = { en, ja } satisfies Record<string, Dict>;
export type Lang = keyof typeof DICT;
export const LANGS = Object.keys(DICT) as Lang[];

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as string[]).includes(v);
}

/** The saved choice if there is one; otherwise the first supported language the browser asks for, most wanted first;
 *  otherwise English. A tag sente does not have falls back to a shorter one: pt-BR to pt. */
export function pickLang(saved: string | null, acceptLanguage: string | null): Lang {
  if (isLang(saved)) return saved;
  const asked = (acceptLanguage || "").split(",").map((part) => {
    const [tag, ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)?.[1]).find((x) => x !== undefined);
    return { tag: tag.trim(), q: q === undefined ? 1 : Number(q) };
  }).filter((x) => x.q > 0).sort((a, b) => b.q - a.q);
  for (const { tag } of asked) {
    for (let t = tag; t; t = t.includes("-") ? t.slice(0, t.lastIndexOf("-")) : "") {
      const hit = LANGS.find((l) => l.toLowerCase() === t);
      if (hit) return hit;
    }
  }
  return "en";
}
