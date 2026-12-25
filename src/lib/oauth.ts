// OAuth 2.1 for sente's MCP endpoint: the small, pure parts (metadata, checks, PKCE, token hashing), so they can be
// tested alone. sente is its own authorization server: a person signs in with GitHub as usual and allows one app.

export const ACCESS_SECONDS = 3600;          // an access token lives one hour
export const REFRESH_DAYS = 30;              // a connection not used for 30 days ends by itself
export const CODE_SECONDS = 120;
export const SCOPE = "cards:read";
export const MAX_REDIRECTS = 5;

const enc = new TextEncoder();
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A new random token: 32 bytes, base64url, with a prefix that says what it is (so a leaked one can be recognised). */
export function newToken(prefix: string): string {
  return prefix + b64u(crypto.getRandomValues(new Uint8Array(32)));
}

/** What is stored in place of a token. Tokens are long and random, so a plain SHA-256 is enough. */
export async function hashToken(token: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** PKCE S256: base64url(SHA-256(verifier)) must equal the challenge sent at the start. */
export async function pkceOk(verifier: string, challenge: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
  return b64u(d) === challenge;
}

export const challengeOk = (c: unknown): c is string => typeof c === "string" && /^[A-Za-z0-9_-]{43}$/.test(c);

/** A redirect address an app may register: https anywhere, or http only back to the same computer (for apps such
 *  as Claude Code that listen on a local port). No fragments, no user names, nothing else. */
export function redirectOk(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 500) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

/** The name an app gave itself, made safe to keep and show: no control characters, at most 80 characters. */
export function clientName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim() : "";
  return s.slice(0, 80) || "Unnamed app";
}

export const resourceOf = (origin: string) => `${origin}/mcp`;

/** RFC 9728: where the MCP endpoint's tokens come from. */
export const protectedResource = (origin: string) => ({
  resource: resourceOf(origin),
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "sente",
});

/** RFC 8414: how to get a token. */
export const authServer = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  scopes_supported: [SCOPE],
  authorization_response_iss_parameter_supported: true,
});

/** The address to send the person back to, with the answer for the app. */
export function backTo(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") u.searchParams.set(k, v);
  return u.toString();
}

/** A form token for sente's own pages: binds a form to the signed-in person and what the form is about. */
export async function formToken(secret: string, ...parts: (string | number)[]): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(["form", ...parts].join("\n")))));
}

/** Compares two strings in time that does not depend on where they differ. */
export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
