// Screenshots of the page on made-up cards, for the "before / after" table on a pull request.
// Usage: node scripts/shots.mjs <base url of a Worker running with PREVIEW=1> <output folder>
// Only the local Worker is reached: every other request (avatars, fonts, anything) is blocked, so nothing outside
// the made-up data can end up in a picture.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const [base, out] = process.argv.slice(2);
if (!base || !out) throw new Error("usage: node scripts/shots.mjs <base url> <output folder>");
// Playwright is installed outside the project (see .github/workflows/screenshots.yml), so it is not a dependency.
const require = createRequire(process.env.PLAYWRIGHT_DIR ? `${process.env.PLAYWRIGHT_DIR}/` : import.meta.url);
const { chromium } = require("playwright");

export const SHOTS = [
  { name: "desktop-ja-light", lang: "ja", theme: "light", width: 1200, height: 900 },
  { name: "desktop-ja-dark", lang: "ja", theme: "dark", width: 1200, height: 900 },
  { name: "mobile-ja-light", lang: "ja", theme: "light", width: 390, height: 844 },
];

mkdirSync(out, { recursive: true });
const origin = new URL(base).origin;
const browser = await chromium.launch();
try {
  for (const s of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 1, locale: s.lang });
    await ctx.addCookies([
      { name: "sente_lang", value: s.lang, url: origin },
      { name: "sente_theme", value: s.theme, url: origin },
    ]);
    await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
    const page = await ctx.newPage();
    await page.goto(base, { waitUntil: "networkidle" });
    await page.screenshot({ path: `${out}/${s.name}.png`, fullPage: true });
    await ctx.close();
  }
} finally {
  await browser.close();
}
