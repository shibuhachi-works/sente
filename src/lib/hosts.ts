// Code hosts a card can come from. Only GitHub is supported; the rest of sente keeps the host next to each card
// so another one can be added here, with its own allowed links, without reshaping the data.

export type Host = "github";

export const GITHUB: Host = "github";

const HOSTS: Record<Host, { item: RegExp }> = {
  // Links shown on a card must point at an issue or PR on the host itself, never anywhere else.
  github: { item: /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(issues|pull)\/[0-9]+$/ },
};

export function isHost(h: unknown): h is Host {
  return typeof h === "string" && Object.prototype.hasOwnProperty.call(HOSTS, h);
}

/** The link if it is an issue or PR link on that host; otherwise "" (unknown hosts allow nothing). */
export function safeUrl(host: string, u: string): string {
  return isHost(host) && HOSTS[host].item.test(u) ? u : "";
}
