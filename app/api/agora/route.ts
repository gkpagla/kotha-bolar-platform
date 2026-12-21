import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { RtcRole, RtcTokenBuilder } from 'agora-token';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
const adminOrigin = 'https://opurnota-admin-gk-9811.vercel.app';
const adminOrigins = [adminOrigin, 'https://opurnota-admin-native.opurnota-bd.workers.dev'];
const hexId = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': adminOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

const corsHeaders = (origin: string) => ({
  ...headers, 'Access-Control-Allow-Origin': adminOrigins.includes(origin) ? origin : adminOrigin, Vary: 'Origin',
});

export function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request.headers.get('origin') ?? '') });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') ?? '';
  const respond = (data: object, status = 200) => NextResponse.json(data, { status, headers: corsHeaders(origin) });
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Authentication required' }, 401);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const secret = process.env.AGORA_CONFIG_KEY;
    if (!url || !anon || !secret || !/^[a-f0-9]{64}$/.test(secret)) {
      return respond({ error: 'Provider setup unavailable' }, 503);
    }
    const db = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const body = await request.json();
    const key = Buffer.from(secret, 'hex');
    if (body.action === 'settings' || body.action === 'save' || body.action === 'disable') {
      if (!adminOrigins.includes(origin)) return respond({ error: 'Forbidden' }, 403);
      let args: { p_disable?: boolean; p_app_id?: string; p_encrypted?: string } =
        body.action === 'disable' ? { p_disable: true } : {};
      if (body.action === 'save') {
        if (typeof body.appId !== 'string' || typeof body.certificate !== 'string'
          || !hexId.test(body.appId) || !hexId.test(body.certificate)) {
          return respond({ error: 'Invalid credentials format' }, 400);
        }
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(body.appId));
        const ciphertext = Buffer.concat([cipher.update(body.certificate), cipher.final()]);
        args = { p_app_id: body.appId, p_encrypted: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64') };
      }
      const result = await db.rpc('admin_agora_settings', args).maybeSingle();
      if (result.error) return respond({ error: 'Settings request failed' }, result.error.code === '42501' ? 403 : 500);
      return respond({ settings: result.data });
    }
    if (body.action !== 'token' || typeof body.callId !== 'string' || !uuid.test(body.callId)) {
      return respond({ error: 'Invalid request' }, 400);
    }
    const { data, error } = await db.rpc('call_agora_context', { p_call: body.callId }).single()
      .overrideTypes<{ app_id: string | null; encrypted_certificate: string | null; participant: number }>();
    if (error || !data) return respond({ error: 'Call unavailable' }, 403);
    if (!data.app_id) return respond({ provider: 'webrtc' });
    if (!data.encrypted_certificate) return respond({ error: 'Provider setup unavailable' }, 503);
    const encrypted = Buffer.from(data.encrypted_certificate, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
    decipher.setAAD(Buffer.from(data.app_id));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    const certificate = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString();
    const token = RtcTokenBuilder.buildTokenWithUid(
      data.app_id, certificate, body.callId, data.participant, RtcRole.PUBLISHER, 1800, 1800,
    );
    return respond({ provider: 'agora', appId: data.app_id, uid: data.participant, token });
  } catch {
    return respond({ error: 'Provider request failed' }, 500);
  }
}
