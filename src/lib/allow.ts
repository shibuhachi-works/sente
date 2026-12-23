// Who may use this sente. ALLOWED_LOGINS is an optional list of GitHub logins (commas, spaces or new lines between
// them, any case). Empty or unset: anyone with GitHub may sign in. Set: everyone else is refused at sign-in, an old
// session of theirs stops working, and their cards are no longer copied.

export function allowedLogins(raw: string | undefined): Set<string> | null {
  const list = (raw || "").split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? new Set(list) : null;
}

export function isAllowed(raw: string | undefined, login: string): boolean {
  const set = allowedLogins(raw);
  return !set || set.has(login.toLowerCase());
}

/** Lower-cased words from a setting, with commas, spaces or new lines between them. */
export function wordList(raw: string | undefined): string[] {
  return (raw || "").split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
}
