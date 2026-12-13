
'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Coins, Wallet, History, Headphones, User, LogOut,
  RefreshCw, ShieldCheck, TrendingUp, PhoneIncoming,
  Power, CircleDot, CalendarClock, ChevronRight,
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import CallPanel from '@/components/call-panel';

function ListenerDashboard() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [balance, setBalance] = useState<number | null>(null);
  const [earned, setEarned] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [isOnline, setIsOnline] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');

  const loadWallet = useCallback(async () => {
    if (!profile?.id) return;

    setLoading(true);
    setError('');

    const { data, error } = await supabase
      .from('wallets')
      .select('balance, total_earned')
      .eq('user_id', profile.id)
      .maybeSingle();

    if (error) {
      setError('Wallet তথ্য লোড করা যায়নি।');
      setBalance(null);
      setEarned(null);
    } else if (data) {
      setBalance(Number(data.balance));
      setEarned(Number(data.total_earned));
    } else {
      setError('Wallet পাওয়া যায়নি।');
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

  const toggleOnline = async () => {
    if (!profile?.id || statusLoading || isBusy) return;

    setStatusLoading(true);
    setStatusError('');

    const nextStatus = !isOnline;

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
    <main className="min-h-screen bg-[#f7f7fb] text-gray-900 pb-10">
      <header className="bg-white border-b px-5 py-4">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div>
            <h1 className="text-xl font-extrabold text-violet-600">
              অপূর্নতা
            </h1>
            <p className="text-xs text-gray-500">Listener Dashboard</p>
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
            মানুষের কথা শুনুন, কয়েন আয় করুন।
          </p>
        </section>

        {/* Wallet */}
        <section className="rounded-3xl p-6 text-white bg-gradient-to-br from-violet-600 to-indigo-700 shadow-lg">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Coins size={22} />
              <span className="text-sm">আমার কয়েন ব্যালেন্স</span>
            </div>
            <Wallet size={24} />
          </div>

          <h2 className="text-4xl font-extrabold mt-5">
            {loading ? '...' : balance?.toLocaleString('en-US') ?? '--'}
            <span className="text-sm font-normal ml-2">Coins</span>
          </h2>

          <div className="mt-5 pt-4 border-t border-white/20">
            <p className="text-xs text-white/80">সর্বমোট আয়</p>
            <p className="text-2xl font-bold mt-1">
              {loading ? '...' : earned?.toLocaleString('en-US') ?? '--'}
              <span className="text-xs font-normal ml-2">Coins</span>
            </p>
          </div>

          {error && <p className="text-sm mt-3">{error}</p>}

          <button
            onClick={loadWallet}
            disabled={loading}
            className="mt-4 flex items-center gap-2 text-xs bg-white/20 px-3 py-2 rounded-xl"
          >
            <RefreshCw size={14} />
            রিফ্রেশ
          </button>
        </section>

        {/* Online Status */}
        <section className="bg-white rounded-2xl p-5 border border-violet-100">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold">Listener Availability</h3>
              <p className="text-xs text-gray-500 mt-1">
                আপনার কল গ্রহণের স্ট্যাটাস
              </p>
            </div>
            <CircleDot
              size={25}
              className={
                isBusy ? 'text-orange-500' :
                isOnline ? 'text-green-500' : 'text-gray-400'
              }
            />
          </div>

          <div className="mt-4 rounded-xl bg-gray-50 p-4">
            <p className={`font-bold text-sm ${
              isBusy ? 'text-orange-600' :
              isOnline ? 'text-green-600' : 'text-gray-500'
            }`}>
              {statusLoading ? 'লোড হচ্ছে...' :
                isBusy ? 'Busy – কলে আছেন' :
                isOnline ? 'Online – কল গ্রহণে প্রস্তুত' :
                'Offline – কল পাওয়া যাবে না'}
            </p>

            <button
              onClick={toggleOnline}
              disabled={statusLoading || isBusy}
              className={`mt-4 w-full py-3 rounded-xl text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50 ${
                isOnline ? 'bg-gray-600' : 'bg-green-600'
              }`}
            >
              <Power size={18} />
              {statusLoading ? 'অপেক্ষা করুন...' :
                isOnline ? 'Go Offline' : 'Go Online'}
            </button>

            {statusError && (
              <p className="text-xs text-red-500 mt-3">{statusError}</p>
            )}
          </div>
        </section>

        {/* Earning rate */}
        <section className="bg-white rounded-2xl p-4 border border-violet-100 flex items-center gap-4">
          <div className="bg-violet-50 p-3 rounded-xl text-violet-600">
            <TrendingUp size={26} />
          </div>
          <div>
            <h3 className="font-bold text-sm">আয়ের হার</h3>
            <p className="text-xs text-gray-500 mt-1">
              প্রতি মিনিটে ১০ কয়েন খরচের মধ্যে আপনার অংশ ৫০%
            </p>
          </div>
        </section>

        {/* Incoming calls */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <div className="flex items-center gap-3">
            <PhoneIncoming className="text-violet-600" size={25} />
            <div>
              <h3 className="font-bold text-sm">Incoming Call Requests</h3>
              <p className="text-xs text-gray-500 mt-1">
                নতুন কল রিকোয়েস্ট এখানে দেখা যাবে।
              </p>
            </div>
          </div>
          {profile?.id && <CallPanel role="listener" userId={profile.id} />}
        </section>

        <button
          type="button"
          onClick={() => router.push('/home/b/booking-slots')}
          className="w-full flex items-center gap-3 bg-white rounded-2xl p-4 border border-violet-100 text-left"
        >
          <div className="bg-violet-50 p-3 rounded-xl text-violet-600">
            <CalendarClock size={24} />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-sm">আমার বুকিং স্লট</h3>
            <p className="text-xs text-gray-500 mt-1">ফাঁকা সময় দিন, আগাম বুকিং ও চেক-ইন দেখুন</p>
          </div>
          <ChevronRight size={18} className="text-gray-400" />
        </button>

        {/* Menu */}
        <section className="grid grid-cols-2 gap-3">
          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <Wallet className="text-violet-600 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার Wallet</h3>
            <p className="text-xs text-gray-500 mt-1">কয়েন ও ব্যালেন্স</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <History className="text-violet-600 mb-3" size={25} />
            <h3 className="font-bold text-sm">আয়ের ইতিহাস</h3>
            <p className="text-xs text-gray-500 mt-1">পূর্বের আয়ের তথ্য</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <User className="text-violet-600 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার প্রোফাইল</h3>
            <p className="text-xs text-gray-500 mt-1">
              ফোন নম্বর গোপন রাখা হয়েছে
            </p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <ShieldCheck className="text-violet-600 mb-3" size={25} />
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
