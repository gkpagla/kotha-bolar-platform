'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { taka } from '@/lib/money';
import { useAuth } from '@/lib/auth-context';
import { captureCallMedia, loadCallIceServers } from '@/lib/call-media';
import { startVoiceRoute, type VoiceRoute, type VoiceRouteControl } from '@/lib/call-audio-route';
import { ringIncomingCall, unlockRingtone } from '@/lib/web-push';

type CallRole = 'caller' | 'listener';
type IncomingRequest = {
  dispatch_id: string;
  expires_at: string;
  caller_id: string;
  media: 'audio' | 'video';
};

type CallPanelProps = {
  role: CallRole;
  userId: string;
  onSettled?: () => void;
};

export default function CallPanel({ role, userId, onSettled }: CallPanelProps) {
  const { session } = useAuth();
  const sessionToken = useRef(session?.access_token);
  useEffect(() => { sessionToken.current = session?.access_token; }, [session?.access_token]);
  const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
  const [prepError, setPrepError] = useState<{ id: string; message: string } | null>(null);
  const incomingId = incoming?.dispatch_id;
  const incomingExpiry = incoming?.expires_at;
  useEffect(() => {
    if (!incomingId) return;
    const stop = ringIncomingCall();
    const timeout = setTimeout(() => setIncoming((current) => current?.dispatch_id === incomingId ? null : current),
      Math.max(0, Date.parse(incomingExpiry ?? '') - Date.now()));
    return () => {
      stop();
      clearTimeout(timeout);
      if ('serviceWorker' in navigator) void navigator.serviceWorker.getRegistration().then(async (worker) => {
        const notices = await worker?.getNotifications({ tag: incomingId });
        notices?.forEach((notice) => notice.close());
      }).catch(() => undefined);
    };
  }, [incomingId, incomingExpiry]);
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
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [soundOff, setSoundOff] = useState(false);
  const [remoteVideoReady, setRemoteVideoReady] = useState(false);
  const [freeRemaining, setFreeRemaining] = useState<number | null>(null);
  const [receipt, setReceipt] = useState('');
  const [route, setRoute] = useState<VoiceRoute | null>(null);
  const routeRef = useRef<VoiceRouteControl | null>(null);
  const finishing = useRef(false);
  const preparing = useRef(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeRef = useRef(true);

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
    routeRef.current?.dispose();
    routeRef.current = null;
    setRoute(null);
  }, []);

  const finish = useCallback(async (notify = true, message = '') => {
    if (finishing.current) return;
    finishing.current = true;
    stopMedia();
    setActive(false);
    setCallId(null);
    setPeerId(null);
    setRequestId(null);
    setIncoming(null);
    setMuted(false);
    setCameraOff(false);
    setSoundBlocked(false);
    setSoundOff(false);
    setRemoteVideoReady(false);
    setFreeRemaining(null);
    setStatus(message || 'কল শেষ হচ্ছে…');
    try {
      if (callId && notify && peerId) {
        await supabase.from('call_signals').insert({
          call_id: callId, sender_id: userId, recipient_id: peerId, signal_type: 'hangup', payload: {},
        }).abortSignal(AbortSignal.timeout(2000));
      }
      const id = callId ?? (role === 'caller' ? requestId : null);
      if (id) {
        const args = { p_id: id, p_connected: Boolean(callId) };
        let { error } = await supabase.rpc('cash_end_call', args).abortSignal(AbortSignal.timeout(4500));
        if (error) ({ error } = await supabase.rpc('cash_end_call', args).abortSignal(AbortSignal.timeout(4500)));
        if (error) throw error;
      }
      setStatus(message || 'কল শেষ হয়েছে।');
      void onSettled?.();
      if (callId) {
        const { data: settled } = await supabase.from('cash_dispatches')
          .select('id,paid_seconds').eq('call_id', callId).eq('state', 'closed')
          .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
        if (settled) {
          const kind = role === 'caller' ? 'charge' : 'earning';
          if (role === 'caller' && settled.paid_seconds === 0) {
            setReceipt('পেইড সময় ০ সেকেন্ড, চার্জ ৳০।');
          } else {
            const { data: entry, error } = await supabase.from('cash_ledger').select('paisa')
              .eq('source', settled.id).eq('user_id', userId).eq('kind', kind)
              .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
            if (!error) {
              const amount = taka(Math.abs(Number(entry?.paisa ?? 0)));
              setReceipt(role === 'caller'
                ? `পেইড সময় ${settled.paid_seconds} সেকেন্ড · চার্জ ${amount}`
                : `এই কলের আয় ${amount}`);
            }
          }
        }
      }
    } catch {
      setStatus('কল বন্ধ হয়েছে। সংযোগ ফিরলে ব্যালেন্স রিফ্রেশ করুন।');
    } finally {
      setBusy(false);
      finishing.current = false;
    }
  }, [callId, requestId, role, peerId, userId, stopMedia, onSettled]);

  useEffect(() => {
    activeRef.current = true;
    return () => { activeRef.current = false; stopMedia(); };
  }, [stopMedia]);

  useEffect(() => {
    if (!active) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [active]);

  const playRemoteSound = useCallback(async () => {
    if (!remoteAudioRef.current) return;
    try {
      await remoteAudioRef.current.play();
      setSoundBlocked(false);
    } catch {
      setSoundBlocked(true);
    }
  }, []);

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
        void finish(false, 'কেউ কল গ্রহণ করেননি। আবার চেষ্টা করুন।');
      }
    };
    const refresh = () => void check();
    const channel = supabase.channel('cash-dispatch-' + requestId).on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'cash_dispatches', filter: 'id=eq.' + requestId,
    }, refresh).subscribe(refresh);
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => { alive = false; clearInterval(timer); void supabase.removeChannel(channel); };
  }, [role, requestId, callId, finish]);

  const startCall = async (kind: 'audio' | 'video') => {
    if (busy || preparing.current || !rates[kind]) return;
    preparing.current = true;
    setBusy(true);
    setReceipt('');
    setMediaType(kind);
    setStatus('ক্যামেরা ও মাইক প্রস্তুত হচ্ছে…');
    try {
      const stream = await captureCallMedia(kind === 'video');
      if (!activeRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      setStatus('কল রিকোয়েস্ট পাঠানো হচ্ছে…');
      const { data, error } = await supabase.rpc('cash_start_call', { p_media: kind, p_expected_paisa: rates[kind] });
      if (error || typeof data !== 'string') {
        if (error?.message.includes('rate changed')) {
          const { data: fresh } = await supabase.from('cash_rates').select('media,customer_paisa');
          if (fresh) setRates(Object.fromEntries(fresh.map(row => [row.media, row.customer_paisa])));
          throw new Error('কলের দর বদলেছে। নতুন দর দেখে আবার চাপুন।');
        }
        throw new Error(error?.message.includes('Insufficient') ? 'ব্যালেন্স যথেষ্ট নয়।' : 'কল পাঠানো যায়নি। আবার চেষ্টা করুন।');
      }
      if (!activeRef.current) {
        await supabase.rpc('cash_end_call', { p_id: data, p_connected: false });
        return;
      }
      setRequestId(data);
      setStatus('অনলাইন শ্রোতাদের কাছে রিকোয়েস্ট পাঠানো হয়েছে…');
    } catch (error) {
      stopMedia();
      setBusy(false);
      setStatus(error instanceof Error ? error.message : 'কল শুরু হয়নি।');
    } finally {
      preparing.current = false;
    }
  };

  const respond = async (accept: boolean) => {
    if (!incoming || busy || preparing.current) return;
    const offer = incoming;
    preparing.current = true;
    setBusy(true);
    if (accept) {
      setReceipt('');
      setPrepError(null);
    }
    let reserved = false;
    const token = accept ? crypto.randomUUID() : null;
    try {
      if (accept) {
        const reservation = await supabase.rpc('cash_reserve_call_answer', { p_dispatch: offer.dispatch_id, p_token: token });
        if (reservation.error) throw new Error('কল গ্রহণ করা যায়নি। আবার চেষ্টা করুন।');
        if (reservation.data === 'held') throw new Error('অন্য একজন কলটি গ্রহণ করছেন। কলটি খোলা থাকলে আবার চেষ্টা করুন।');
        if (reservation.data !== 'reserved') {
          setIncoming((current) => current?.dispatch_id === offer.dispatch_id ? null : current);
          setBusy(false);
          setStatus(reservation.data === 'taken' ? 'অন্য একজন কলটি গ্রহণ করেছেন।' : 'রিকোয়েস্টটি আর উপলব্ধ নেই।');
          return;
        }
        reserved = true;
        if (!activeRef.current) return;
        setStatus('ক্যামেরা ও মাইক প্রস্তুত হচ্ছে…');
        const stream = await captureCallMedia(offer.media === 'video');
        if (!activeRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        localStreamRef.current = stream;
      }
      const { data, error } = accept
        ? await supabase.rpc('cash_confirm_call_answer', { p_dispatch: offer.dispatch_id, p_token: token })
        : await supabase.rpc('cash_answer_call', { p_dispatch: offer.dispatch_id, p_accept: false });
      setIncoming(null);
      if (accept && !error && typeof data === 'string') {
        if (!activeRef.current) {
          await supabase.rpc('cash_end_call', { p_id: data });
          return;
        }
        setPeerId(offer.caller_id);
        setMediaType(offer.media);
        setCallId(data);
        setActive(true);
        setStatus('কল সংযোগ হচ্ছে…');
      } else {
        stopMedia();
        setBusy(false);
        setStatus(accept ? 'রিকোয়েস্টটি আর উপলব্ধ নেই।' : 'রিকোয়েস্ট বন্ধ করা হয়েছে।');
      }
    } catch (error) {
      stopMedia();
      setBusy(false);
      const message = error instanceof Error ? error.message : 'কল গ্রহণ করা যায়নি।';
      setStatus(message);
      if (accept) setPrepError({ id: offer.dispatch_id, message });
    } finally {
      if (reserved) void supabase.rpc('cash_reserve_call_answer', { p_dispatch: offer.dispatch_id, p_token: token, p_release: true }).then(() => undefined, () => undefined);
      preparing.current = false;
    }
  };

  useEffect(() => {
    if (!callId || !active || !peerId) return;
    const controller = new AbortController();
    let signalTimer: ReturnType<typeof setInterval> | undefined;
    let meterTimer: ReturnType<typeof setInterval> | undefined;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let leaveAgora: (() => void) | undefined;
    const stopped = () => controller.signal.aborted || finishing.current;

    async function connect(call: string, peer: string) {
      try {
        const stream = localStreamRef.current;
        if (!stream) throw new Error('ক্যামেরা ও মাইক প্রস্তুত হয়নি।');
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          void localVideoRef.current.play().catch(() => undefined);
        }

        const getProvider = async () => {
          const response = await fetch('/api/agora', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken.current },
            body: JSON.stringify({ action: 'token', callId: call }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error('কলের সংযোগ সেটিংস পাওয়া যায়নি।');
          return response.json() as Promise<{ provider: 'webrtc' } | { provider: 'agora'; appId: string; uid: number; token: string }>;
        };
        const provider = await getProvider();
        if (stopped()) return;
        let pc: RTCPeerConnection | undefined;
        if (provider.provider === 'webrtc') {
          const servers = await loadCallIceServers(sessionToken.current, controller.signal);
          if (stopped()) return;
          try {
            pc = new RTCPeerConnection({ iceServers: servers });
          } catch {
            pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] });
          }
          pcRef.current = pc;
          stream.getTracks().forEach((track) => pc!.addTrack(track, stream));
        }
        const remote = new MediaStream();
        remoteStreamRef.current = remote;
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remote;
        if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remote;
        if (mediaType === 'audio' && remoteAudioRef.current) {
          routeRef.current?.dispose();
          routeRef.current = startVoiceRoute(remoteAudioRef.current, setRoute);
        }

        const send = async (type: string, payload: object) => {
          const { error } = await supabase.from('call_signals').insert({
            call_id: call, sender_id: userId, recipient_id: peer, signal_type: type, payload,
          }).abortSignal(AbortSignal.timeout(4000));
          if (error) throw error;
        };

        let stoppedByServer = false;
        let deadline: number | null = null;
        let checking = false;
        let heartbeat = 0;
        const setupDeadline = Date.now() + 35_000;
        let lostAt: number | null = null;
        let freeEnd: number | null = null;
        let agoraConnected = false;
        let agoraAudioSubscribed = false;
        let agoraVideoSubscribed = false;
        const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const meter = async () => {
          if (stopped() || checking || stoppedByServer) return;
          const now = Date.now();
          if (freeEnd !== null) setFreeRemaining(Math.max(0, Math.ceil((freeEnd - now) / 1000)));
          const timedOut = deadline !== null && now >= deadline;
          if ((deadline === null && now >= setupDeadline) || timedOut ||
              (lostAt !== null && now - lostAt >= 8000)) {
            stoppedByServer = true;
            await finish(true, timedOut ? 'কলের সময়সীমা শেষ হয়েছে'
              : deadline === null ? 'কল সংযুক্ত হয়নি। আবার চেষ্টা করুন' : 'সংযোগ বিচ্ছিন্ন হয়েছে');
            return;
          }
          const audioLive = agoraConnected && provider.provider === 'agora' && isIOS
            ? agoraAudioSubscribed
            : remote.getAudioTracks().some((track) => track.readyState === 'live' && !track.muted);
          const videoLive = mediaType !== 'video' || (agoraConnected && provider.provider === 'agora' && isIOS ? agoraVideoSubscribed : false) || remote.getVideoTracks().some((track) => track.readyState === 'live' && !track.muted);
          if (now - heartbeat < 2500 || !(pc?.connectionState === 'connected' || agoraConnected) || !audioLive || !videoLive) return;
          checking = true;
          heartbeat = now;
          try {
            const { data, error } = await supabase.rpc('cash_confirm_call', { p_call: call }).abortSignal(AbortSignal.timeout(4000));
            if (stopped()) return;
            if (error) {
              setStatus('কলের সংযোগ যাচাই হচ্ছে…');
            } else if (typeof data === 'string' && Number.isFinite(Date.parse(data))) {
              deadline = Date.parse(data);
              setStatus('কল সংযুক্ত হয়েছে');
            }
          } finally {
            checking = false;
          }
        };

        const receiveTrack = (track: MediaStreamTrack) => {
          if (!remote.getTrackById(track.id)) remote.addTrack(track);
          const arrived = () => {
            if (stopped()) return;
            if (track.kind === 'video') {
              setRemoteVideoReady(true);
              void remoteVideoRef.current?.play().catch(() => undefined);
            } else void playRemoteSound();
            void meter();
          };
          track.onunmute = arrived;
          if (!track.muted) arrived();
        };
        if (pc) {
        pc.ontrack = ({ track }) => receiveTrack(track);
        pc.onicecandidate = ({ candidate }) => {
          if (!candidate || stopped()) return;
          const write = () => send('ice', candidate.toJSON());
          void write().catch(async () => {
            if (!stopped()) await write().catch(() => undefined);
          });
        };
        pc.onconnectionstatechange = () => {
          if (stopped()) return;
          if (pc?.connectionState === 'connected') {
            lostAt = null;
            setStatus('অডিও ও ভিডিও সংযোগ যাচাই হচ্ছে…');
            void meter();
          } else if (pc?.connectionState === 'failed' || pc?.connectionState === 'disconnected') {
            lostAt ??= Date.now();
            setStatus('সংযোগ পুনরুদ্ধারের চেষ্টা হচ্ছে…');
          }
        };
        }
        meterTimer = setInterval(() => void meter(), 800);

        type Signal = { id: string; signal_type: string; payload: unknown };
        const seen = new Set<string>();
        const candidates: RTCIceCandidateInit[] = [];
        let chain = Promise.resolve();
        let pulling = false;
        let answer: RTCSessionDescriptionInit | undefined;
        let offerSent = false;
        const flushIce = async () => {
          if (!pc) return;
          for (const candidate of candidates.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => undefined);
          }
        };
        const applySignal = async (row: Signal) => {
          if (stopped() || seen.has(row.id)) return;
          if (row.signal_type === 'hangup') {
            seen.add(row.id);
            await finish(false, 'অপর পক্ষ কল শেষ করেছেন।');
            return;
          }
          if (!pc) return;
          if (row.signal_type === 'offer' && role === 'listener') {
            if (!answer) {
              if (!pc.remoteDescription) await pc.setRemoteDescription(row.payload as RTCSessionDescriptionInit);
              await flushIce();
              const description = await pc.createAnswer();
              await pc.setLocalDescription(description);
              answer = description;
            }
            await send('answer', answer);
          } else if (row.signal_type === 'answer' && role === 'caller') {
            if (!pc.remoteDescription) await pc.setRemoteDescription(row.payload as RTCSessionDescriptionInit);
            await flushIce();
          } else if (row.signal_type === 'ice') {
            const candidate = row.payload as RTCIceCandidateInit;
            if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => undefined);
            else candidates.push(candidate);
          }
          seen.add(row.id);
        };
        const enqueue = (row: Signal) => {
          chain = chain.then(() => applySignal(row)).catch(() => {
            if (!stopped()) setStatus('কলের সিগন্যাল আবার মিলিয়ে দেখা হচ্ছে…');
          });
        };
        const pull = async () => {
          if (stopped() || pulling) return;
          pulling = true;
          try {
            const [signals, dispatch] = await Promise.all([
              supabase.from('call_signals').select('id,signal_type,payload').eq('call_id', call)
                .eq('recipient_id', userId).order('created_at').order('id').limit(300).abortSignal(AbortSignal.timeout(3500)),
              supabase.from('cash_dispatches').select('state,media_at,free_seconds').eq('call_id', call).abortSignal(AbortSignal.timeout(3500)).maybeSingle(),
            ]);
            if (stopped()) return;
            if (dispatch.data?.state === 'closed') {
              await finish(false, 'কল শেষ হয়েছে।');
              return;
            }
            if (dispatch.data?.media_at && freeEnd === null) {
              freeEnd = Date.parse(dispatch.data.media_at) + dispatch.data.free_seconds * 1000;
              setFreeRemaining(Math.max(0, Math.ceil((freeEnd - Date.now()) / 1000)));
            }
            for (const row of signals.data ?? []) enqueue(row);
            if (pc && role === 'caller' && !offerSent) {
              if (!pc.localDescription) await pc.setLocalDescription(await pc.createOffer());
              if (!stopped() && pc.localDescription) {
                await send('offer', pc.localDescription.toJSON());
                offerSent = true;
              }
            }
          } catch {
            if (!stopped()) setStatus('সংযোগ ধীর। কলের অনুরোধ আবার পাঠানো হচ্ছে…');
          } finally {
            pulling = false;
          }
        };

        channel = supabase.channel('call-signals-' + call)
          .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'call_signals', filter: 'call_id=eq.' + call,
          }, (payload) => {
            if (payload.new.recipient_id === userId) enqueue(payload.new as Signal);
          })
          .on('postgres_changes', {
            event: 'UPDATE', schema: 'public', table: 'cash_dispatches', filter: 'call_id=eq.' + call,
          }, (payload) => {
            if (payload.new.state === 'closed' && !stopped()) void finish(false, 'কল শেষ হয়েছে।');
          })
          .subscribe((state) => { if (state === 'SUBSCRIBED') void pull(); });
        signalTimer = setInterval(() => void pull(), 1800);
        void pull();
        if (provider.provider === 'agora') {
          const { default: AgoraRTC } = await import('agora-rtc-sdk-ng');
          if (stopped()) return;
          const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
          const tracks = stream.getTracks().map((track) => track.kind === 'audio'
            ? AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: track })
            : AgoraRTC.createCustomVideoTrack({ mediaStreamTrack: track }));
          let subscribing = false;
          let retryTimer: ReturnType<typeof setInterval> | undefined;
          const remoteUid = provider.uid === 1 ? 2 : 1;
          leaveAgora = () => {
            clearInterval(retryTimer);
            client.removeAllListeners();
            tracks.forEach((track) => track.close());
            void client.leave().catch(() => undefined);
          };
          client.on('connection-state-change', (state, previous) => {
            agoraConnected = state === 'CONNECTED';
            if (agoraConnected) lostAt = null;
            else if (previous === 'CONNECTED') lostAt ??= Date.now();
          });
          const syncRemote = async () => {
            if (subscribing || stopped() || !agoraConnected) return;
            const user = client.remoteUsers.find((candidate) => candidate.uid === remoteUid);
            if (!user) return;
            subscribing = true;
            try {
              for (const kind of ['audio', 'video'] as const) {
                if (stopped() || !(kind === 'audio' ? user.hasAudio : user.hasVideo)) continue;
                const existing = remote.getTracks().find((track) => track.kind === kind);
                const current = (kind === 'audio' ? user.audioTrack : user.videoTrack)?.getMediaStreamTrack();
                if (existing && current?.id === existing.id && !existing.muted && existing.readyState === 'live') continue;
                try {
                  if (existing?.muted && current?.id === existing.id) await client.unsubscribe(user, kind);
                  await client.subscribe(user, kind);
                  const track = (kind === 'audio' ? user.audioTrack : user.videoTrack)?.getMediaStreamTrack();
                  if (!track || stopped() || !(kind === 'audio' ? user.hasAudio : user.hasVideo)) continue;
                  if (existing) remote.removeTrack(existing);
                  if (kind === 'audio') agoraAudioSubscribed = true; else agoraVideoSubscribed = true;
                  // iOS Safari keeps the remote MediaStreamTrack muted until Agora itself plays it.
                  if (isIOS && kind === 'audio') user.audioTrack?.play();
                  receiveTrack(track);
                  void meter();
                } catch {
                  // The peer can publish while this device is still joining.
                  // The next reconciliation retries whichever track is missing.
                }
              }
            } finally {
              subscribing = false;
            }
          };
          client.on('user-published', () => void syncRemote());
          client.on('user-unpublished', (user, kind) => {
            if (user.uid !== remoteUid) return;
            if (kind === 'audio') agoraAudioSubscribed = false; else agoraVideoSubscribed = false;
            remote.getTracks().filter((track) => track.kind === kind).forEach((track) => remote.removeTrack(track));
            if (kind === 'video') setRemoteVideoReady(false);
          });
          client.on('token-privilege-will-expire', () => {
            void getProvider().then((next) => {
              if (next.provider === 'agora' && !stopped()) return client.renewToken(next.token);
            }).catch(() => undefined);
          });
          await client.join(provider.appId, call, provider.token, provider.uid);
          if (stopped()) { leaveAgora(); return; }
          await client.publish(tracks);
          if (stopped()) return;
          retryTimer = setInterval(() => void syncRemote(), 2500);
          void syncRemote();
        }
      } catch (error) {
        if (!stopped()) void finish(true, error instanceof Error ? error.message : 'কল সংযুক্ত হয়নি।');
      }
    }

    void connect(callId, peerId);
    return () => {
      controller.abort();
      if (signalTimer !== undefined) clearInterval(signalTimer);
      if (meterTimer !== undefined) clearInterval(meterTimer);
      if (channel) void supabase.removeChannel(channel);
      leaveAgora?.();
      stopMedia();
    };
  }, [callId, active, role, peerId, mediaType, userId, finish, stopMedia, playRemoteSound]);

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach(track => { track.enabled = !next; });
    setMuted(next);
  };
  const toggleRemoteSound = () => {
    const next = !soundOff;
    if (remoteAudioRef.current) remoteAudioRef.current.muted = next;
    setSoundOff(next);
    if (!next) void playRemoteSound();
  };
  const toggleSpeaker = () => {
    if (route && !route.switching) void routeRef.current?.setSpeaker(!route.speakerOn);
  };
  const toggleCamera = () => {
    const next = !cameraOff;
    localStreamRef.current?.getVideoTracks().forEach(track => { track.enabled = !next; });
    setCameraOff(next);
  };

  if (role === 'caller' && !requestId && !callId) {
    return (
      <div className="mt-5 grid grid-cols-2 gap-3">
        {(['audio', 'video'] as const).map(media => {
          const Icon = media === 'audio' ? Phone : Video;
          return (
            <button key={media} type="button" onClick={() => void startCall(media)} disabled={busy || !rates[media]}
              className="flex min-w-0 items-center justify-center gap-2 rounded-2xl border border-emerald-200/70 bg-gradient-to-b from-white to-emerald-50 px-2 py-3.5 text-teal-950 shadow-md disabled:opacity-50">
              <span className="grid size-7 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700"><Icon size={14} /></span>
              <span className="text-left leading-tight">
                <span className="block text-[10px] font-semibold text-teal-700">{media === 'audio' ? 'ভয়েস কল' : 'ভিডিও কল'}</span>
                <strong className="text-xs">{rates[media] ? taka(rates[media]) + '/মিনিট' : '—'}</strong>
              </span>
            </button>
          );
        })}
        {status && <span className="col-span-2 text-sm" role="status">{status}</span>}
        {receipt && <p className="col-span-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-teal-950">{receipt}</p>}
      </div>
    );
  }

  if (active && typeof document !== 'undefined') {
    return createPortal(
      <section aria-label={mediaType === 'video' ? 'ভিডিও কল' : 'ভয়েস কল'}
        className="fixed inset-0 z-[80] flex h-[100dvh] flex-col overflow-hidden bg-[#062C30] text-white">
        <header className="z-10 px-5 pb-3 pt-[max(1.25rem,env(safe-area-inset-top))]">
          <h1 className="text-lg font-bold">{mediaType === 'video' ? 'ভিডিও কল' : 'ভয়েস কল'}</h1>
          <p role="status" className="mt-1 text-sm text-slate-300">{status}</p>
          {freeRemaining !== null && <p className="mt-1 text-sm font-semibold">
            {freeRemaining > 0 ? `ফ্রি সময় বাকি ${freeRemaining} সেকেন্ড` : 'পেইড কল চলছে'}
          </p>}
          {freeRemaining !== null && <p className="mt-1 text-xs text-slate-300">
            {role === 'caller' ? 'ফ্রি সময়ের পর প্রতি শুরু হওয়া পেইড মিনিটে চার্জ।' : 'ফ্রি ও পেইড উভয় সময়েই প্রতি সংযুক্ত সেকেন্ডে আয়।'}
          </p>}
        </header>
        <div className="relative min-h-0 flex-1">
          <audio ref={remoteAudioRef} autoPlay muted={soundOff} />
          {mediaType === 'video' && <>
            <video ref={remoteVideoRef} autoPlay muted playsInline aria-label="অপর পক্ষের ভিডিও"
              className={`absolute inset-0 h-full w-full object-contain ${remoteVideoReady ? 'visible' : 'invisible'}`} />
            <video ref={localVideoRef} autoPlay muted playsInline aria-label="নিজের ভিডিও"
              className="absolute right-4 top-2 z-10 aspect-[3/4] w-24 rounded-2xl bg-[#0D4A4E] object-cover shadow-lg sm:w-36" />
          </>}
          {(mediaType === 'audio' || !remoteVideoReady) && (
            <div className="grid h-full place-items-center">
              {mediaType === 'audio' ? <Phone size={40} /> : <p className="text-sm text-slate-300">অপর পক্ষের ভিডিওর অপেক্ষায়…</p>}
            </div>
          )}
        </div>
        <footer className="z-10 flex flex-wrap max-h-[60dvh] shrink-0 items-stretch justify-center gap-3 overflow-y-auto bg-[#093A3E] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {soundBlocked && <button type="button" onClick={() => void playRemoteSound()} className="inline-flex min-h-12 basis-full items-center justify-center gap-2 rounded-full bg-white px-3 text-sm font-bold text-slate-900"><Volume2 size={18} /> শব্দ চালু করুন</button>}
          <button type="button" onClick={toggleMute} aria-pressed={muted} className="inline-flex min-h-12 min-w-[8rem] flex-1 items-center justify-center gap-2 rounded-full py-2 text-center leading-tight bg-teal-900 px-3 text-sm font-bold">
            {muted ? <MicOff size={18}/> : <Mic size={18}/>} {muted ? 'মাইক চালু' : 'মিউট'}
          </button>
          <button type="button" onClick={toggleRemoteSound} aria-pressed={soundOff}
            aria-label={soundOff ? 'অপর পক্ষের শব্দ চালু করুন' : 'অপর পক্ষের শব্দ বন্ধ করুন'}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full bg-teal-900 px-3">
            {soundOff ? <VolumeX size={18}/> : <Volume2 size={18}/>}
          </button>
          {mediaType === 'audio' && route?.canToggle && <button type="button" onClick={toggleSpeaker} disabled={route.switching} aria-pressed={route.speakerOn} className="inline-flex min-h-12 min-w-[8rem] flex-1 items-center justify-center gap-2 rounded-full py-2 text-center leading-tight bg-teal-900 px-3 text-sm font-bold disabled:opacity-50">
            <Volume2 size={18}/> {route.speakerOn ? 'স্পিকার বন্ধ' : 'স্পিকার চালু'}
          </button>}
          {mediaType === 'video' && <button type="button" onClick={toggleCamera} aria-pressed={cameraOff} className="inline-flex min-h-12 min-w-[8rem] flex-1 items-center justify-center gap-2 rounded-full py-2 text-center leading-tight bg-teal-900 px-3 text-sm font-bold">
            {cameraOff ? <VideoOff size={18}/> : <Video size={18}/>} {cameraOff ? 'ক্যামেরা চালু' : 'ক্যামেরা বন্ধ'}
          </button>}
          <button type="button" onClick={() => void finish(true)} className="inline-flex min-h-14 basis-full items-center justify-center gap-2 rounded-full bg-red-700 px-3 text-sm font-bold">
            <PhoneOff size={18}/> কল শেষ
          </button>
        </footer>
      </section>, document.body,
    );
  }

  return (
    <section className="mt-3 space-y-3 rounded-2xl border border-white/20 bg-teal-950/30 p-3 text-center text-teal-50">
      {incoming && role === 'listener' && !callId && typeof document !== 'undefined' && createPortal(
        <div role="dialog" aria-modal="true" aria-labelledby="incoming-call-title" className="fixed inset-0 z-[90] grid place-items-center bg-[#062C30] p-6 text-white">
          <div className="w-full max-w-sm text-center">
            {incoming.media === 'video' ? <Video className="mx-auto mb-6 h-14 w-14" /> : <Phone className="mx-auto mb-6 h-14 w-14" />}
            <h2 id="incoming-call-title" className="text-3xl font-bold">নতুন {incoming.media === 'video' ? 'ভিডিও' : 'ভয়েস'} কল</h2>
            {busy && <p role="status" className="mt-3">{status}</p>}
            {!busy && prepError?.id === incoming.dispatch_id && <p role="alert" className="mt-3">{prepError.message}</p>}
            <div className="mt-8 grid grid-cols-2 gap-4">
              <button onClick={() => void respond(false)} disabled={busy} className="min-h-14 rounded-full bg-red-700 font-bold">কেটে দিন</button>
              <button onClick={() => { unlockRingtone(); void respond(true); }} disabled={busy} className="min-h-14 rounded-full bg-green-700 font-bold">গ্রহণ করুন</button>
            </div>
          </div>
        </div>, document.body,
      )}
      <p role="status" className="text-sm font-medium">{status || 'নতুন কলের অপেক্ষায়'}</p>
      {!active && requestId && (
        <button onClick={() => void finish(false)} className="w-full rounded-xl bg-teal-50 py-2 text-sm font-semibold text-teal-900">রিকোয়েস্ট বাতিল</button>
      )}
    </section>
  );
}
