'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type CallRole = 'caller' | 'listener';
type IncomingRequest = {
  id: string;
  caller_id: string;
  listener_id: string;
  media_type: 'audio' | 'video';
  created_at: string;
};

type CallPanelProps = {
  role: CallRole;
  userId: string;
  peerId?: string;
  peerName?: string;
  peerBusy?: boolean;
};

export default function CallPanel({ role, userId, peerId, peerName, peerBusy = false }: CallPanelProps) {
  const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'audio' | 'video'>('video');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [active, setActive] = useState(false);
  const [soundNeedsTap, setSoundNeedsTap] = useState(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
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
    audioSourceRef.current?.disconnect();
    audioSourceRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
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
        recipient_id: role === 'caller' ? peerId : incoming?.caller_id,
        signal_type: 'hangup', payload: {},
      }).then(() => undefined);
      await supabase.rpc('finish_call', { p_call_id: callId });
    } else if (requestId && role === 'caller') {
      await supabase.rpc('cancel_call_request', { p_request_id: requestId });
    }
    stopMedia();
    setCallId(null);
    setRequestId(null);
    setIncoming(null);
    setActive(false);
    setBusy(false);
    setStatus('');
  }, [callId, requestId, role, peerId, incoming?.caller_id, userId, stopMedia]);

  // Polling provides a fallback if realtime delivery is delayed or unavailable.
  useEffect(() => {
    if (role !== 'listener') return;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.from('call_requests')
        .select('id, caller_id, listener_id, media_type, created_at')
        .eq('listener_id', userId).eq('status', 'pending')
        .order('created_at', { ascending: true }).limit(1).maybeSingle();
      if (alive && data && !callId) setIncoming(data as IncomingRequest);
    };
    void load();
    const timer = setInterval(() => { void load(); }, 2500);
    return () => { alive = false; clearInterval(timer); };
  }, [role, userId, callId]);

  useEffect(() => {
    if (role !== 'caller' || !requestId || callId) return;
    let alive = true;
    const check = async () => {
      const { data: req } = await supabase.from('call_requests')
        .select('status').eq('id', requestId).maybeSingle();
      if (!alive || !req) return;
      if (req.status === 'rejected' || req.status === 'cancelled' || req.status === 'expired') {
        stopMedia();
        setStatus('কল রিকোয়েস্ট গ্রহণ করা হয়নি।');
        setRequestId(null);
        setBusy(false);
        return;
      }
      if (req.status === 'accepted') {
        const { data } = await supabase.from('calls')
          .select('id').eq('call_request_id', requestId).maybeSingle();
        if (alive && data) {
          setCallId(data.id);
          setActive(true);
          setStatus('কল সংযোগ হচ্ছে...');
        }
      }
    };
    void check();
    const timer = setInterval(() => { void check(); }, 1800);
    return () => { alive = false; clearInterval(timer); };
  }, [role, requestId, callId, stopMedia]);

  const prepareMedia = async (kind: 'audio' | 'video') => {
    try {
      const Context = window.AudioContext || (window as any).webkitAudioContext;
      if (Context) {
        const ctx: AudioContext = audioContextRef.current ?? new Context();
        audioContextRef.current = ctx;
        void ctx.resume().catch(() => undefined);
      }
    } catch { /* native audio fallback */ }
    if (localStreamRef.current) return;
    localStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' });
  };

  const startCall = async (kind: 'audio' | 'video') => {
    if (!peerId || busy) return;
    setBusy(true);
    setMediaType(kind);
    setStatus('কল রিকোয়েস্ট পাঠানো হচ্ছে...');
    try { await prepareMedia(kind); } catch { setBusy(false); setStatus('মাইক ও ক্যামেরার অনুমতি দিন।'); return; }
    const { data, error } = await supabase.rpc('request_call', {
      p_listener_id: peerId, p_media_type: kind,
    });
    if (error || !data) {
      stopMedia();
      setStatus(error?.message || 'রিকোয়েস্ট পাঠানো যায়নি।');
      setBusy(false);
      return;
    }
    setRequestId(data as string);
    setStatus('Listener-এর উত্তর অপেক্ষা করুন...');
  };

  const respond = async (accept: boolean) => {
    if (!incoming || busy) return;
    setBusy(true);
    if (!accept) {
      const { error } = await supabase.rpc('respond_call', {
        p_request_id: incoming.id, p_accept: false,
      });
      setIncoming(null);
      setBusy(false);
      setStatus(error ? 'রিকোয়েস্ট প্রত্যাখ্যান করা যায়নি।' : 'কল রিকোয়েস্ট প্রত্যাখ্যান করেছেন।');
      return;
    }
    try { await prepareMedia(incoming.media_type); } catch { setBusy(false); setStatus('মাইক ও ক্যামেরার অনুমতি দিন।'); return; }
    const { data, error } = await supabase.rpc('respond_call', {
      p_request_id: incoming.id, p_accept: true,
    });
    if (error || !data) {
      stopMedia();
      setStatus(error?.message || 'কল গ্রহণ করা যায়নি।');
      setBusy(false);
      return;
    }
    setMediaType(incoming.media_type);
    setCallId(data as string);
    setActive(true);
    setStatus('কল সংযোগ হচ্ছে...');
  };

  // Set up WebRTC and exchange SDP/ICE through participant-protected rows.
  useEffect(() => {
    if (!callId || !active) return;
    let disposed = false;
    const peerUserId = role === 'caller' ? peerId : incoming?.caller_id;
    if (!peerUserId) return;

    const setup = async () => {
      try {
        const stream = localStreamRef.current ?? await navigator.mediaDevices.getUserMedia({
          audio: true, video: mediaType === 'video',
        });
        if (disposed) { stream.getTracks().forEach(t => t.stop()); return; }
        localStreamRef.current = stream;
        setMuted(false); setCameraOff(false); setSoundNeedsTap(false);
        if (localVideoRef.current) { localVideoRef.current.srcObject = stream; void localVideoRef.current.play().catch(() => undefined); }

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
        if (disposed) return;
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;
        remoteStreamRef.current = new MediaStream();
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStreamRef.current;

        stream.getTracks().forEach(track => pc.addTrack(track, stream));
        pc.ontrack = event => {
          const remote = remoteStreamRef.current;
          if (!remote) return;
          if (!remote.getTracks().some(track => track.id === event.track.id)) {
            remote.addTrack(event.track);
          }
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = remote;
            remoteVideoRef.current.muted = true;
            void remoteVideoRef.current.play().catch(() => undefined);
          }
          if (event.track.kind === 'audio') {
            const ctx = audioContextRef.current;
            if (ctx && ctx.state === 'running') {
              audioSourceRef.current?.disconnect();
              audioSourceRef.current = ctx.createMediaStreamSource(new MediaStream([event.track]));
              audioSourceRef.current.connect(ctx.destination);
              setSoundNeedsTap(false);
            } else if (remoteAudioRef.current) {
              remoteAudioRef.current.srcObject = new MediaStream([event.track]);
              void remoteAudioRef.current.play().then(() => setSoundNeedsTap(false)).catch(() => setSoundNeedsTap(true));
            }
          }
        };
        pc.onicecandidate = event => {
          if (event.candidate) {
            void supabase.from('call_signals').insert({
              call_id: callId, sender_id: userId, recipient_id: peerUserId,
              signal_type: 'ice', payload: event.candidate.toJSON(),
            });
          }
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') setStatus('কল সংযুক্ত হয়েছে');
          if (pc.connectionState === 'failed') {
            void (async () => {
              await finish(true);
              setStatus('নেটওয়ার্ক সংযোগ ব্যর্থ। কলটি বন্ধ করা হয়েছে; আবার চেষ্টা করুন।');
            })();
          }
          if (pc.connectionState === 'disconnected') setStatus('সংযোগ বিচ্ছিন্ন হচ্ছে...');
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
            for (const candidate of pendingCandidates.current) await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(console.warn);
            pendingCandidates.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await supabase.from('call_signals').insert({
              call_id: callId, sender_id: userId, recipient_id: peerUserId,
              signal_type: 'answer', payload: { type: answer.type, sdp: answer.sdp },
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

        let signalQueue = Promise.resolve();
        const enqueue = (row: any) => { signalQueue = signalQueue.then(() => processSignal(row)).catch(error => { console.error('Signal processing failed', error); }); return signalQueue; };
        const channel = supabase.channel('call-signals-' + callId)
          .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'call_signals',
            filter: 'call_id=eq.' + callId,
          }, payload => { if (payload.new.recipient_id === userId) void enqueue(payload.new); })
          .subscribe();

        const pollSignals = async () => {
        if (disposed) return;
        const { data: oldSignals } = await supabase.from('call_signals')
          .select('id, signal_type, payload')
          .eq('call_id', callId).eq('recipient_id', userId)
          .order('created_at', { ascending: true });
        for (const row of oldSignals || []) await enqueue(row);
        };
        await pollSignals();
        const signalTimer = setInterval(() => { void pollSignals(); }, 1000);

        if (role === 'caller' && !offerStarted.current) {
          offerStarted.current = true;
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await supabase.from('call_signals').insert({
            call_id: callId, sender_id: userId, recipient_id: peerUserId,
            signal_type: 'offer', payload: { type: offer.type, sdp: offer.sdp },
          });
          setStatus('অপর পক্ষের সঙ্গে সংযোগ হচ্ছে...');
        }

        return () => { clearInterval(signalTimer); void supabase.removeChannel(channel); };
      } catch (error) {
        console.error('WebRTC setup failed:', error);
        await finish(true);
        setStatus(error instanceof Error ? error.message : 'মাইক্রোফোন/ক্যামেরা চালু করা যায়নি।');
        setActive(false);
      }
    };

    let cleanupChannel: (() => void) | undefined;
    void setup().then(cleanup => { if (disposed) cleanup?.(); else cleanupChannel = cleanup; });
    return () => {
      disposed = true;
      cleanupChannel?.();
      stopMedia();
    };
  }, [callId, active, role, peerId, incoming?.caller_id, mediaType, userId, finish, stopMedia]);

  const enableSound = async () => {
    const player = remoteAudioRef.current;
    const ctx = audioContextRef.current;
    const tracks = remoteStreamRef.current?.getAudioTracks() ?? [];
    if (ctx && tracks.length) {
      try { await ctx.resume(); if (ctx.state === 'running') { audioSourceRef.current?.disconnect(); audioSourceRef.current = ctx.createMediaStreamSource(new MediaStream(tracks)); audioSourceRef.current.connect(ctx.destination); player?.pause(); setSoundNeedsTap(false); return; } } catch { /* native fallback */ }
    }
    if (player && tracks.length) player.srcObject = new MediaStream(tracks);
    if (!player) return;
    try {
      player.muted = false;
      await player.play();
      setSoundNeedsTap(false);
    } catch (error) {
      console.warn('Remote audio playback is still blocked:', error);
      setSoundNeedsTap(true);
    }
  };

  const openFullscreen = async (element: HTMLVideoElement | null) => {
    if (!element) return;
    try {
      if (document.fullscreenElement === element) {
        await document.exitFullscreen();
      } else if (element.requestFullscreen) {
        await element.requestFullscreen();
      } else {
        const legacy = element as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
        legacy.webkitEnterFullscreen?.();
      }
    } catch (error) {
      console.warn('Fullscreen request failed:', error);
    }
  };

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
    if (peerBusy) return <p className="mt-2 text-xs text-orange-600">Listener বর্তমানে অন্য কলে আছেন</p>;
    return (
      <div className="flex gap-2 mt-2">
        <button onClick={() => void startCall('audio')} disabled={busy}
          className="flex-1 rounded-lg bg-orange-50 text-orange-700 px-3 py-2 text-xs font-bold disabled:opacity-50">
          <span className="inline-flex items-center gap-1"><Phone size={14}/> Voice Call</span>
        </button>
        <button onClick={() => void startCall('video')} disabled={busy}
          className="flex-1 rounded-lg bg-rose-50 text-rose-700 px-3 py-2 text-xs font-bold disabled:opacity-50">
          <span className="inline-flex items-center gap-1"><Video size={14}/> Video Call</span>
        </button>
        {status && <span className="text-xs text-red-600">{status}</span>}
      </div>
    );
  }

  return (
    <section className="mt-3 rounded-xl border bg-white p-3 space-y-3">
      {incoming && role === 'listener' && !callId && (
        <div>
          <p className="text-sm font-semibold">নতুন {incoming.media_type === 'video' ? 'ভিডিও' : 'ভয়েস'} কল</p>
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
              <div className="min-w-0">
                <p className="mb-1 text-xs text-gray-500">অপর পক্ষ</p>
                <video ref={remoteVideoRef} autoPlay muted playsInline
                  onDoubleClick={event => void openFullscreen(event.currentTarget)}
                  className="w-full aspect-video rounded-lg bg-black object-cover"/>
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-xs text-gray-500">আপনার ভিডিও</p>
                <video ref={localVideoRef} autoPlay muted playsInline
                  onDoubleClick={event => void openFullscreen(event.currentTarget)}
                  className="w-full aspect-video rounded-lg bg-gray-900 object-cover"/>
              </div>
            </div>
          )}
          <audio ref={remoteAudioRef} autoPlay playsInline />
          {mediaType === 'audio' && (
            <video ref={localVideoRef} muted autoPlay playsInline className="hidden"/>
          )}
          {soundNeedsTap && (
            <button onClick={() => void enableSound()}
              className="w-full rounded-lg bg-blue-600 text-white py-2 text-sm font-semibold">
              <Mic size={16} className="inline mr-2"/> শব্দ চালু করুন
            </button>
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
