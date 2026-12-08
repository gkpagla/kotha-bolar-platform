'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Banknote, Headphones, Wallet, History, Gift, LogOut,
  RefreshCw, User, ShieldCheck, Clock,
  Circle, Users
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
}

function DashboardContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [freeUsed, setFreeUsed] = useState(0);
  const [freeLoading, setFreeLoading] = useState(true);

  const [listeners, setListeners] = useState<Listener[]>([]);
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
    const { data, error } = await supabase.rpc('online_listeners');
    if (error) setListenerError('Listener তালিকা লোড করা যায়নি।');
    setListeners(Array.isArray(data) ? data : []);
    setListenerLoading(false);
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
    <main className="serene-app min-h-screen pb-28 text-slate-800">
      <header className="app-top-header sticky top-0 z-30 border-b px-4 py-3">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-gradient-to-br from-teal-500 via-emerald-500 to-cyan-600 text-white shadow-md shadow-teal-500/25">
              <Headphones size={20} />
            </div>
            <div>
            <h1 className="text-xl font-extrabold text-teal-900">
              অপূর্নতা
            </h1>
            <p className="text-xs text-gray-500">স্বাগতম, {profile?.nickname || "বন্ধু"}</p>
            </div>
          </div>

          <button onClick={handleLogout}
            className="flex items-center gap-2 text-sm text-gray-500">
            <LogOut size={18} />
            বের হন
          </button>
        </div>
      </header>

      <div className="max-w-lg mx-auto px-4 pt-4 space-y-4">

        {/* ONLINE LISTENERS */}
        <section className="rounded-[30px] bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-5 text-white shadow-xl shadow-teal-950/15">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="bg-teal-50 p-3 rounded-xl text-teal-700">
                <Headphones size={26} />
              </div>
              <div>
                <h3 className="font-bold">কথা বলার সঙ্গী খুঁজুন</h3>
                <p className="text-xs text-teal-100 mt-1">
                  Online Listener: {listeners.length} জন
                </p>
              </div>
            </div>

            <button onClick={loadListeners}
              disabled={listenerLoading}
              className="p-2 rounded-xl bg-teal-50 text-teal-700"
              aria-label="Refresh listeners">
              <RefreshCw size={19}
                className={listenerLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          {profile?.id && <CallPanel role="caller" userId={profile.id} onSettled={refreshDashboard} />}

        </section>

        <section className="rounded-[26px] border border-teal-100 bg-white p-4">
          <h2 className="font-bold">শ্রোতার তালিকা</h2>
          {listenerLoading ? (
            <p className="text-center text-sm text-gray-500 py-6">
              Listener খোঁজা হচ্ছে...
            </p>
          ) : listenerError ? (
            <p className="text-center text-sm text-red-500 py-6">
              {listenerError}
            </p>
          ) : listeners.length === 0 ? (
            <div className="text-center py-7">
              <Users size={32} className="mx-auto text-gray-300 mb-2" />
              <p className="text-sm font-medium text-gray-600">
                এই মুহূর্তে কোনো Listener Online নেই।
              </p>
              <p className="text-xs text-gray-400 mt-1">
                Listener Online হলে এখানে দেখা যাবে।
              </p>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {listeners.map(listener => (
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
                      <p className={`text-xs flex items-center gap-1 mt-1 ${listener.is_busy ? 'text-amber-600' : 'text-emerald-700'}`}>
                        <Circle size={8} fill="currentColor" />
                        {listener.is_busy ? 'Busy' : 'Online'}
                      </p>
                    </div>
                  </div>


                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-[30px] border border-teal-300/20 p-6 text-white bg-gradient-to-br from-[#0b6866] via-[#0b7f79] to-[#13a99b] shadow-[0_24px_48px_-12px_rgba(6,44,48,0.28)]">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Banknote size={22} />
              <span className="text-sm font-medium">
                আপনার টাকা ব্যালেন্স
              </span>
            </div>
            <Wallet size={24} />
          </div>

          <div className="mt-5 flex items-center gap-3">
            <h2 className="text-4xl font-extrabold">
              {loading ? '...' : balance === null ? '—' : taka(balance)}
            </h2>

          </div>

          {error && <p className="text-sm mt-2">{error}</p>}

          <button onClick={refreshDashboard}
            disabled={loading || freeLoading || listenerLoading}
            className="mt-4 flex items-center gap-2 text-xs bg-white/20 px-3 py-2 rounded-xl">
            <RefreshCw size={14} />
            রিফ্রেশ
          </button>

          <p className="text-xs text-white/80 mt-5">
            ওয়ালেটে টাকা যোগ করতে ওয়ালেট খুলুন।
          </p>
        </section>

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

        <section className="grid grid-cols-2 gap-3">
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
