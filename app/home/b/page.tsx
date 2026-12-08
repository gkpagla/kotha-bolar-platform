
'use client';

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
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');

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
      .select('is_online, is_busy')
      .eq('user_id', profile.id)
      .maybeSingle();

    if (error) {
      setStatusError('স্ট্যাটাস লোড করা যায়নি।');
    } else if (data) {
      setIsOnline(data.is_online);
      setIsBusy(data.is_busy);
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
    }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [profile?.id]);

  const toggleOnline = async () => {
    if (!profile?.id || statusLoading || isBusy) return;

    setStatusLoading(true);
    setStatusError('');

    const nextStatus = !isOnline;
    if (nextStatus) unlockRingtone();

    const { error } = await supabase
      .from('presence')
      .update({
        is_online: nextStatus,
        last_seen: new Date().toISOString(),
      })
      .eq('user_id', profile.id);

    if (error) {
      setStatusError('স্ট্যাটাস পরিবর্তন করা যায়নি।');
    } else {
      setIsOnline(nextStatus);
    }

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
      <header className="app-top-header border-b px-4 py-3">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-gradient-to-br from-teal-500 via-emerald-500 to-cyan-600 text-white shadow-md shadow-teal-500/25">
              <Headphones size={20} />
            </div>
            <div>
            <h1 className="text-xl font-extrabold text-teal-900">
              অপূর্নতা
            </h1>
            <p className="text-xs text-gray-500">Listener Dashboard</p>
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

      <div className="max-w-lg mx-auto px-5 pt-6 space-y-5">
        <section>
          <p className="text-sm text-gray-500">স্বাগতম 👋</p>
          <h2 className="text-2xl font-bold mt-1">
            {profile?.nickname || 'প্রিয় Listener'}
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            মানুষের কথা মন দিয়ে শুনুন—কথার সময় অনুযায়ী আয় করুন।
          </p>
        </section>

        {/* Wallet */}
        <section className="grid grid-cols-[0.95fr_1.05fr] items-stretch gap-3 rounded-[30px] border border-teal-300/20 bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-4 text-white shadow-[0_24px_48px_-12px_rgba(6,44,48,0.3)] sm:p-6">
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
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white/20 px-3 py-2 text-xs">
              <RefreshCw size={14} /> রিফ্রেশ
            </button>
          </div>

          <section className="min-w-0 rounded-2xl bg-white p-3 text-gray-900 shadow-sm sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <h3 className="text-sm font-bold leading-tight">শ্রোতার অবস্থা</h3>
                <p className="mt-1 text-[10px] leading-tight text-gray-500">অনলাইন হয়ে কলের অপেক্ষায় থাকুন</p>
              </div>
              <CircleDot size={19} className={`shrink-0 ${isBusy ? 'text-amber-500' : isOnline ? 'text-emerald-500' : 'text-gray-400'}`} />
            </div>
            <p className={`mt-3 text-xs font-bold leading-snug ${
              isBusy ? 'text-amber-700' : isOnline ? 'text-emerald-700' : 'text-gray-500'
            }`}>
              {statusLoading ? 'লোড হচ্ছে...' :
                isBusy ? 'Busy – কলে আছেন' :
                isOnline ? (presenceFresh ? 'অনলাইন — কলের অপেক্ষায় আছেন' : 'সংযোগ যাচাই হচ্ছে। কল পেতে এই পেজটি খোলা রাখুন।') :
                'অফলাইন — এখন কল আসবে না'}
            </p>
            <button onClick={toggleOnline} disabled={statusLoading || isBusy}
              className={`mt-3 flex min-h-10 w-full items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-bold text-white disabled:opacity-50 ${isOnline ? 'bg-gray-600' : 'bg-green-600'}`}>
              <Power size={15} />
              {statusLoading ? 'অপেক্ষা করুন...' : isOnline ? 'Go Offline' : 'Go Online'}
            </button>
            {statusError && <p className="mt-2 text-[10px] text-red-500">{statusError}</p>}
          </section>
        </section>

        {/* Incoming calls */}
        <section className="rounded-[26px] border border-teal-100 bg-white/95 p-5 shadow-[0_8px_30px_rgba(13,148,136,0.06)] backdrop-blur-md">
          <div className="flex items-center gap-3">
            <PhoneIncoming className="text-teal-700" size={25} />
            <div>
              <h3 className="text-sm font-bold">নতুন কল</h3>
              <p className="mt-1 text-xs text-gray-500">কলটি গ্রহণ করে কথা বলুন—সময় অনুযায়ী আয় জমবে।</p>
            </div>
          </div>
          {profile?.id && <CallPanel role="listener" userId={profile.id} onSettled={refreshCallData} />}
        </section>

        {/* Earning rate */}
        <section className="bg-white/95 rounded-[26px] p-4 border border-teal-100 flex items-center gap-4 shadow-[0_8px_30px_rgba(13,148,136,0.06)]">
          <div className="bg-teal-50 p-3 rounded-xl text-teal-700">
            <TrendingUp size={26} />
          </div>
          <div>
            <h3 className="font-bold text-sm">আয়ের হার</h3>
            <p className="text-xs text-gray-500 mt-1">
              {listenerRates
                ? <>অডিও {taka(listenerRates.audio)}/মিনিট · ভিডিও {taka(listenerRates.video)}/মিনিট
                  <span className="block mt-1 text-[11px]">আপনার আয় কথার সময় অনুযায়ী প্রতি সেকেন্ডে জমা হবে।</span></>
                : 'আয়ের হার লোড হচ্ছে…'}
            </p>
          </div>
        </section>

        {/* Menu */}
        <section className="grid grid-cols-2 gap-3">
          <div className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <Wallet className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার Wallet</h3>
            <p className="text-xs text-gray-500 mt-1">টাকা ও ব্যালেন্স</p>
          </div>

          <Link href="/wallet#earnings" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <History className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আয়ের ইতিহাস</h3>
            <p className="text-xs text-gray-500 mt-1">কলের সময় ও জমা টাকা</p>
          </Link>

          <div className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <User className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার প্রোফাইল</h3>
            <p className="text-xs text-gray-500 mt-1">
              ফোন নম্বর গোপন রাখা হয়েছে
            </p>
          </div>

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
