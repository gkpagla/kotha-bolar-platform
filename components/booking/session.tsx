'use client';
import { useEffect, useRef, useState } from 'react';
import type { IAgoraRTCClient, ILocalTrack } from 'agora-rtc-sdk-ng';
import { supabase } from '@/lib/supabase';
import { bookingApi } from '@/lib/booking/api';
import type { Booking } from '@/lib/booking/types';

export function BookingSession({booking:b,now}:{booking:Booking;now:number}) {
  const remote = useRef<HTMLDivElement>(null);
  const cleanup = useRef(()=>{});
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const expired = now >= Date.parse(b.endAt);
  useEffect(()=>()=>cleanup.current(),[b.id,expired]);
  if (expired || now < Date.parse(b.startAt) || !b.guestArrived || b.listenerCheckInDelaySeconds === null) return null;
  async function credentials(){
    const {data:{session}} = await supabase.auth.getSession();
    const response = await fetch('/api/booking-token',{method:'POST',headers:{
      Authorization:'Bearer '+session?.access_token,'Content-Type':'application/json'
    },body:JSON.stringify({id:b.id})});
    if (!response.ok) throw Error();
    return response.json();
  }
  async function join(){
    setBusy(true);
    setMessage('সংযোগ হচ্ছে…');
    let closed=false;
    let heartbeat: number | undefined;
    let sending=false;
    let client: IAgoraRTCClient | undefined;
    const tracks:ILocalTrack[]=[];
    const close=()=>{
      closed=true;
      window.clearInterval(heartbeat);
      tracks.forEach(t=>t.close());
      client?.removeAllListeners();
      void client?.leave();
      setBusy(false);
    };
    cleanup.current=close;
    const fail=()=>{
      if(closed) return;
      close();
      setMessage('সংযোগ বিচ্ছিন্ন। আবার চেষ্টা করুন।');
    };
    try {
      const Agora=(await import('agora-rtc-sdk-ng')).default;
      const c=client=Agora.createClient({mode:'rtc',codec:'vp8'});
      const auth=await credentials();
      if(closed) return;
      tracks.push(await Agora.createMicrophoneAudioTrack());
      if(closed) return close();
      if(b.mode==='video') tracks.push(await Agora.createCameraVideoTrack());
      if(closed) return close();
      c.on('user-published',async(user,type)=>{
        if(type==='datachannel'||closed) return;
        try {
          await c.subscribe(user,type);
          if(closed) return;
          if(type==='video' && remote.current) user.videoTrack?.play(remote.current);
          if(type==='audio'){
            user.audioTrack?.play();
            const result=await bookingApi.markConnected(b.id);
            if(!result.ok) return fail();
            setMessage('সংযুক্ত');
            window.dispatchEvent(new Event('booking:changed'));
          }
        } catch {fail();}
      });
      c.on('token-privilege-will-expire',()=>void credentials().then(a=>c.renewToken(a.token)).catch(fail));
      c.on('user-left',fail);
      c.on('user-unpublished',(_,type)=>{if(type==='audio') fail();});
      await c.join(auth.appId,auth.channel,auth.token,auth.uid);
      if(closed) return close();
      await c.publish(tracks);
      if(closed) return close();
      heartbeat=window.setInterval(async()=>{
        if(closed || sending || c.connectionState!=='CONNECTED' ||
          !c.remoteUsers.some(u=>u.hasAudio && u.audioTrack)) return;
        sending=true;
        try {
          if(!(await bookingApi.markConnected(b.id)).ok) fail();
        } catch {fail();} finally {sending=false;}
      },3000);
    } catch {fail();}
  }
  return <div className="my-3 rounded-xl bg-slate-900 p-3 text-white">
    <div ref={remote} className={b.mode==='video' && busy?'aspect-video':''}/>
    <p role="status">{message}</p>
    <button type="button" className="w-full rounded-lg bg-teal-700 p-3" onClick={busy?async()=>{
      cleanup.current();
      const result=await bookingApi.endSession(b.id);
      setMessage(result.ok?'সেশন শেষ হয়েছে':result.message);
      window.dispatchEvent(new Event('booking:changed'));
    }:join}>{busy?'সেশন শেষ করুন':'সেশনে যোগ দিন'}</button>
  </div>;
}
