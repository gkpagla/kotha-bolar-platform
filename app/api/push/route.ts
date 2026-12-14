import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sendNotification, type PushSubscription } from 'web-push';

export const dynamic = 'force-dynamic';

function supportedEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-by3p.notify.windows.com'].includes(url.hostname);
  } catch { return false; }
}

export function GET() {
  return NextResponse.json({ publicKey: process.env.WEB_PUSH_PUBLIC_KEY ?? null });
}

export async function POST(request: NextRequest) {
  const webhook = process.env.WEB_PUSH_WEBHOOK_SECRET;
  const authorization = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + webhook);
  if (!webhook || authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const publicKey = process.env.WEB_PUSH_PUBLIC_KEY;
  const privateKey = process.env.WEB_PUSH_PRIVATE_KEY;
  if (!publicKey || !privateKey) return NextResponse.json({ error: 'Push unavailable' }, { status: 503 });
  const { kind, tag, devices } = await request.json();
  if (!['audio', 'video', 'chat'].includes(kind) || !Array.isArray(devices) || typeof tag !== 'string') {
    return NextResponse.json({ error: 'Invalid push' }, { status: 400 });
  }
  const payload = JSON.stringify({
    title: kind === 'chat' ? 'অপূর্নতা লাইভ চ্যাট' : kind === 'video' ? 'নতুন ভিডিও কল' : 'নতুন ভয়েস কল',
    body: kind === 'chat' ? 'আপনার জন্য নতুন বার্তা আছে।' : 'কল ধরতে এখানে চাপুন।',
    url: kind === 'chat' ? '/support' : '/home/b',
    tag,
  });
  const results = await Promise.allSettled(devices.slice(0, 5)
    .filter((device: PushSubscription) => typeof device?.endpoint === 'string' && supportedEndpoint(device.endpoint))
    .map((device: PushSubscription) => sendNotification(device, payload, {
      TTL: kind === 'chat' ? 3600 : 20,
      urgency: kind === 'chat' ? 'normal' : 'high',
      timeout: 4000,
      vapidDetails: { subject: 'https://opurnota-bd.vercel.app', publicKey, privateKey },
    })));
  return NextResponse.json({ delivered: results.filter((result) => result.status === 'fulfilled').length, attempted: results.length });
}
