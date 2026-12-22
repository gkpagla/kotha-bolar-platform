import { createClient } from '@supabase/supabase-js';
import { RtcRole, RtcTokenBuilder } from 'agora-token';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Agora token for ONE accepted support screen share or free admin call (admin uid 1, user uid 2, channel ss-<id>).
 * Separate from /api/agora (that route is unchanged). The database function screen_share_context decides who may
 * join and only while the share/call is open; the certificate is decrypted with the same key /api/agora uses.
 * Bearer-token auth, no cookies, so any origin may call it (the Android apps and the admin panel).
 */
const headers = {
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers });
}

async function decryptCertificate(raw: Buffer, appId: string, stored: string): Promise<string> {
  const bytes = Buffer.from(stored, 'base64');
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(appId), tagLength: 128 },
    key, Buffer.concat([bytes.subarray(28), bytes.subarray(12, 28)]),
  );
  return new TextDecoder().decode(plain);
}

export async function POST(request: NextRequest) {
  const respond = (data: object, status = 200) => NextResponse.json(data, { status, headers });
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Authentication required' }, 401);
    const body = (await request.json().catch(() => null)) as { shareId?: string } | null;
    if (!body || typeof body.shareId !== 'string' || !uuid.test(body.shareId)) return respond({ error: 'Invalid request' }, 400);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const secret = process.env.AGORA_CONFIG_KEY_V2 ?? process.env.AGORA_CONFIG_KEY;
    if (!url || !anon || !secret || !/^[a-f0-9]{64}$/.test(secret)) return respond({ error: 'unavailable' }, 503);
    const db = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data, error } = await db.rpc('screen_share_context', { p_id: body.shareId }).maybeSingle()
      .overrideTypes<{ app_id: string | null; encrypted_certificate: string | null; uid: number; channel: string }>();
    if (error || !data?.app_id || !data.encrypted_certificate) return respond({ error: 'unavailable' }, 403);
    const certificate = await decryptCertificate(Buffer.from(secret, 'hex'), data.app_id, data.encrypted_certificate);
    const token = RtcTokenBuilder.buildTokenWithUid(data.app_id, certificate, data.channel, data.uid, RtcRole.PUBLISHER, 1800, 1800);
    return respond({ appId: data.app_id, uid: data.uid, channel: data.channel, token });
  } catch {
    return respond({ error: 'failed' }, 500);
  }
}
