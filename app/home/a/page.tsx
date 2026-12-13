'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Coins, Headphones, Wallet, History, Gift, LogOut,
  RefreshCw, Phone, User, ShieldCheck, Clock,
  Circle, Users, CalendarClock, ChevronRight
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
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
      .from('wallets')
      .select('balance')
      .eq('user_id', profile.id)
      .maybeSingle();

    if (error) {
      setError('কয়েন ব্যালেন্স লোড করা যায়নি।');
    } else if (data) {
      setBalance(Number(data.balance));
    } else {
      setError('Wallet পাওয়া যায়নি।');
    }

    setLoading(false);
  }, [profile?.id]);

  const loadFreeUsage = useCallback(async () => {
    if (!profile?.id) return;

    setFreeLoading(true);

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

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

    // প্রথমে Online এবং Not Busy Group B খুঁজুন
    const { data: presenceData, error: presenceError } = await supabase
      .from('presence')
      .select('user_id, is_busy')
      .eq('is_online', true);

    if (presenceError) {
      console.error('Presence error:', presenceError);
      setListenerError('Listener তালিকা লোড করা যায়নি।');
      setListeners([]);
      setListenerLoading(false);
      return;
    }

    const userIds = (presenceData || []).map(item => item.user_id);
    const busyIds = new Set((presenceData || []).filter(item => item.is_busy).map(item => item.user_id));

    if (userIds.length === 0) {
      setListeners([]);
      setListenerLoading(false);
      return;
    }

    // শুধু Group B প্রোফাইল দেখান
    const { data: profileData, error: profileError } = await supabase
      .from('public_listener_profiles')
      .select('id, nickname, avatar_url')
      .in('id', userIds);

    if (profileError) {
      console.error('Profile error:', profileError);
      setListenerError('Listener প্রোফাইল লোড করা যায়নি।');
      setListeners([]);
    } else {
      setListeners((profileData || []).map(item => ({ ...item, is_busy: busyIds.has(item.id) })));
    }

    setListenerLoading(false);
  }, [profile?.id]);

  const refreshDashboard = async () => {
    await Promise.all([
      loadWallet(),
      loadFreeUsage(),
      loadListeners()
    ]);
  };

  useEffect(() => {
    if (!profile?.id) return;

    refreshDashboard();

    const interval = setInterval(() => {
      loadListeners();
    }, 15000);

    return () => clearInterval(interval);
  }, [profile?.id, loadWallet, loadFreeUsage, loadListeners]);

  const handleLogout = async () => {
    await signOut();
    router.replace('/login');
  };

  const remaining = Math.max(0, 60 - freeUsed);

  return (
    <main className="min-h-screen bg-[#f7f7fb] text-gray-900 pb-10">
      <header className="bg-white border-b border-gray-100 px-5 py-4">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div>
            <h1 className="text-xl font-extrabold text-orange-600">
              অপূর্নতা
            </h1>
            <p className="text-xs text-gray-500">
              আপনার কথা, আপনার পছন্দ
            </p>
          </div>

          <button onClick={handleLogout}
            className="flex items-center gap-2 text-sm text-gray-500">
            <LogOut size={18} />
            বের হন
          </button>
        </div>
      </header>

      <div className="max-w-lg mx-auto px-5 pt-6 space-y-5">
        <section>
          <p className="text-sm text-gray-500">আসসালামু আলাইকুম 👋</p>
          <h2 className="text-2xl font-bold mt-1">
            স্বাগতম, {profile?.nickname || 'বন্ধু'}
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            আজ কারো সঙ্গে কথা বলবেন?
          </p>
        </section>

        <section className="rounded-3xl p-6 text-white bg-gradient-to-br from-orange-500 to-rose-600 shadow-lg">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Coins size={22} />
              <span className="text-sm font-medium">
                আপনার কয়েন ব্যালেন্স
              </span>
            </div>
            <Wallet size={24} />
          </div>

          <div className="mt-5 flex items-center gap-3">
            <h2 className="text-4xl font-extrabold">
              {loading ? '...' : balance?.toLocaleString('en-US') ?? '--'}
            </h2>
            <span className="text-sm">Coins</span>
          </div>

          {error && <p className="text-sm mt-2">{error}</p>}

          <button onClick={refreshDashboard}
            disabled={loading || freeLoading || listenerLoading}
            className="mt-4 flex items-center gap-2 text-xs bg-white/20 px-3 py-2 rounded-xl">
            <RefreshCw size={14} />
            রিফ্রেশ
          </button>

          <p className="text-xs text-white/80 mt-5">
            আপনার কয়েন নিরাপদে সংরক্ষিত থাকবে।
          </p>
        </section>

        <section className="bg-white rounded-2xl p-5 border border-orange-100">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
                <Gift size={25} />
              </div>
              <div>
                <h3 className="font-bold text-sm">দৈনিক ফ্রি সময়</h3>
                <p className="text-xs text-gray-500 mt-1">
                  প্রতিদিন ৬০ সেকেন্ড
                </p>
              </div>
            </div>
            <Clock className="text-orange-500" size={22} />
          </div>

          <div className="mt-5 flex justify-between items-end">
            <div>
              <p className="text-xs text-gray-500">অবশিষ্ট ফ্রি সময়</p>
              <h2 className="text-3xl font-extrabold text-orange-600 mt-1">
                {freeLoading ? '...' : `${remaining}s`}
              </h2>
            </div>
            <p className="text-xs text-gray-500">
              ব্যবহৃত: {freeLoading ? '...' : `${freeUsed}s`}
            </p>
          </div>

          <div className="w-full h-2 bg-gray-100 rounded-full mt-4 overflow-hidden">
            <div className="h-full bg-orange-500 rounded-full transition-all"
              style={{ width: `${Math.min(100, (freeUsed / 60) * 100)}%` }} />
          </div>

          <p className="text-xs text-gray-400 mt-3">
            প্রতিদিন বাংলাদেশ সময় রাত ১২টায় নতুন ফ্রি সময় শুরু হবে।
          </p>
        </section>

        {/* ONLINE LISTENERS */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
                <Headphones size={26} />
              </div>
              <div>
                <h3 className="font-bold">কথা বলার সঙ্গী খুঁজুন</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Online Listener: {listeners.length} জন
                </p>
              </div>
            </div>

            <button onClick={loadListeners}
              disabled={listenerLoading}
              className="p-2 rounded-xl bg-orange-50 text-orange-600"
              aria-label="Refresh listeners">
              <RefreshCw size={19}
                className={listenerLoading ? 'animate-spin' : ''} />
            </button>
          </div>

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
                    <div className="w-11 h-11 rounded-full bg-orange-100 flex items-center justify-center text-orange-600 font-bold">
                      {listener.nickname?.charAt(0) || 'L'}
                    </div>
                    <div>
                      <p className="font-bold text-sm">
                        {listener.nickname || 'Listener'}
                      </p>
                      <p className={`text-xs flex items-center gap-1 mt-1 ${listener.is_busy ? 'text-orange-600' : 'text-green-600'}`}>
                        <Circle size={8} fill="currentColor" />
                        {listener.is_busy ? 'Busy' : 'Online'}
                      </p>
                    </div>
                  </div>

                  <div className="w-44">
                    <CallPanel role="caller" userId={profile!.id} peerId={listener.id} peerName={listener.nickname} peerBusy={listener.is_busy} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <button
          type="button"
          onClick={() => router.push('/home/a/booking')}
          className="w-full flex items-center gap-3 bg-white rounded-2xl p-4 border border-orange-100 text-left"
        >
          <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
            <CalendarClock size={24} />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-sm">আগাম সেশন বুকিং</h3>
            <p className="text-xs text-gray-500 mt-1">পছন্দের Listener-এর সাথে নির্দিষ্ট সময় বুক করুন</p>
          </div>
          <ChevronRight size={18} className="text-gray-400" />
        </button>

        <section className="grid grid-cols-2 gap-3">
          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <Wallet className="text-orange-500 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার Wallet</h3>
            <p className="text-xs text-gray-500 mt-1">কয়েন ও লেনদেন</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <History className="text-orange-500 mb-3" size={25} />
            <h3 className="font-bold text-sm">কল হিস্ট্রি</h3>
            <p className="text-xs text-gray-500 mt-1">পূর্বের কলের তথ্য</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <User className="text-orange-500 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার প্রোফাইল</h3>
            <p className="text-xs text-gray-500 mt-1">
              ফোন নম্বর গোপন রাখা হয়েছে
            </p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <ShieldCheck className="text-orange-500 mb-3" size={25} />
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