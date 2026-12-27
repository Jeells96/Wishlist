// Web Push for Cloudflare Workers, using only WebCrypto.
//   - VAPID (RFC 8292): an ES256 JWT proving this server is allowed to push.
//   - Payload encryption (RFC 8291, "aes128gcm" from RFC 8188).
// No dependencies, so it runs unchanged in Workers and in Node 20+.

const enc = new TextEncoder();

export function b64uToBytes(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64u(bytes) {
  let bin = "";
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hmac(keyBytes, data) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}

// HKDF with a single output block (all our outputs are <= 32 bytes).
async function hkdf(salt, ikm, info, length) {
  const prk = await hmac(salt, ikm);
  const okm = await hmac(prk, concat(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

// ---------------------------------------------------------------------------
// VAPID
// ---------------------------------------------------------------------------
let cachedSigningKey = null;
let cachedJwkText = null;

async function signingKey(privateJwk) {
  const text = typeof privateJwk === "string" ? privateJwk : JSON.stringify(privateJwk);
  if (cachedSigningKey && cachedJwkText === text) return cachedSigningKey;
  const jwk = JSON.parse(text);
  cachedSigningKey = await crypto.subtle.importKey(
    "jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );
  cachedJwkText = text;
  return cachedSigningKey;
}

export async function vapidJwt(audience, subject, privateJwk, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({
    aud: audience,
    exp: nowSeconds + 12 * 3600, // push services reject anything over 24h
    sub: subject
  })));
  const unsigned = `${header}.${claims}`;
  // WebCrypto ECDSA returns the raw r||s form that JWS ES256 expects.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(privateJwk), enc.encode(unsigned));
  return `${unsigned}.${bytesToB64u(new Uint8Array(sig))}`;
}

// ---------------------------------------------------------------------------
// Payload encryption (aes128gcm)
// ---------------------------------------------------------------------------
export async function encryptPayload(plaintext, p256dhB64u, authB64u) {
  const uaPublic = b64uToBytes(p256dhB64u);   // browser's public key, 65 bytes
  const authSecret = b64uToBytes(authB64u);    // 16 bytes
  if (uaPublic.length !== 65) throw new Error("bad p256dh key");
  if (authSecret.length !== 16) throw new Error("bad auth secret");

  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  // RFC 8291 section 3.4
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  // RFC 8188 section 2.2 / 2.3
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const data = typeof plaintext === "string" ? enc.encode(plaintext) : plaintext;
  const record = concat(data, new Uint8Array([2])); // 0x02 marks the final (only) record
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, record));

  const recordSize = 4096;
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

// ---------------------------------------------------------------------------
// Send one push. Returns the push service's HTTP status.
// 404 / 410 mean the subscription is gone and should be forgotten.
// ---------------------------------------------------------------------------
export async function sendPush(subscription, payload, vapid, { ttl = 86400, urgency = "normal" } = {}) {
  const endpoint = subscription.endpoint;
  const audience = new URL(endpoint).origin;
  const jwt = await vapidJwt(audience, vapid.subject, vapid.privateJwk);
  const body = await encryptPayload(
    typeof payload === "string" ? payload : JSON.stringify(payload),
    subscription.keys.p256dh, subscription.keys.auth
  );
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "TTL": String(ttl),
      "Urgency": urgency,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "Authorization": `vapid t=${jwt}, k=${vapid.publicKey}`
    },
    body
  });
  return res.status;
}
