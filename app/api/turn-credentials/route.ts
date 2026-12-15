import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  'https://vjtiidrjhlscirhwcufa.supabase.co';
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  'sb_publishable_gz4bCajzkBw8QlYd_4zf_A_cG8oUoIK';

export async function GET(request: NextRequest) {
  const authorization = request.headers.get('authorization');
  const accessToken = authorization?.replace(/^Bearer\s+/i, '');

  if (!accessToken) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const authClient = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);

  if (authError || !authData.user) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
  }

  const keyId = process.env.TURN_KEY_ID;
  const keySecret = process.env.TURN_KEY_API_TOKEN;

  if (!keyId || !keySecret) {
    return NextResponse.json({ error: 'TURN service is not configured' }, { status: 503 });
  }

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${keySecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 14400 }),
        cache: 'no-store',
      },
    );

    if (!response.ok) {
      return NextResponse.json({ error: 'TURN credentials unavailable' }, { status: 502 });
    }

    const result = await response.json();
    if (!Array.isArray(result.iceServers) || result.iceServers.length === 0) {
      return NextResponse.json({ error: 'Invalid TURN response' }, { status: 502 });
    }

    return NextResponse.json(
      { iceServers: result.iceServers },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch {
    return NextResponse.json({ error: 'TURN service request failed' }, { status: 502 });
  }
}
