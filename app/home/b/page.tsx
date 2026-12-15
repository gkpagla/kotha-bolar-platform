
'use client';

import Image from 'next/image';
import InstallApp from '@/components/install-app';
import HomeNotice from '@/components/home-notice';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Banknote, Wallet, History, Headphones, User, LogOut,
  RefreshCw, ShieldCheck, TrendingUp, PhoneIncoming,
  Power, CircleDot,
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import { taka } from '@/lib/money';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import CallPanel from '@/components/call-panel';
import { unlockRingtone } from '@/lib/web-push';

function ListenerDashboard() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [balance, setBalance] = useState<number | null>(null);
  const [listenerRates, setListenerRates] = useState<{ audio: number; video: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [isOnline, setIsOnline] = useState(false);
  const [presenceFresh, setPresenceFresh] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [modes, setModes] = useState({ audio: true, video: true });
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [changingTo, setChangingTo] = useState<boolean | null>(null);

  const loadWallet = useCallback(async () => {
    if (!profile?.id) return;

    setLoading(true);
    setError('');

    const { data, error } = await supabase
      .from('cash_wallets')
      .select('balance_paisa')
      .eq('user_id', profile.id)
      .maybeSingle();

    if (error) {
      setError('Wallet তথ্য লোড করা যায়নি।');
      setBalance(null);
    } else if (data) {
      setBalance(Number(data.balance_paisa));
    } else {
      setBalance(0);
    }

    setLoading(false);
  }, [profile?.id]);

  const loadPresence = useCallback(async () => {
    if (!profile?.id) return;

    setStatusLoading(true);
    setStatusError('');

    const { data, error } = await supabase
      .from('presence')
      .select('is_online, is_busy, accepts_audio, accepts_video')
      .eq('user_id', profile.id)
      .maybeSingle();

    if (error) {
      setStatusError('স্ট্যাটাস লোড করা যায়নি।');
    } else if (data) {
      setIsOnline(data.is_online);
      setIsBusy(data.is_busy);
      setModes({ audio: data.accepts_audio, video: data.accepts_video });
    } else {
      setStatusError('Presence তথ্য পাওয়া যায়নি।');
    }

    setStatusLoading(false);
  }, [profile?.id]);

  useEffect(() => {
    if (profile?.id) {
      loadWallet();
      loadPresence();
    }
  }, [profile?.id, loadWallet, loadPresence]);

  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    void supabase.from('cash_rates').select('media,listener_paisa').then(({ data, error }) => {
      if (!active || error || !data) return;
      const rates = Object.fromEntries(data.map(row => [row.media, Number(row.listener_paisa)]));
      if (Number.isFinite(rates.audio) && Number.isFinite(rates.video)) {
        setListenerRates({ audio: rates.audio, video: rates.video });
      }
    });
    return () => { active = false; };
  }, [profile?.id]);

  useEffect(() => {
    if (!profile?.id || !isOnline) return;
    const id = profile.id;
    let active = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const ping = async () => {
      if (document.visibilityState !== 'visible') return;
      const { data, error } = await supabase.from('presence')
        .update({ last_seen: new Date().toISOString() }).eq('user_id', id).eq('is_online', true)
        .select('user_id').abortSignal(AbortSignal.timeout(8000)).maybeSingle();
      if (!active) return;
      setPresenceFresh(!error && Boolean(data));
      clearTimeout(expiry);
      if (data) expiry = setTimeout(() => setPresenceFresh(false), 65_000);
    };
    void ping();
    const interval = setInterval(ping, 25_000);
    document.addEventListener('visibilitychange', ping);
    window.addEventListener('online', ping);
    window.addEventListener('focus', ping);
    return () => {
      active = false;
      clearTimeout(expiry);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', ping);
      window.removeEventListener('online', ping);
      window.removeEventListener('focus', ping);
    };
  }, [profile?.id, isOnline]);

  const refreshCallData = useCallback(() => {
    void loadWallet();
    void loadPresence();
  }, [loadWallet, loadPresence]);

  useEffect(() => {
    if (!profile?.id) return;
    const id = profile.id;
    const channel = supabase.channel('own-call-presence-' + id).on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'presence', filter: 'user_id=eq.' + id,
    }, ({ new: row }) => {
      if (typeof row.is_busy === 'boolean') setIsBusy(row.is_busy);
      if (typeof row.is_online === 'boolean') setIsOnline(row.is_online);
      if (typeof row.accepts_audio === 'boolean' && typeof row.accepts_video === 'boolean') {
        setModes({ audio: row.accepts_audio, video: row.accepts_video });
      }
    }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [profile?.id]);

  const toggleOnline = async (media: 'audio' | 'video') => {
    if (!profile?.id || statusLoading || isBusy) return;

    setStatusLoading(true);
    setStatusError('');

    const next = isOnline ? { ...modes, [media]: !modes[media] } : { audio: media === 'audio', video: media === 'video' };
    const nextStatus = next.audio || next.video;
    setChangingTo(nextStatus);
    if (nextStatus) unlockRingtone();
    if (media === 'video' && next.video) {
      try {
        const camera = await navigator.mediaDevices.getUserMedia({ video: true });
        camera.getTracks().forEach((track) => track.stop());
      } catch {
        setStatusError('ভিডিওর জন্য ক্যামেরার অনুমতি দিন।');
        setChangingTo(null);
        setStatusLoading(false);
        return;
      }
    }

    const { data, error } = await supabase
      .from('presence')
      .update({
        is_online: nextStatus,
        accepts_audio: next.audio,
        accepts_video: next.video,
        last_seen: new Date().toISOString(),
      })
      .eq('user_id', profile.id).eq('is_busy', false).select('user_id').maybeSingle();

    if (error || !data) {
      setStatusError('স্ট্যাটাস পরিবর্তন করা যায়নি।');
    } else {
      setIsOnline(nextStatus);
      setModes(next);
    }

    setChangingTo(null);
    setStatusLoading(false);
  };

  const handleLogout = async () => {
    if (profile?.id) {
      await supabase
        .from('presence')
        .update({
          is_online: false,
          is_busy: false,
          last_seen: new Date().toISOString(),
        })
        .eq('user_id', profile.id);
    }

    await signOut();
    router.replace('/login');
  };

  return (
    <main className="serene-app min-h-screen pb-28 text-slate-800">
      <header className="app-top-header sticky top-0 z-30 border-b px-4 py-3">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-gradient-to-br from-teal-500 via-emerald-500 to-cyan-600 text-white shadow-md shadow-teal-500/25">
              <Image src="/opurnota-logo.webp" alt="" width={40} height={40} className="rounded-[14px]" />
            </div>
            <div>
            <h1 className="text-xl font-extrabold text-teal-900">
              অপূর্নতা
            </h1>
            <p className="text-xs text-gray-500">স্বাগতম, {profile?.nickname || "বন্ধু"}</p>
            <InstallApp />
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="flex items-center gap-2 text-sm text-gray-500"
          >
            <LogOut size={18} />
            বের হন
          </button>
        </div>
      </header>
      <Link href="/home/b/booking-slots" className="mx-auto my-3 block max-w-md rounded-xl bg-teal-700 px-4 py-3 text-center font-semibold text-white">আমার বুকিং স্লট</Link>

      <div className="max-w-lg mx-auto px-4 pt-4 space-y-4">
        <HomeNotice audience="b" />

        <section className="rounded-[30px] bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-5 text-white shadow-xl shadow-teal-950/15">
          <div className="flex flex-col items-center text-center">
            <div className="relative mb-3 grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-emerald-300 to-cyan-400 text-teal-950">
              {isOnline && !isBusy && <span className="absolute inset-0 rounded-2xl border border-emerald-200 motion-safe:animate-ping" />}
              <PhoneIncoming size={28} />
            </div>
            <h2 className="text-xl font-bold">নতুন কল</h2>
            <p className="mt-1 text-sm text-teal-100">কল গ্রহণ করে কথা বলুন। সময় অনুযায়ী আয় জমবে।</p>
          </div>
          {profile?.id && <CallPanel role="listener" userId={profile.id} onSettled={refreshCallData} />}
          <section className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-white/20 pt-4">
            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <h3 className="text-sm font-bold leading-tight">শ্রোতার অবস্থা</h3>
                <p className="mt-1 text-xs text-teal-100">অনলাইন হয়ে কলের অপেক্ষায় থাকুন</p>
              </div>
              <CircleDot size={19} className={`shrink-0 ${isBusy ? 'text-amber-500' : isOnline ? 'text-emerald-500' : 'text-gray-400'}`} />
            </div>
            <p role="status" className={`row-start-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold leading-snug ${
              statusLoading ? 'text-white' : isBusy ? 'text-amber-200' : isOnline ? 'text-emerald-200' : 'text-slate-200'
            }`}>
              <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${
                statusLoading ? 'animate-pulse bg-white/70' : isBusy ? 'bg-amber-400' : isOnline ? (presenceFresh ? 'bg-emerald-400' : 'animate-pulse bg-emerald-400') : 'bg-slate-400'
              }`} />
              {statusLoading ? (changingTo === null ? 'অবস্থা দেখা হচ্ছে…' : changingTo ? 'অনলাইন হচ্ছে…' : 'অফলাইন হচ্ছে…') :
                isBusy ? 'ব্যস্ত — কলে আছেন' :
                isOnline ? (presenceFresh ? 'অনলাইন — কলের অপেক্ষায়' : 'সংযোগ যাচাই হচ্ছে। কল পেতে পেজটি খোলা রাখুন।') :
                'অফলাইন — এখন কল আসবে না'}
            </p>
            <div className="col-span-2 mt-3 grid grid-cols-2 gap-2">
              {(['audio', 'video'] as const).map((media) => {
                const enabled = isOnline && modes[media];
                return <button key={media} onClick={() => void toggleOnline(media)} disabled={statusLoading || isBusy}
                  aria-pressed={enabled} className={`flex min-h-11 items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-bold disabled:opacity-50 ${enabled ? 'bg-emerald-300 text-teal-950' : 'bg-white/10 text-white'}`}>
                  <Power size={15} aria-hidden="true" />
                  {media === 'audio' ? 'অডিও' : 'ভিডিও'} · {enabled ? 'অনলাইন' : 'অফলাইন'}
                </button>;
              })}
            </div>
            {statusError && <p className="mt-2 text-[10px] text-red-500">{statusError}</p>}
          </section>
        </section>

        {/* Wallet */}
        <section className="rounded-[28px] border border-teal-100 bg-white p-5 text-teal-950 shadow-sm">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium leading-tight">
                <Banknote size={20} className="shrink-0" /> আমার টাকা ব্যালেন্স
              </span>
              <Wallet size={21} className="shrink-0" />
            </div>
            <h2 className="mt-4 break-words text-3xl font-extrabold leading-tight sm:text-4xl">
              {loading ? '...' : balance === null ? '—' : taka(balance)}
            </h2>
            {error && <p className="mt-2 text-xs">{error}</p>}
            <button onClick={loadWallet} disabled={loading}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-xs">
              <RefreshCw size={14} /> রিফ্রেশ
            </button>
          </div>
          <div className="mt-4 border-t border-teal-100 pt-4">
            <h3 className="flex items-center gap-2 text-sm font-bold"><TrendingUp size={16} /> আয়ের হার</h3>
            {listenerRates ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <p className="rounded-2xl bg-teal-50 p-3 text-sm">অডিও <strong className="block">{taka(listenerRates.audio)}/মিনিট</strong></p>
                <p className="rounded-2xl bg-cyan-50 p-3 text-sm">ভিডিও <strong className="block">{taka(listenerRates.video)}/মিনিট</strong></p>
              </div>
            ) : <p className="mt-2 text-sm">আয়ের হার লোড হচ্ছে…</p>}
            <p className="mt-2 text-xs text-slate-600">কথার সময় অনুযায়ী প্রতি সেকেন্ডে আয় জমবে।</p>
          </div>
        </section>

        {/* Menu */}
        <section className="grid grid-cols-2 gap-3">
          <Link href="/wallet#money-request" className="rounded-[24px] border border-teal-100 bg-teal-50 p-4 font-bold text-teal-950">
            <Banknote className="mb-2 text-teal-700" size={22} /> টাকা উত্তোলন
          </Link>
          <Link href="/support" className="rounded-[24px] border border-teal-100 bg-teal-50 p-4 font-bold text-teal-950">
            <Headphones className="mb-2 text-teal-700" size={22} /> লাইভ চ্যাট
          </Link>
          <Link href="/wallet" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <Wallet className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার ওয়ালেট</h3>
            <p className="text-xs text-gray-500 mt-1">টাকা ও ব্যালেন্স</p>
          </Link>

          <Link href="/wallet#earnings" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <History className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আয়ের ইতিহাস</h3>
            <p className="text-xs text-gray-500 mt-1">কলের সময় ও জমা টাকা</p>
          </Link>

          <Link href="/profile" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <User className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার প্রোফাইল</h3>
            <p className="text-xs text-gray-500 mt-1">
              ফোন নম্বর গোপন রাখা হয়েছে
            </p>
          </Link>

          <div className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <ShieldCheck className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">নিরাপত্তা</h3>
            <p className="text-xs text-gray-500 mt-1">নিরাপদ যোগাযোগ</p>
          </div>
        </section>

        <footer className="text-center pt-4">
          <p className="text-xs text-gray-400">
            Opurnota © 2026
          </p>
        </footer>
      </div>

      <TabBar active="home" />
    </main>
  );
}

export default function HomeBPage() {
  return (
    <RequireAuth>
      <ListenerDashboard />
    </RequireAuth>
  );
}
