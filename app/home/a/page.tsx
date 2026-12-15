'use client';

import Image from 'next/image';
import InstallApp from '@/components/install-app';
import HomeNotice from '@/components/home-notice';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowUpRight, ChevronRight, CirclePlus, Banknote, Headphones, Wallet, History, Gift, LogOut,
  RefreshCw, User, ShieldCheck, Clock,
  Circle, Star
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import { taka } from '@/lib/money';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import CallPanel from '@/components/call-panel';

interface Listener {
  id: string;
  nickname: string;
  avatar_url: string | null;
  is_busy: boolean;
  accepts_audio: boolean;
  accepts_video: boolean;
}

type RatingSummary = { average: number; total: number };

function DashboardContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [freeUsed, setFreeUsed] = useState(0);
  const [freeLoading, setFreeLoading] = useState(true);

  const [listeners, setListeners] = useState<Listener[]>([]);
  const [ratings, setRatings] = useState<Record<string, RatingSummary>>({});
  const [listenerLoading, setListenerLoading] = useState(true);
  const [listenerError, setListenerError] = useState('');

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
      setError('টাকা ব্যালেন্স লোড করা যায়নি।');
    } else if (data) {
      setBalance(Number(data.balance_paisa));
    } else {
      setBalance(0);
    }

    setLoading(false);
  }, [profile?.id]);

  const loadFreeUsage = useCallback(async () => {
    if (!profile?.id) return;

    setFreeLoading(true);

    const dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: 'year' | 'month' | 'day') => dateParts.find((item) => item.type === type)?.value;
    const today = `${part('year')}-${part('month')}-${part('day')}`;

    const { data, error } = await supabase
      .from('daily_free_usage')
      .select('used_seconds')
      .eq('user_id', profile.id)
      .eq('usage_date', today)
      .maybeSingle();

    if (error) {
      console.error('Free usage load error:', error);
    } else {
      setFreeUsed(data ? Number(data.used_seconds) : 0);
    }

    setFreeLoading(false);
  }, [profile?.id]);

  const loadListeners = useCallback(async () => {
    if (!profile?.id) return;
    setListenerLoading(true);
    setListenerError('');
    const { data, error } = await supabase.rpc('online_listeners_by_media');
    if (error) setListenerError('Listener তালিকা লোড করা যায়নি।');
    const list: Listener[] = Array.isArray(data) ? data : [];
    setListeners(list);
    setListenerLoading(false);
    if (list.length === 0) return;
    // Ratings are an extra: if they fail to load, the listener list still shows.
    const { data: summary, error: ratingError } = await supabase.rpc('listener_rating_summary', {
      p_ids: list.map((listener) => listener.id),
    });
    if (ratingError || !Array.isArray(summary)) return;
    setRatings(Object.fromEntries(summary.map((row: { listener_id: string; average: number | string; total: number }) =>
      [row.listener_id, { average: Number(row.average), total: Number(row.total) }])));
  }, [profile?.id]);

  const refreshDashboard = useCallback(async () => {
    await Promise.all([
      loadWallet(),
      loadFreeUsage(),
      loadListeners()
    ]);
  }, [loadWallet, loadFreeUsage, loadListeners]);

  useEffect(() => {
    if (!profile?.id) return;

    refreshDashboard();

    const interval = setInterval(() => {
      loadListeners();
      loadFreeUsage();
    }, 15000);

    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void loadListeners();
    };
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
    };
  }, [profile?.id, refreshDashboard, loadListeners, loadFreeUsage]);

  const handleLogout = async () => {
    await signOut();
    router.replace('/login');
  };

  const remaining = Math.max(0, 60 - freeUsed);

  return (
    <main className="mx-auto min-h-screen max-w-md bg-gradient-to-b from-[#F2FAFA] via-[#F7FCFC] to-[#EDF7F6] pb-28 text-slate-800 shadow-[0_0_60px_rgba(13,148,136,0.14)]">
      <header className="sticky top-0 z-30 border-b border-teal-100/90 bg-white/80 px-4 py-3.5 backdrop-blur-2xl">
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

          <button onClick={handleLogout}
            className="flex items-center gap-2 text-sm text-gray-500">
            <LogOut size={18} />
            বের হন
          </button>
        </div>
      </header>
      <Link href="/home/a/booking" className="mx-auto my-3 block max-w-md rounded-xl bg-teal-700 px-4 py-3 text-center font-semibold text-white">আগাম সেশন বুক করুন</Link>

      <div className="max-w-lg mx-auto px-4 pt-4 space-y-4">
        <HomeNotice audience="a" />

        {/* ONLINE LISTENERS */}
        <section className="relative isolate overflow-hidden rounded-[32px] border border-teal-300/20 bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-5 text-white shadow-[0_24px_48px_-14px_rgba(6,44,48,0.42)]">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 -z-10 size-44 rounded-full bg-emerald-400/20 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-12 -left-12 -z-10 size-40 rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-white to-teal-50 text-teal-900 ring-1 ring-white/60">
                <Headphones size={26} />
              </div>
              <div>
                <h2 className="text-lg font-bold leading-snug tracking-tight">কথা বলার সঙ্গী খুঁজুন</h2>
                <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-teal-200/15 bg-white/10 px-2.5 py-0.5 text-xs text-teal-100">
                  <span className={`size-2 shrink-0 rounded-full ${!listenerLoading && !listenerError && listeners.length ? 'bg-emerald-400' : 'bg-slate-400'}`} />
                  <span role="status">{listenerLoading ? 'শ্রোতার তালিকা লোড হচ্ছে…' : listenerError ? 'শ্রোতার তথ্য পাওয়া যায়নি' : `অনলাইন শ্রোতা: ${listeners.length} জন`}</span>
                </p>
              </div>
            </div>

            <button onClick={loadListeners}
              disabled={listenerLoading}
              className="grid size-11 shrink-0 place-items-center rounded-2xl border border-teal-200/20 bg-white/10 text-emerald-300"
              aria-label="Refresh listeners">
              <RefreshCw size={19}
                className={listenerLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          {profile?.id && <CallPanel role="caller" userId={profile.id} onSettled={refreshDashboard} />}

        </section>

        <section className="rounded-[28px] border border-teal-100/90 bg-white/95 p-5 shadow-sm">
          <h2 className="font-bold">শ্রোতার তালিকা</h2>
          {listenerLoading ? (
            <p className="text-center text-sm text-gray-500 py-6">
              শ্রোতার তালিকা লোড হচ্ছে…
            </p>
          ) : listenerError ? (
            <p className="text-center text-sm text-red-500 py-6">
              {listenerError}
            </p>
          ) : (
            <div className="mt-5 space-y-5">
              {(['audio', 'video'] as const).map((media) => {
                const online = listeners.filter((listener) => media === 'audio' ? listener.accepts_audio : listener.accepts_video);
                const available = online.filter((listener) => !listener.is_busy).length;
                const number = new Intl.NumberFormat('bn-BD');
                return <section key={media} className="space-y-3">
                  <h3 className="text-sm font-bold">{media === 'audio' ? 'অনলাইন অডিও শ্রোতা' : 'অনলাইন ভিডিও শ্রোতা'}</h3>
                  <p className="text-xs text-gray-600">{number.format(online.length)} জন অনলাইন · {number.format(available)} জন ফ্রি</p>
                  {online.length === 0 && <p className="text-sm text-gray-500">এখন কোনো শ্রোতা উপলভ্য নেই।</p>}
                  {online.map(listener => (
                <div key={listener.id}
                  className="flex items-center justify-between border border-gray-100 rounded-xl p-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-400 flex items-center justify-center text-white font-bold shadow-sm">
                      {listener.nickname?.charAt(0) || 'L'}
                    </div>
                    <div>
                      <p className="font-bold text-sm">
                        {listener.nickname || 'Listener'}
                      </p>
                      {ratings[listener.id] && (
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700"
                          aria-label={`রেটিং ${ratings[listener.id].average}, ${ratings[listener.id].total}টি রিভিউ`}>
                          <Star size={12} className="fill-amber-400 text-amber-400" />
                          {ratings[listener.id].average.toFixed(1)}
                          <span className="text-gray-400">({ratings[listener.id].total})</span>
                        </p>
                      )}
                      <p className={`text-xs flex items-center gap-1 mt-1 ${listener.is_busy ? 'text-amber-600' : 'text-emerald-700'}`}>
                        <Circle size={8} fill="currentColor" />
                        {listener.is_busy ? 'ব্যস্ত' : 'ফ্রি'}
                      </p>
                    </div>
                  </div>


                </div>
                  ))}
                </section>;
              })}
            </div>
          )}
        </section>

        <Link href="/wallet" className="relative isolate block overflow-hidden rounded-[30px] border border-emerald-200/25 bg-gradient-to-br from-[#0A6862] via-[#0D827A] to-[#129B90] p-6 text-white shadow-[0_20px_40px_-14px_rgba(11,110,104,0.4)]">
          <span aria-hidden="true" className="absolute -right-8 -top-8 -z-10 size-36 rounded-full bg-white/15 blur-2xl" />
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-bold"><span className="grid size-8 place-items-center rounded-xl bg-white/15"><Wallet size={16} /></span> বর্তমান ব্যালেন্স</span>
            <span className="grid size-8 place-items-center rounded-full bg-white/10"><ArrowUpRight size={16} /></span>
          </div>
          <p className="mt-4 text-4xl font-extrabold tracking-tight">{loading ? '...' : balance === null ? '—' : taka(balance)}</p>
          {error && <p className="mt-2 text-sm">{error}</p>}
        </Link>
        <Link href="/wallet#money-request" className="flex items-center justify-between gap-3 rounded-[26px] border border-emerald-200/20 bg-gradient-to-r from-[#0B6E68] via-[#0D8279] to-[#119288] px-5 py-4 text-sm font-bold text-white shadow-[0_12px_26px_-10px_rgba(11,110,104,0.3)]">
          <span className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/15"><CirclePlus size={16} /></span> ওয়ালেটে টাকা যোগ করতে ওয়ালেট খুলুন।</span>
          <ChevronRight size={18} className="shrink-0 text-emerald-200" />
        </Link>
        <Link href="/history" className="flex items-center justify-between gap-3 rounded-[26px] border border-teal-100 bg-white/95 px-5 py-4 text-sm font-bold text-teal-950 shadow-sm">
          <span className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700"><History size={16} /></span> কল ও ওয়ালেটের বিস্তারিত ইতিহাস</span>
          <ChevronRight size={18} className="shrink-0 text-teal-600" />
        </Link>

        <section className="bg-white/95 backdrop-blur-md rounded-[26px] p-5 border border-teal-100 shadow-[0_8px_30px_rgba(13,148,136,0.06)]">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <div className="bg-teal-50 p-3 rounded-xl text-teal-700">
                <Gift size={25} />
              </div>
              <div>
                <h3 className="font-bold text-sm">দৈনিক ফ্রি সময়</h3>
                <p className="text-xs text-gray-500 mt-1">
                  দিনে একবার, সর্বোচ্চ ৬০ সেকেন্ড
                </p>
              </div>
            </div>
            <Clock className="text-teal-600" size={22} />
          </div>

          <div className="mt-5 flex justify-between items-end">
            <div>
              <p className="text-xs text-gray-500">অবশিষ্ট ফ্রি সময়</p>
              <h2 className="text-3xl font-extrabold text-teal-700 mt-1">
                {freeLoading ? '...' : `${remaining}s`}
              </h2>
            </div>
            <p className="text-xs text-gray-500">
              {freeLoading ? '...' : remaining === 0 ? 'আজকের সুযোগ শেষ' : 'প্রথম সংযুক্ত কলের জন্য'}
            </p>
          </div>

          <div className="w-full h-2 bg-gray-100 rounded-full mt-4 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-teal-500 to-emerald-400 rounded-full transition-all"
              style={{ width: `${Math.min(100, (freeUsed / 60) * 100)}%` }} />
          </div>

          <p className="text-xs text-gray-400 mt-3">
            প্রথম সংযুক্ত কল আগেই শেষ করলেও সেদিনের ফ্রি সুযোগ শেষ হবে। বাংলাদেশ সময় রাত ১২টায় নতুন সুযোগ পাবেন।
          </p>
        </section>

        <section className="grid grid-cols-2 gap-3.5">
          <Link href="/wallet#money-request" className="rounded-[24px] border border-teal-100 bg-teal-50 p-4 font-bold text-teal-950">
            <Banknote className="mb-2 text-teal-700" size={22} /> টাকা যোগ করুন
          </Link>
          <Link href="/support" className="rounded-[24px] border border-teal-100 bg-teal-50 p-4 font-bold text-teal-950">
            <Headphones className="mb-2 text-teal-700" size={22} /> লাইভ চ্যাট
          </Link>
          <Link href="/wallet" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <Wallet className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার ওয়ালেট</h3>
            <p className="text-xs text-gray-500 mt-1">টাকা ও লেনদেন</p>
          </Link>

          <Link href="/wallet#transactions" className="bg-white/95 rounded-[24px] p-4 border border-teal-100 shadow-sm">
            <History className="text-teal-700 mb-3" size={25} />
            <h3 className="font-bold text-sm">সাম্প্রতিক লেনদেন</h3>
            <p className="text-xs text-gray-500 mt-1">পূর্বের কলের তথ্য</p>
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

export default function HomeAPage() {
  return (
    <RequireAuth>
      <DashboardContent />
    </RequireAuth>
  );
}
