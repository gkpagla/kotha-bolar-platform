import { createClient } from '@supabase/supabase-js';
import { RtcRole, RtcTokenBuilder } from 'agora-token';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
const adminOrigin = 'https://opurnota-admin-staging.opurnota-bd.workers.dev';
const adminOrigins = [adminOrigin, 'https://admin.opurnota.app'];
// AES-256-GCM through Web Crypto (Node's createCipheriv/setAAD is not reliable on Cloudflare Workers).
// Stored format stays iv(12) | tag(16) | ciphertext, with the App ID as additional data.
const gcmKey = (raw: Buffer, usage: 'encrypt' | 'decrypt') =>
  crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [usage]);

async function encryptCertificate(raw: Buffer, appId: string, certificate: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(appId), tagLength: 128 },
    await gcmKey(raw, 'encrypt'), new TextEncoder().encode(certificate),
  ));
  const tag = sealed.slice(sealed.length - 16);
  const ciphertext = sealed.slice(0, sealed.length - 16);
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

async function decryptCertificate(raw: Buffer, appId: string, stored: string): Promise<string> {
  const bytes = Buffer.from(stored, 'base64');
  const iv = bytes.subarray(0, 12);
  const tag = bytes.subarray(12, 28);
  const ciphertext = bytes.subarray(28);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(appId), tagLength: 128 },
    await gcmKey(raw, 'decrypt'), Buffer.concat([ciphertext, tag]),
  );
  return new TextDecoder().decode(plain);
}

const hexId = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': adminOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

export function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin') ?? '';
  return new NextResponse(null, { status: 204, headers: {
    ...headers, 'Access-Control-Allow-Origin': adminOrigins.includes(origin) ? origin : adminOrigin,
    Vary: 'Origin',
  } });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') ?? '';
  const respond = (data: object, status = 200) => NextResponse.json(data, { status, headers: {
    ...headers, 'Access-Control-Allow-Origin': adminOrigins.includes(origin) ? origin : adminOrigin,
    Vary: 'Origin',
  } });
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Authentication required' }, 401);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const secret = process.env.AGORA_CONFIG_KEY_V2 ?? process.env.AGORA_CONFIG_KEY;
    if (!url || !anon) {
      return respond({ error: 'Provider setup unavailable' }, 503);
    }
    const db = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const body = await request.json();
    const key = secret && /^[a-f0-9]{64}$/.test(secret) ? Buffer.from(secret, 'hex') : null;
    if (body.action === 'settings' || body.action === 'save' || body.action === 'disable') {
      if (!adminOrigins.includes(origin)) return respond({ error: 'Forbidden' }, 403);
      let args: { p_disable?: boolean; p_app_id?: string; p_encrypted?: string } =
        body.action === 'disable' ? { p_disable: true } : {};
      if (body.action === 'save') {
        if (!key) return respond({ error: 'Unavailable' }, 503);
        if (typeof body.appId !== 'string' || typeof body.certificate !== 'string'
          || !hexId.test(body.appId) || !hexId.test(body.certificate)) {
          return respond({ error: 'Invalid credentials format' }, 400);
        }
        args = { p_app_id: body.appId, p_encrypted: await encryptCertificate(key, body.appId, body.certificate) };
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
    let certificate: string;
    try {
      if (!key) throw new Error('Legacy configuration');
      certificate = await decryptCertificate(key, data.app_id, data.encrypted_certificate);
    } catch {
      const direct = process.env.AGORA_APP_CERTIFICATE;
      if (data.app_id !== process.env.AGORA_APP_ID || !direct || !hexId.test(direct)) {
        return respond({ error: 'Provider setup unavailable' }, 503);
      }
      certificate = direct;
    }
    const token = RtcTokenBuilder.buildTokenWithUid(
      data.app_id, certificate, body.callId, data.participant, RtcRole.PUBLISHER, 1800, 1800,
    );
    return respond({ provider: 'agora', appId: data.app_id, uid: data.participant, token });
  } catch {
    return respond({ error: 'Provider request failed' }, 500);
  }
}
