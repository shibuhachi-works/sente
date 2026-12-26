// The description of one PR or issue, cut down to what the page shows. It is handed over as plain text: the page
// never draws the HTML or Markdown in it, and nothing here is saved.

export type Body = { text: string; cut: boolean };

export const BODY_MAX = 20_000; // characters

/** Without `<!-- -->` comments, which GitHub does not show either. One that is never closed is left as it is, so no
 *  words go missing. */
function dropComments(s: string): string {
  let out = "", at = 0;
  for (;;) {
    const from = s.indexOf("<!--", at);
    const to = from < 0 ? -1 : s.indexOf("-->", from + 4);
    if (to < 0) return out + s.slice(at);
    out += s.slice(at, from);
    at = to + 3;
  }
}

export function trimBody(body: string | null | undefined): Body {
  const text = dropComments(String(body ?? "").replace(/\r\n?/g, "\n")).trim();
  if (text.length <= BODY_MAX) return { text, cut: false };
  // Not between the two halves of one character (emoji and some kanji take two).
  const half = /[\uD800-\uDBFF]/.test(text[BODY_MAX - 1]);
  return { text: text.slice(0, half ? BODY_MAX - 1 : BODY_MAX), cut: true };
}
