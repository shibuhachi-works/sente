// Saying no to a request. The status says what kind of no it is, the header names the reason for the page, which
// has the words for it in every language, and the body is for people reading logs or calling by hand.

import type { ErrorCode } from "./i18n.ts";

export const ERROR_HEADER = "x-sente-error";

export const refuse = (code: ErrorCode, status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", [ERROR_HEADER]: code } });
