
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
import { registerCallPush, supportsPush, unlockRingtone } from '@/lib/web-push';

function ListenerDashboard() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [isOnline, setIsOnline] = useState(false);
  const [presenceFresh, setPresenceFresh] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [notificationPrompt, setNotificationPrompt] = useState<'ask' | 'blocked' | 'unsupported' | 'retry' | null>(null);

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

  const toggleOnline = async (fromPrompt = false) => {
    if (!profile?.id || statusLoading || isBusy) return;

    const nextStatus = !isOnline;
    if (nextStatus && !fromPrompt) {
      if (!supportsPush()) { setNotificationPrompt('unsupported'); return; }
      if (Notification.permission === 'denied') { setNotificationPrompt('blocked'); return; }
      if (Notification.permission === 'default') { setNotificationPrompt('ask'); return; }
    }

    setStatusLoading(true);
    setStatusError('');

    if (nextStatus) {
      unlockRingtone();
      if (!await registerCallPush(true).catch(() => false)) {
        setNotificationPrompt(Notification.permission === 'denied' ? 'blocked'
          : Notification.permission === 'default' ? 'ask' : 'retry');
        setStatusLoading(false);
        return;
      }
    }
    setNotificationPrompt(null);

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
            মানুষের কথা শুনুন, টাকা আয় করুন।
          </p>
        </section>

        {/* Wallet */}
        <section className="rounded-3xl p-6 text-white bg-gradient-to-br from-violet-600 to-indigo-700 shadow-lg">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Banknote size={22} />
              <span className="text-sm">আমার টাকা ব্যালেন্স</span>
            </div>
            <Wallet size={24} />
          </div>

          <h2 className="text-4xl font-extrabold mt-5">
            {loading ? '...' : balance === null ? '—' : taka(balance)}

          </h2>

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
                isOnline ? (presenceFresh ? 'Online – কল গ্রহণে প্রস্তুত' : 'সংযোগ যাচাই হচ্ছে। কল পেতে এই পেজটি খোলা রাখুন।') :
                'Offline – কল পাওয়া যাবে না'}
            </p>

            <button
              onClick={() => void toggleOnline()}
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

        {notificationPrompt && (
          <div className="fixed inset-0 z-[85] grid place-items-center bg-black/60 p-4">
            <section lang="en" role="dialog" aria-modal="true" aria-labelledby="call-notification-title"
              className="w-full max-w-sm rounded-2xl bg-white p-5 text-slate-900">
              <h2 id="call-notification-title" className="text-lg font-bold">Allow call notifications</h2>
              <p className="mt-2 text-sm text-slate-700">
                {notificationPrompt === 'blocked'
                  ? 'Notifications are blocked. Open your browser’s site settings, allow Notifications for this site, then tap Go Online again.'
                  : notificationPrompt === 'unsupported'
                    ? 'This browser does not support call notifications. Open this site in Chrome on Android and tap Go Online.'
                    : notificationPrompt === 'retry'
                      ? 'We could not finish setting up call notifications. Please try again.'
                      : 'Allow notifications to receive calls while you are away from this page.'}
              </p>
              <div className="mt-4 flex justify-end gap-3">
                <button type="button" disabled={statusLoading} className="min-h-11 px-3"
                  onClick={() => setNotificationPrompt(null)}>{notificationPrompt === 'blocked' || notificationPrompt === 'unsupported' ? 'Got it' : 'Cancel'}</button>
                {(notificationPrompt === 'ask' || notificationPrompt === 'retry') && (
                  <button type="button" disabled={statusLoading} onClick={() => void toggleOnline(true)}
                    className="min-h-11 rounded-lg bg-green-700 px-4 font-semibold text-white disabled:opacity-50">
                    {statusLoading ? 'Setting up…' : notificationPrompt === 'retry' ? 'Try again' : 'Allow notifications'}
                  </button>
                )}
              </div>
            </section>
          </div>
        )}

        {/* Earning rate */}
        <section className="bg-white rounded-2xl p-4 border border-violet-100 flex items-center gap-4">
          <div className="bg-violet-50 p-3 rounded-xl text-violet-600">
            <TrendingUp size={26} />
          </div>
          <div>
            <h3 className="font-bold text-sm">আয়ের হার</h3>
            <p className="text-xs text-gray-500 mt-1">
              ফ্রি ও পেইড উভয় সময়েই অডিও ৳২.৫০ ও ভিডিও ৳৫ প্রতি মিনিটের হারে সেকেন্ডভিত্তিক আয়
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
          {profile?.id && <CallPanel role="listener" userId={profile.id} onSettled={refreshCallData} />}
        </section>

        {/* Menu */}
        <section className="grid grid-cols-2 gap-3">
          <div className="bg-white rounded-2xl p-4 border border-gray-100">
            <Wallet className="text-violet-600 mb-3" size={25} />
            <h3 className="font-bold text-sm">আমার Wallet</h3>
            <p className="text-xs text-gray-500 mt-1">টাকা ও ব্যালেন্স</p>
          </div>

          <Link href="/wallet#earnings" className="bg-white rounded-2xl p-4 border border-gray-100">
            <History className="text-violet-600 mb-3" size={25} />
            <h3 className="font-bold text-sm">আয়ের ইতিহাস</h3>
            <p className="text-xs text-gray-500 mt-1">কলের সময় ও জমা টাকা</p>
          </Link>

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
