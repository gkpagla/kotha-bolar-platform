import { timingSafeEqual } from 'node:crypto';
import {
  PushDeliveryError,
  sendWebPush,
  type PushSubscriptionLike,
  type SendFn,
} from './push-delivery';

export const ALLOWED_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'wns2-by3p.notify.windows.com',
] as const;

export const MAX_DEVICES = 5;
export const PUSH_TIMEOUT_MS = 4000;
export const VAPID_SUBJECT = 'https://opurnota.app';

export type PushKind = 'audio' | 'video' | 'chat';

export type PushRequestBody = {
  kind: PushKind;
  tag: string;
  devices: PushSubscriptionLike[];
};

export type DispatchEnv = {
  webhookSecret?: string;
  publicKey?: string;
  privateKey?: string;
};

export type DispatchResult =
  | { status: 401; body: { error: 'Unauthorized' } }
  | { status: 503; body: { error: 'Push unavailable' } }
  | { status: 400; body: { error: 'Invalid push' } }
  | { status: 200; body: { delivered: number; attempted: number; expired: number } };

// Constant-time comparison of the Authorization header against "Bearer <secret>".
export function isAuthorized(authorization: string | null, webhookSecret: string | undefined): boolean {
  if (!webhookSecret) return false;
  const given = Buffer.from(authorization ?? '');
  const expected = Buffer.from('Bearer ' + webhookSecret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Same allowlist as before: https, default port, no credentials, known push hosts only.
export function supportedEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      (ALLOWED_PUSH_HOSTS as readonly string[]).includes(url.hostname);
  } catch {
    return false;
  }
}

export function buildPayload(kind: PushKind, tag: string): string {
  return JSON.stringify({
    title: kind === 'chat' ? 'অপূর্নতা লাইভ চ্যাট' : kind === 'video' ? 'নতুন ভিডিও কল' : 'নতুন ভয়েস কল',
    body: kind === 'chat' ? 'আপনার জন্য নতুন বার্তা আছে।' : 'কল ধরতে এখানে চাপুন।',
    url: kind === 'chat' ? '/support' : '/home/b',
    tag,
  });
}

export function isValidBody(body: unknown): body is PushRequestBody {
  if (!body || typeof body !== 'object') return false;
  const candidate = body as Partial<PushRequestBody>;
  return typeof candidate.kind === 'string' &&
    ['audio', 'video', 'chat'].includes(candidate.kind) &&
    Array.isArray(candidate.devices) &&
    typeof candidate.tag === 'string';
}

export type Sender = (subscription: PushSubscriptionLike, payload: string, ttl: number, urgency: 'normal' | 'high') => Promise<void>;

// Full request handling with an injectable sender, so tests run without network access.
export async function dispatchPush(
  authorization: string | null,
  readBody: () => Promise<unknown>,
  env: DispatchEnv,
  makeSender: (keys: { publicKey: string; privateKey: string }) => Sender,
): Promise<DispatchResult> {
  // Auth and configuration are checked before the body is read, as before.
  if (!isAuthorized(authorization, env.webhookSecret)) {
    return { status: 401, body: { error: 'Unauthorized' } };
  }
  if (!env.publicKey || !env.privateKey) {
    return { status: 503, body: { error: 'Push unavailable' } };
  }
  const rawBody = await readBody().catch(() => null);
  if (!isValidBody(rawBody)) {
    return { status: 400, body: { error: 'Invalid push' } };
  }

  const payload = buildPayload(rawBody.kind, rawBody.tag);
  const ttl = rawBody.kind === 'chat' ? 3600 : 20;
  const urgency = rawBody.kind === 'chat' ? 'normal' : 'high';

  const eligible = rawBody.devices
    .slice(0, MAX_DEVICES)
    .filter((device): device is PushSubscriptionLike =>
      typeof device?.endpoint === 'string' &&
      supportedEndpoint(device.endpoint) &&
      typeof device.keys?.p256dh === 'string' &&
      typeof device.keys?.auth === 'string');

  // One failing device must not stop the others, so every send is settled independently.
  const send = makeSender({ publicKey: env.publicKey, privateKey: env.privateKey });
  const results = await Promise.allSettled(
    eligible.map((device) => send(device, payload, ttl, urgency)),
  );
  const delivered = results.filter((result) => result.status === 'fulfilled').length;
  const expired = results.filter((result) =>
    result.status === 'rejected' && result.reason instanceof PushDeliveryError && result.reason.kind === 'expired',
  ).length;

  return { status: 200, body: { delivered, attempted: results.length, expired } };
}

// Production sender bound to the Workers-compatible implementation.
export function makeWorkersSender(fetcher?: SendFn): (keys: { publicKey: string; privateKey: string }) => Sender {
  return ({ publicKey, privateKey }) => (subscription, payload, ttl, urgency) => sendWebPush(subscription, payload, {
    ttl,
    urgency,
    timeoutMs: PUSH_TIMEOUT_MS,
    subject: VAPID_SUBJECT,
    publicKey,
    privateKey,
  }, fetcher);
}
