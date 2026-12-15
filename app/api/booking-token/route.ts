import { createClient } from '@supabase/supabase-js';
import { RtcRole, RtcTokenBuilder } from 'agora-token';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const authorization = req.headers.get('authorization');
  const id = (await req.json().catch(() => null))?.id;
  if (!authorization?.startsWith('Bearer ') || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
    return new Response(null, {status:400});
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: {headers: {Authorization: authorization}}, auth: {persistSession:false}
  });
  const {data:{user}} = await db.auth.getUser(authorization.slice(7));
  if (!user) return new Response(null,{status:401});
  const {data:b} = await db.from('bookings').select('id,guest_id,listener_id,starts_at,ends_at,listener_checked_in_at,guest_joined_at')
    .eq('id',id).in('status',['waiting','running']).is('settled_at',null).is('end_reason',null).single();
  const uid = b?.guest_id === user.id ? 1 : b?.listener_id === user.id ? 2 : 0;
  if (!uid || !b?.listener_checked_in_at || !b.guest_joined_at || Date.parse(b.starts_at)>Date.now())
    return new Response(null,{status:403});
  const ttl = Math.min(1800,Math.floor((Date.parse(b.ends_at)-Date.now())/1000));
  if (ttl<1) return new Response(null,{status:403});
  const appId = process.env.AGORA_APP_ID;
  const cert = process.env.AGORA_APP_CERTIFICATE;
  if (!appId || !cert) return new Response(null,{status:503});
  const channel = 'booking-' + b.id;
  const token = RtcTokenBuilder.buildTokenWithUid(appId,cert,channel,uid,RtcRole.PUBLISHER,ttl,ttl);
  return NextResponse.json({appId,channel,uid,token},{headers:{'Cache-Control':'no-store'}});
}
