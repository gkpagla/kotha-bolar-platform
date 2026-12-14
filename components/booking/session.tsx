'use client';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import type { IAgoraRTCClient, ILocalTrack, ILocalAudioTrack } from 'agora-rtc-sdk-ng';
import { supabase } from '@/lib/supabase';
import { startVoiceRoute, type VoiceRoute, type VoiceRouteControl } from '@/lib/call-audio-route';
import { bookingApi } from '@/lib/booking/api';
import type { Booking } from '@/lib/booking/types';

export function BookingSession({booking:b,now,peerName='সেশনের সঙ্গী'}:{booking:Booking;now:number;peerName?:string}) {
  const remote = useRef<HTMLDivElement>(null);
  const localPreview = useRef<HTMLDivElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const voiceRoute = useRef<VoiceRouteControl | null>(null);
  const [route,setRoute] = useState<VoiceRoute | null>(null);
  const [soundBlocked,setSoundBlocked] = useState(false);
  const cleanup = useRef(()=>{});
  const microphone = useRef<ILocalAudioTrack | null>(null);
  const joining = useRef(false);
  const [phase,setPhase] = useState<'idle'|'joining'|'waiting'|'connected'|'error'|'ended'>('idle');
  const [muted,setMuted] = useState(false);
  const [confirmEnd,setConfirmEnd] = useState(false);
  const [ending,setEnding] = useState(false);
  const [connectedAt,setConnectedAt] = useState<number | null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const fullScreen=busy || phase==='error';
  useEffect(()=>{
    if(!fullScreen) return;
    const previous=document.body.style.overflow;
    document.body.style.overflow='hidden';
    return ()=>{document.body.style.overflow=previous;};
  },[fullScreen]);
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
    if(joining.current) return;
    joining.current=true;
    setMuted(false);
    setConnectedAt(null);
    setConfirmEnd(false);
    setPhase('joining');
    setBusy(true);
    setMessage('সংযোগ হচ্ছে…');
    let closed=false;
    let heartbeat: number | undefined;
    let sending=false;
    let client: IAgoraRTCClient | undefined;
    const tracks:ILocalTrack[]=[];
    const close=()=>{
      closed=true;
      joining.current=false;
      microphone.current=null;
      window.clearInterval(heartbeat);
      voiceRoute.current?.dispose();
      voiceRoute.current=null;
      setRoute(null);
      if(remoteAudio.current){remoteAudio.current.pause();remoteAudio.current.srcObject=null;}
      tracks.forEach(t=>t.close());
      client?.removeAllListeners();
      void client?.leave();
      setBusy(false);
    };
    cleanup.current=close;
    const fail=()=>{
      if(closed) return;
      close();
      setPhase('error');
      setConnectedAt(null);
      setMessage('সংযোগ করা যায়নি। ইন্টারনেট ও মাইকের অনুমতি দেখে আবার চেষ্টা করুন।');
    };
    try {
      const Agora=(await import('agora-rtc-sdk-ng')).default;
      const c=client=Agora.createClient({mode:'rtc',codec:'vp8'});
      const auth=await credentials();
      if(closed) return;
      microphone.current=await Agora.createMicrophoneAudioTrack();
      tracks.push(microphone.current);
      if(closed) return close();
      if(b.mode==='video'){
        const camera=await Agora.createCameraVideoTrack();
        tracks.push(camera);
        if(localPreview.current) camera.play(localPreview.current);
      }
      if(closed) return close();
      c.on('user-published',async(user,type)=>{
        if(type==='datachannel'||closed) return;
        try {
          await c.subscribe(user,type);
          if(closed) return;
          if(type==='video' && remote.current) user.videoTrack?.play(remote.current);
          if(type==='audio'){
            const audio=remoteAudio.current;
            const track=user.audioTrack?.getMediaStreamTrack();
            if(audio && track){
              audio.srcObject=new MediaStream([track]);
              if(b.mode==='audio'){
                voiceRoute.current?.dispose();
                voiceRoute.current=startVoiceRoute(audio,setRoute);
              }
              try {await audio.play();setSoundBlocked(false);} catch {setSoundBlocked(true);}
            }
            const result=await bookingApi.markConnected(b.id);
            if(!result.ok) return fail();
            setPhase('connected');
            setConnectedAt(t=>t??Date.now());
            setMessage('আপনারা সংযুক্ত আছেন');
            window.dispatchEvent(new Event('booking:changed'));
          }
        } catch {fail();}
      });
      c.on('token-privilege-will-expire',()=>void credentials().then(a=>c.renewToken(a.token)).catch(fail));
      c.on('user-left',()=>{
        if(closed) return;
        setPhase('waiting');
        setConnectedAt(null);
        setMessage('অপর পক্ষ বিচ্ছিন্ন হয়েছেন। পুনরায় যোগ দেওয়ার অপেক্ষায়…');
      });
      c.on('user-unpublished',(_,type)=>{
        if(type==='audio' && !closed){
          setPhase('waiting');
          setConnectedAt(null);
          setMessage('অপর পক্ষের অডিও সংযোগের অপেক্ষায়…');
        }
      });
      await c.join(auth.appId,auth.channel,auth.token,auth.uid);
      if(closed) return close();
      await c.publish(tracks);
      setPhase(p=>p==='connected'?p:'waiting');
      setMessage(m=>m==='আপনারা সংযুক্ত আছেন'?m:'অপর পক্ষের সংযোগের অপেক্ষায়…');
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
  const clock=(seconds:number)=>{
    const n=Math.max(0,Math.floor(seconds));
    return new Intl.NumberFormat('bn-BD',{minimumIntegerDigits:2,useGrouping:false}).format(Math.floor(n/60))+':'+
      new Intl.NumberFormat('bn-BD',{minimumIntegerDigits:2,useGrouping:false}).format(n%60);
  };
  async function end(){
    if(ending) return;
    setEnding(true);
    try{
      const result=await bookingApi.endSession(b.id);
      if(!result.ok){setMessage(result.message);return;}
      cleanup.current();
      setPhase('ended');
      setMessage('সেশন শেষ হয়েছে। হিসাব আপডেট হচ্ছে।');
      window.dispatchEvent(new Event('booking:changed'));
    }catch{setMessage('সেশন শেষ করা যায়নি। আবার চেষ্টা করুন।');}
    finally{setEnding(false);setConfirmEnd(false);}
  }
  const screen=<section role={fullScreen?'dialog':undefined} aria-modal={fullScreen?true:undefined} aria-label="সেশন নিয়ন্ত্রণ" className={fullScreen?'fixed inset-0 z-[100] flex h-[100dvh] flex-col overflow-y-auto bg-[#062C30] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-white':'my-3 overflow-hidden rounded-2xl bg-slate-900 p-4 text-white'}>
    {fullScreen && <header className="mb-5"><p className="text-sm text-teal-200">{b.mode==='video'?'ভিডিও সেশন':'অডিও সেশন'} · আগাম বুকিং</p><h1 className="mt-1 text-2xl font-bold">{peerName}</h1></header>}
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-sm">
        <span className={'h-2 w-2 rounded-full '+(phase==='connected'?'bg-emerald-400':phase==='error'?'bg-rose-400':'bg-amber-300')}/>
        {phase==='connected'?'কথা চলছে':phase==='joining'?'সংযোগ হচ্ছে':phase==='waiting'?'অপেক্ষা চলছে':phase==='ended'?'শেষ হয়েছে':phase==='error'?'সংযোগে সমস্যা':'যোগ দেওয়ার জন্য প্রস্তুত'}
      </span>
      <div className="text-right"><span className="block text-xs text-slate-300">বুকিংয়ের বাকি সময়</span><strong className="text-xl tabular-nums">{clock((Date.parse(b.endAt)-now)/1000)}</strong></div>
    </div>
    <audio ref={remoteAudio} autoPlay playsInline/>
    {fullScreen && b.mode==='audio' && <div className="flex min-h-40 flex-1 flex-col items-center justify-center py-6">
      <div className="flex h-28 w-28 items-center justify-center rounded-full border-4 border-teal-400/30 bg-teal-700 text-5xl font-bold">{peerName.charAt(0)}</div>
      <p className="mt-4 text-xl font-semibold">{peerName}</p>
    </div>}
    <div className={b.mode==='video' && busy?'relative mt-4 min-h-56 flex-1 overflow-hidden rounded-2xl bg-black':''}>
      <div ref={remote} className={b.mode==='video' && busy?'h-full min-h-56 w-full':''}/>
      <div ref={localPreview} className={b.mode==='video' && busy?'absolute bottom-3 right-3 h-32 w-24 overflow-hidden rounded-xl border border-white/40 bg-slate-800':''} aria-label="নিজের ভিডিও"/>
    </div>
    <p role="status" aria-live="polite" className="mt-4 text-sm">{message || 'মাইকের অনুমতি দিয়ে সেশনে যোগ দিন।'}</p>
    {connectedAt!==null && phase==='connected' && <p className="mt-1 text-xs text-emerald-200">এই সংযোগে কথা হচ্ছে {clock((now-connectedAt)/1000)}</p>}
    {soundBlocked && busy && <button type="button" className="mt-3 min-h-12 w-full rounded-xl bg-white p-3 text-slate-900" onClick={async()=>{
      try{await remoteAudio.current?.play();setSoundBlocked(false);}catch{setMessage('শব্দ চালু করতে ব্রাউজারের অডিও অনুমতি দেখুন।');}
    }}>শব্দ চালু করুন</button>}
    {b.mode==='audio' && busy && route?.canToggle && <button type="button" aria-pressed={route.speakerOn} disabled={route.switching} className="mt-3 min-h-12 w-full rounded-xl bg-slate-700 p-3" onClick={()=>void voiceRoute.current?.setSpeaker(!route.speakerOn)}>
      {route.switching?'পরিবর্তন হচ্ছে…':route.speakerOn?'স্পিকার বন্ধ করুন':'স্পিকার চালু করুন'}
    </button>}
    {b.mode==='audio' && busy && route && !route.canToggle && <p className="mt-3 text-xs text-slate-300">এই ব্রাউজারে ফোনের অডিও আউটপুট ব্যবহার হবে। ব্যক্তিগতভাবে শুনতে ইয়ারফোন ব্যবহার করুন।</p>}
    {busy && <div className="mt-4 grid grid-cols-2 gap-3">
      <button type="button" aria-pressed={muted} disabled={!microphone.current} className="min-h-12 rounded-xl bg-slate-700 px-3 py-3 text-sm disabled:opacity-40" onClick={()=>{
        const next=!muted;
        microphone.current?.setVolume(next?0:100);
        setMuted(next);
      }}>{muted?'মাইক চালু করুন':'মাইক বন্ধ করুন'}</button>
      <button type="button" className="min-h-12 rounded-xl bg-red-600 px-3 py-3 text-sm" onClick={()=>setConfirmEnd(true)}>সেশন শেষ করুন</button>
    </div>}
    {!busy && phase!=='ended' && <button type="button" className="mt-4 min-h-12 w-full rounded-xl bg-teal-600 px-4 py-3 font-semibold" onClick={join}>
      {phase==='error'?'আবার সংযোগ করুন':'সেশনে যোগ দিন'}
    </button>}
    {confirmEnd && <div className="mt-3 rounded-xl border border-slate-600 p-3">
      <p className="text-sm">সেশন শেষ করতে চান?</p>
      <p className="mt-1 text-xs text-slate-300">নির্ধারিত বাতিল ও রিফান্ডের নিয়ম প্রযোজ্য হবে।</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={ending} onClick={end} className="min-h-11 flex-1 rounded-lg bg-red-600 p-2 text-sm disabled:opacity-50">{ending?'শেষ করা হচ্ছে…':'হ্যাঁ, শেষ করুন'}</button>
        <button type="button" disabled={ending} onClick={()=>setConfirmEnd(false)} className="min-h-11 flex-1 rounded-lg bg-slate-700 p-2 text-sm">ফিরে যান</button>
      </div>
    </div>}
    {fullScreen && !busy && <button type="button" className="mt-3 min-h-12 rounded-xl bg-white/10 p-3" onClick={()=>setPhase('idle')}>বুকিংয়ে ফিরে যান</button>}
    <p className="mt-3 text-xs leading-5 text-slate-300">সংযোগের জন্য অপেক্ষা করলেও বুকিংয়ের শেষ সময় অপরিবর্তিত থাকে।</p>
  </section>;
  return fullScreen && typeof document!=='undefined'?createPortal(screen,document.body):screen;
}
