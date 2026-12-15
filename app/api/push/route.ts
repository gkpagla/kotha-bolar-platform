import { NextRequest, NextResponse } from 'next/server';
import { dispatchPush, makeWorkersSender } from '@/lib/push-dispatch';

export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ publicKey: process.env.WEB_PUSH_PUBLIC_KEY ?? null });
}

export async function POST(request: NextRequest) {
  const result = await dispatchPush(
    request.headers.get('authorization'),
    () => request.json(),
    {
      webhookSecret: process.env.WEB_PUSH_WEBHOOK_SECRET,
      publicKey: process.env.WEB_PUSH_PUBLIC_KEY,
      privateKey: process.env.WEB_PUSH_PRIVATE_KEY,
    },
    makeWorkersSender(),
  );
  return NextResponse.json(result.body, { status: result.status });
}
