'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { taka } from '@/lib/money';

type CallRole = 'caller' | 'listener';
type IncomingRequest = {
  dispatch_id: string;
  caller_id: string;
  media: 'audio' | 'video';
};

type CallPanelProps = {
  role: CallRole;
  userId: string;
};

export default function CallPanel({ role, userId }: CallPanelProps) {
  const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [callId, setCallId] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'audio' | 'video'>('video');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [active, setActive] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteDescriptionReady = useRef(false);
  const pendingCandidates = useRef<RTCIceCandidateInit[]>([]);
  const handledSignals = useRef<Set<string>>(new Set());
  const offerStarted = useRef(false);

  const stopMedia = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach(track => track.stop());
    localStreamRef.current = null;
    remoteStreamRef.current?.getTracks().forEach(track => track.stop());
    remoteStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    remoteDescriptionReady.current = false;
    pendingCandidates.current = [];
    handledSignals.current.clear();
    offerStarted.current = false;
  }, []);

  const finish = useCallback(async (notify = true) => {
    if (callId && notify) {
      await supabase.from('call_signals').insert({
        call_id: callId, sender_id: userId,
        recipient_id: peerId,
        signal_type: 'hangup', payload: {},
      }).then(() => undefined);
      await supabase.rpc('cash_end_call', { p_id: callId });
    } else if (callId) {
      await supabase.rpc('cash_end_call', { p_id: callId });
    } else if (requestId && role === 'caller') {
      await supabase.rpc('cash_end_call', { p_id: requestId, p_connected: false });
    }
    stopMedia();
    setCallId(null);
    setPeerId(null);
    setRequestId(null);
    setIncoming(null);
    setActive(false);
    setBusy(false);
    setStatus('');
  }, [callId, requestId, role, peerId, userId, stopMedia]);

  useEffect(() => {
    if (role !== 'caller') return;
    const load = () => void supabase.from('cash_rates').select('media,customer_paisa').then(({ data }) => {
      if (data) setRates(Object.fromEntries(data.map(row => [row.media, row.customer_paisa])));
    });
    load();
    const channel = supabase.channel('cash-rates').on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'cash_rates',
    }, load).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [role]);

  useEffect(() => {
    if (role !== 'listener' || callId) return;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.rpc('cash_incoming');
      if (alive && Array.isArray(data)) setIncoming((data[0] as IncomingRequest | undefined) ?? null);
    };
    const refresh = () => void load();
    const channel = supabase.channel('cash-offers-' + userId).on('postgres_changes', {
      event: '*', schema: 'public', table: 'cash_offers', filter: 'listener_id=eq.' + userId,
    }, refresh).subscribe(refresh);
    refresh();
    const timer = setInterval(refresh, 2500);
    return () => { alive = false; clearInterval(timer); void supabase.removeChannel(channel); };
  }, [role, userId, callId]);

  useEffect(() => {
    if (role !== 'caller' || !requestId || callId) return;
    let alive = true;
    const check = async () => {
      const { data } = await supabase.from('cash_dispatches').select('state,expires_at,call_id,listener_id')
        .eq('id', requestId).maybeSingle();
      if (!alive || !data) return;
      if (data.state === 'connected' && data.call_id && data.listener_id) {
        setPeerId(data.listener_id);
        setCallId(data.call_id);
        setActive(true);
        setStatus('কল সংযোগ হচ্ছে…');
      } else if (data.state === 'closed' || Date.parse(data.expires_at) <= Date.now()) {
        if (data.state !== 'closed') void supabase.rpc('cash_end_call', { p_id: requestId, p_connected: false });
        setRequestId(null);
        setBusy(false);
        setStatus('কেউ কল গ্রহণ করেননি। আবার চেষ্টা করুন।');
      }
    };
    const refresh = () => void check();
    const channel = supabase.channel('cash-dispatch-' + requestId).on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'cash_dispatches', filter: 'id=eq.' + requestId,
    }, refresh).subscribe(refresh);
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => { alive = false; clearInterval(timer); void supabase.removeChannel(channel); };
  }, [role, requestId, callId]);

  const startCall = async (kind: 'audio' | 'video') => {
    if (busy || !rates[kind]) return;
    setBusy(true);
    setMediaType(kind);
    setStatus('কল রিকোয়েস্ট পাঠানো হচ্ছে…');
    const { data, error } = await supabase.rpc('cash_start_call', { p_media: kind, p_expected_paisa: rates[kind] });
    if (error || typeof data !== 'string') {
      if (error?.message.includes('rate changed')) {
        const { data: fresh } = await supabase.from('cash_rates').select('media,customer_paisa');
        if (fresh) setRates(Object.fromEntries(fresh.map(row => [row.media, row.customer_paisa])));
        setStatus('কলের দর বদলেছে। নতুন দর দেখে আবার চাপুন।');
        setBusy(false);
        return;
      }
      setStatus(error?.message.includes('Insufficient') ? 'ব্যালেন্স যথেষ্ট নয়।' : 'কল পাঠানো যায়নি। শ্রোতা উপলব্ধ হলে আবার চেষ্টা করুন।');
      setBusy(false);
      return;
    }
    setRequestId(data);
    setStatus('অনলাইন শ্রোতাদের কাছে রিকোয়েস্ট পাঠানো হয়েছে…');
  };

  const respond = async (accept: boolean) => {
    if (!incoming || busy) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('cash_answer_call', { p_dispatch: incoming.dispatch_id, p_accept: accept });
    setIncoming(null);
    if (accept && !error && typeof data === 'string') {
      setPeerId(incoming.caller_id);
      setMediaType(incoming.media);
      setCallId(data);
      setActive(true);
      setStatus('কল সংযোগ হচ্ছে…');
    } else {
      setBusy(false);
      setStatus(accept ? 'রিকোয়েস্টটি আর উপলব্ধ নেই।' : 'রিকোয়েস্ট বন্ধ করা হয়েছে।');
    }
  };

  // Set up WebRTC and exchange SDP/ICE through participant-protected rows.
  useEffect(() => {
    if (!callId || !active) return;
    let disposed = false;
    let meterTimer: ReturnType<typeof setInterval> | undefined;
    const peerUserId = peerId;
    if (!peerUserId) return;

    const setup = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true, video: mediaType === 'video',
        });
        if (disposed) { stream.getTracks().forEach(t => t.stop()); return; }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
        let turnAvailable = false;
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (accessToken) {
          try {
            const turnResponse = await fetch('/api/turn-credentials', {
              headers: { Authorization: `Bearer ${accessToken}` },
              cache: 'no-store',
            });
            if (turnResponse.ok) {
              const turnData = await turnResponse.json();
              if (Array.isArray(turnData.iceServers) && turnData.iceServers.length > 0) {
                iceServers = turnData.iceServers as RTCIceServer[];
                turnAvailable = true;
              }
            }
          } catch {
            // STUN fallback remains available when TURN cannot be reached.
          }
        }
        if (!turnAvailable) {
          setStatus('TURN সার্ভার সেটআপ হয়নি; কিছু মোবাইল নেটওয়ার্কে কল নাও লাগতে পারে।');
        }
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;
        remoteStreamRef.current = new MediaStream();
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStreamRef.current;
        if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStreamRef.current;
        stream.getTracks().forEach(track => pc.addTrack(track, stream));
        pc.ontrack = event => {
          event.streams[0]?.getTracks().forEach(track => {
            if (!remoteStreamRef.current?.getTracks().some(t => t.id === track.id)) {
              remoteStreamRef.current?.addTrack(track);
            }
          });
        };
        pc.onicecandidate = event => {
          if (event.candidate) {
            void supabase.from('call_signals').insert({
              call_id: callId, sender_id: userId, recipient_id: peerUserId,
              signal_type: 'ice', payload: event.candidate.toJSON(),
            });
          }
        };
        let budgetEndsAt: number | null = null;
        const connectDeadline = Date.now() + 45_000;
        let checkingBudget = false;
        let lastHeartbeat = 0;
        let ending = false;
        let disconnectedAt: number | null = null;
        const checkCallBudget = async () => {
          if (disposed || ending || checkingBudget) return;
          if ((budgetEndsAt === null && Date.now() >= connectDeadline) ||
              (budgetEndsAt !== null && Date.now() >= budgetEndsAt) ||
              (disconnectedAt !== null && Date.now() - disconnectedAt >= 8000)) {
            ending = true;
            stopMedia();
            await finish(true);
            return;
          }
          if (Date.now() - lastHeartbeat < 2500 || pc.connectionState !== 'connected' ||
              !remoteStreamRef.current?.getAudioTracks().length) return;
          checkingBudget = true;
          lastHeartbeat = Date.now();
          const { data } = await supabase.rpc('cash_confirm_call', { p_call: callId });
          if (!disposed && typeof data === 'string') {
            const time = Date.parse(data);
            if (Number.isFinite(time)) budgetEndsAt = time;
          }
          checkingBudget = false;
        };
        meterTimer = setInterval(() => void checkCallBudget(), 1000);
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            disconnectedAt = null;
            setStatus('কল সংযুক্ত হয়েছে');
            void checkCallBudget();
          }
          if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            disconnectedAt ??= Date.now();
            setStatus('সংযোগ বিচ্ছিন্ন হচ্ছে...');
          }
        };

        const processSignal = async (row: any) => {
          if (disposed || handledSignals.current.has(row.id)) return;
          handledSignals.current.add(row.id);
          const payload = row.payload || {};
          if (row.signal_type === 'hangup') {
            await finish(false);
            setStatus('অপর পক্ষ কল শেষ করেছেন।');
          } else if (row.signal_type === 'offer' && role === 'listener') {
            await pc.setRemoteDescription(new RTCSessionDescription(payload));
            remoteDescriptionReady.current = true;
            for (const candidate of pendingCandidates.current) await pc.addIceCandidate(new RTCIceCandidate(candidate));
            pendingCandidates.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await supabase.from('call_signals').insert({
              call_id: callId, sender_id: userId, recipient_id: peerUserId,
              signal_type: 'answer', payload: answer,
            });
          } else if (row.signal_type === 'answer' && role === 'caller' && !pc.currentRemoteDescription) {
            await pc.setRemoteDescription(new RTCSessionDescription(payload));
            remoteDescriptionReady.current = true;
            for (const candidate of pendingCandidates.current) await pc.addIceCandidate(new RTCIceCandidate(candidate));
            pendingCandidates.current = [];
          } else if (row.signal_type === 'ice') {
            if (remoteDescriptionReady.current) await pc.addIceCandidate(new RTCIceCandidate(payload));
            else pendingCandidates.current.push(payload);
          }
        };

        const channel = supabase.channel('call-signals-' + callId)
          .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'call_signals',
            filter: 'call_id=eq.' + callId,
          }, payload => { void processSignal(payload.new); })
          .subscribe();

        const { data: oldSignals } = await supabase.from('call_signals')
          .select('id, signal_type, payload')
          .eq('call_id', callId).eq('recipient_id', userId)
          .order('created_at', { ascending: true });
        for (const row of oldSignals || []) await processSignal(row);

        if (role === 'caller' && !offerStarted.current && !pc.currentRemoteDescription) {
          offerStarted.current = true;
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await supabase.from('call_signals').insert({
            call_id: callId, sender_id: userId, recipient_id: peerUserId,
            signal_type: 'offer', payload: offer,
          });
          setStatus('অপর পক্ষের সঙ্গে সংযোগ হচ্ছে...');
        }

        return () => { void supabase.removeChannel(channel); };
      } catch (error) {
        console.error('WebRTC setup failed:', error);
        setStatus(error instanceof Error ? error.message : 'মাইক্রোফোন/ক্যামেরা চালু করা যায়নি।');
        void finish(true);
      }
    };

    let cleanupChannel: (() => void) | undefined;
    void setup().then(cleanup => { cleanupChannel = cleanup; });
    return () => {
      disposed = true;
      if (meterTimer !== undefined) clearInterval(meterTimer);
      cleanupChannel?.();
      stopMedia();
    };
  }, [callId, active, role, peerId, mediaType, userId, finish, stopMedia]);

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach(track => { track.enabled = !next; });
    setMuted(next);
  };
  const toggleCamera = () => {
    const next = !cameraOff;
    localStreamRef.current?.getVideoTracks().forEach(track => { track.enabled = !next; });
    setCameraOff(next);
  };

  if (role === 'caller' && !requestId && !callId) {
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        <button onClick={() => void startCall('audio')} disabled={busy || !rates.audio}
          className="flex-1 rounded-lg bg-orange-50 text-orange-700 px-3 py-2 text-xs font-bold disabled:opacity-50">
          <span className="inline-flex items-center gap-1"><Phone size={14}/> ভয়েস কল{rates.audio ? ' · ' + taka(rates.audio) + '/মিনিট' : ''}</span>
        </button>
        <button onClick={() => void startCall('video')} disabled={busy || !rates.video}
          className="flex-1 rounded-lg bg-rose-50 text-rose-700 px-3 py-2 text-xs font-bold disabled:opacity-50">
          <span className="inline-flex items-center gap-1"><Video size={14}/> ভিডিও কল{rates.video ? ' · ' + taka(rates.video) + '/মিনিট' : ''}</span>
        </button>
        {status && <span className="w-full text-sm" role="status">{status}</span>}
      </div>
    );
  }

  return (
    <section className="mt-3 rounded-xl border bg-white p-3 space-y-3">
      {incoming && role === 'listener' && !callId && (
        <div>
          <p className="text-sm font-semibold">নতুন {incoming.media === 'video' ? 'ভিডিও' : 'ভয়েস'} কল</p>
          <div className="flex gap-2 mt-2">
            <button onClick={() => void respond(true)} disabled={busy}
              className="flex-1 rounded-lg bg-green-600 text-white py-2 text-sm font-bold">গ্রহণ</button>
            <button onClick={() => void respond(false)} disabled={busy}
              className="flex-1 rounded-lg bg-gray-200 text-gray-700 py-2 text-sm font-bold">বাতিল</button>
          </div>
        </div>
      )}
      <p className="text-sm font-medium">{status || 'কল প্রস্তুত হচ্ছে...'}</p>
      {active && (
        <>
          {mediaType === 'video' && (
            <div className="grid grid-cols-2 gap-2">
              <video ref={remoteVideoRef} autoPlay playsInline className="w-full aspect-video rounded-lg bg-black object-cover"/>
              <video ref={localVideoRef} autoPlay muted playsInline className="w-full aspect-video rounded-lg bg-gray-900 object-cover"/>
            </div>
          )}
          {mediaType === 'audio' && (
            <>
              <audio ref={remoteAudioRef} autoPlay />
              <video ref={localVideoRef} muted autoPlay playsInline className="hidden"/>
            </>
          )}
          <div className="flex gap-2">
            <button onClick={toggleMute} className="flex-1 rounded-lg bg-gray-100 py-2 text-sm">
              {muted ? <MicOff className="inline" size={16}/> : <Mic className="inline" size={16}/>} মাইক
            </button>
            {mediaType === 'video' && <button onClick={toggleCamera} className="flex-1 rounded-lg bg-gray-100 py-2 text-sm">
              {cameraOff ? <VideoOff className="inline" size={16}/> : <Video className="inline" size={16}/>} ক্যামেরা
            </button>}
            <button onClick={() => void finish(true)} className="flex-1 rounded-lg bg-red-600 text-white py-2 text-sm font-bold">
              <PhoneOff className="inline" size={16}/> শেষ
            </button>
          </div>
        </>
      )}
      {!active && requestId && (
        <button onClick={() => void finish(false)} className="w-full rounded-lg bg-gray-100 py-2 text-sm">রিকোয়েস্ট বাতিল</button>
      )}
    </section>
  );
}
