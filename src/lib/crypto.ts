// HMAC helpers on Web Crypto (works in Workers and in Node 22).

const enc = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));

/** Checks GitHub's `X-Hub-Signature-256` header against the raw body (constant time via subtle.verify). */
export async function verifyWebhook(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const sig = fromHex(header.slice(7));
  if (!sig) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), sig, enc.encode(body));
}

/** iat: when it was signed, in milliseconds. Cookies signed before it was added have none. */
export type Session = { uid: number; login: string; exp: number; iat?: number };

/** A signed cookie value: base64url(JSON) + "." + hex(HMAC). Holds no GitHub token. */
export async function signSession(secret: string, s: Session): Promise<string> {
  const payload = b64u(JSON.stringify(s));
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(payload));
  return `${payload}.${toHex(mac)}`;
}

/** Returns the session if the signature is valid and it has not expired. */
export async function readSession(secret: string, value: string | null, now = Date.now()): Promise<Session | null> {
  if (!secret || !value) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = value.slice(0, dot);
  const sig = fromHex(value.slice(dot + 1));
  if (!sig) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sig, enc.encode(payload));
  if (!ok) return null;
  try {
    const s = JSON.parse(unb64u(payload)) as Session;
    if (typeof s.uid !== "number" || typeof s.login !== "string" || typeof s.exp !== "number") return null;
    return s.exp > now ? s : null;
  } catch {
    return null;
  }
}
