// Independent Web Push delivery for Cloudflare Workers.
// Uses only Web Crypto and fetch (no node:crypto, no http/https, no Buffer).
// Implements VAPID (RFC 8292) with ES256 and message encryption with
// aes128gcm (RFC 8291 / RFC 8188). Redirects are refused, and no payload
// or endpoint is ever included in thrown error messages.

export type PushKeys = { p256dh: string; auth: string };
export type PushSubscriptionLike = { endpoint: string; keys: PushKeys };

export type PushSendOptions = {
  ttl: number;
  urgency: 'very-low' | 'low' | 'normal' | 'high';
  timeoutMs: number;
  subject: string;
  publicKey: string;   // base64url, 65 bytes uncompressed P-256 point
  privateKey: string;  // base64url, 32 bytes scalar
};

export class PushDeliveryError extends Error {
  readonly statusCode: number | null;
  readonly kind: 'expired' | 'rejected' | 'timeout' | 'network' | 'redirect' | 'invalid';
  constructor(kind: PushDeliveryError['kind'], statusCode: number | null, message: string) {
    super(message);
    this.name = 'PushDeliveryError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

const encoder = new TextEncoder();


export function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new PushDeliveryError('invalid', null, 'Invalid base64url');
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uint32Bytes(value: number): Uint8Array {
  const out = new Uint8Array(new ArrayBuffer(4));
  new DataView(out.buffer).setUint32(0, value, false);
  return out;
}

// Validates that the endpoint is an https URL with no explicit port or credentials.
export function assertPushEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new PushDeliveryError('invalid', null, 'Malformed endpoint');
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new PushDeliveryError('invalid', null, 'Unsupported endpoint');
  }
  return url;
}

async function importVapidPrivateKey(publicKey: string, privateKey: string): Promise<CryptoKey> {
  const pub = base64UrlToBytes(publicKey);
  const d = base64UrlToBytes(privateKey);
  if (pub.length !== 65 || pub[0] !== 0x04 || d.length !== 32) {
    throw new PushDeliveryError('invalid', null, 'Invalid VAPID key shape');
  }
  return crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: bytesToBase64Url(pub.slice(1, 33)),
      y: bytesToBase64Url(pub.slice(33, 65)),
      d: bytesToBase64Url(d),
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

// Builds the VAPID JWT for one push service origin. Expiry is capped at 12 hours.
export async function createVapidJwt(
  audience: string,
  subject: string,
  publicKey: string,
  privateKey: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToBase64Url(encoder.encode(JSON.stringify({
    aud: audience,
    exp: nowSeconds + 12 * 3600,
    sub: subject,
  })));
  const unsigned = `${header}.${claims}`;
  const key = await importVapidPrivateKey(publicKey, privateKey);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned));
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8);
  return new Uint8Array(bits);
}

// Encrypts one record with aes128gcm (RFC 8291). Returns the complete request body.
// The salt and ephemeral key are injectable so tests can check the output exactly.
export async function encryptPayload(
  plaintext: Uint8Array,
  uaPublic: Uint8Array,
  authSecret: Uint8Array,
  options: { salt?: Uint8Array; ephemeralPrivate?: CryptoKeyPair } = {},
): Promise<Uint8Array> {
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new PushDeliveryError('invalid', null, 'Invalid p256dh');
  if (authSecret.length < 16) throw new PushDeliveryError('invalid', null, 'Invalid auth secret');

  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ephemeral = options.ephemeralPrivate ?? await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'],
  );
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256,
  ));

  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // Single record: plaintext followed by the final-record delimiter 0x02.
  const record = concat(plaintext, Uint8Array.of(0x02));
  const aesKey = await crypto.subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 }, aesKey, record as BufferSource,
  ));

  const recordSize = 4096;
  return concat(salt, uint32Bytes(recordSize), Uint8Array.of(asPublic.length), asPublic, ciphertext);
}

export type SendFn = (url: string, init: RequestInit) => Promise<Response>;

// Sends one Web Push message. Throws PushDeliveryError on any non-2xx response.
export async function sendWebPush(
  subscription: PushSubscriptionLike,
  payload: string,
  options: PushSendOptions,
  fetcher: SendFn = (url, init) => fetch(url, init),
  nowSeconds?: number,
): Promise<void> {
  const endpointUrl = assertPushEndpoint(subscription.endpoint);
  const uaPublic = base64UrlToBytes(subscription.keys.p256dh);
  const authSecret = base64UrlToBytes(subscription.keys.auth);
  const body = await encryptPayload(encoder.encode(payload), uaPublic, authSecret);
  const jwt = await createVapidJwt(
    endpointUrl.origin, options.subject, options.publicKey, options.privateKey, nowSeconds,
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let response: Response;
  try {
    response = await fetcher(subscription.endpoint, {
      method: 'POST',
      headers: {
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(body.length),
        TTL: String(options.ttl),
        Urgency: options.urgency,
        Authorization: `vapid t=${jwt}, k=${options.publicKey}`,
      },
      body: body as BufferSource,
      redirect: 'error',
      signal: controller.signal,
    });
  } catch (error) {
    // Do not expose the underlying message, which can contain the endpoint.
    const aborted = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
    if (aborted) throw new PushDeliveryError('timeout', null, 'Push request timed out');
    throw new PushDeliveryError('network', null, 'Push request failed');
  } finally {
    clearTimeout(timer);
  }

  // The body is never used; release it so the connection is not held open.
  response.body?.cancel().catch(() => undefined);

  if (response.status >= 300 && response.status < 400) {
    throw new PushDeliveryError('redirect', response.status, 'Redirect refused');
  }
  if (response.status === 404 || response.status === 410) {
    throw new PushDeliveryError('expired', response.status, 'Subscription expired');
  }
  if (!response.ok) {
    throw new PushDeliveryError('rejected', response.status, `Push rejected (${response.status})`);
  }
}
