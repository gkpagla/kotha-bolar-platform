'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Coins, Wallet, RefreshCw, ArrowDownToLine,
  ArrowUpFromLine, ReceiptText, Loader2, BadgeCheck, Clock3, XCircle,
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import { SupportPopup, type SupportTopic } from '@/components/support-chat';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

interface CoinPackage {
  id: string;
  name: string;
  coins: number;
  price_bdt: number;
}

interface Transaction {
  id: string;
  amount: number;
  type: string;
  description: string | null;
  created_at: string;
}

interface TopupRequest {
  id: string;
  amount_bdt: number;
  coins: number;
  package_name: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

interface PayoutRequest {
  id: string;
  coins: number;
  method: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  created_at: string;
}

function timeAgoBn(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'এইমাত্র';
  if (mins < 60) return `${mins} মিনিট আগে`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ঘণ্টা আগে`;
  return new Date(iso).toLocaleDateString('bn-BD');
}

const statusBadge: Record<string, { label: string; cls: string }> = {
  pending: { label: 'অপেক্ষমাণ', cls: 'bg-orange-50 text-orange-600' },
  approved: { label: 'অনুমোদিত', cls: 'bg-green-50 text-green-600' },
  paid: { label: 'পরিশোধিত', cls: 'bg-green-50 text-green-600' },
  rejected: { label: 'বাতিল', cls: 'bg-red-50 text-red-600' },
};

function WalletContent() {
  const { profile } = useAuth();
  const isListener = profile?.role === 'b';

  const [balance, setBalance] = useState<number | null>(null);
  const [earned, setEarned] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const [packages, setPackages] = useState<CoinPackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(true);

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [txLoading, setTxLoading] = useState(true);

  const [topups, setTopups] = useState<TopupRequest[]>([]);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);

  const [submittingPackage, setSubmittingPackage] = useState<string | null>(null);
  const [topupError, setTopupError] = useState(false);
  const [chatTopic, setChatTopic] = useState<SupportTopic | null>(null);
  const [chatNotice, setChatNotice] = useState('');

  const [payoutCoins, setPayoutCoins] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'bkash' | 'nagad' | 'rocket'>('bkash');
  const [payoutAccount, setPayoutAccount] = useState('');
  const [payoutMsg, setPayoutMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [payoutSubmitting, setPayoutSubmitting] = useState(false);
  const [nextPayoutDate, setNextPayoutDate] = useState<string | null>(null);

  useEffect(() => {
    if (!isListener) return;
    let active = true;
    void supabase.rpc('next_withdrawal_date').then(({ data }) => {
      if (active && typeof data === 'string') setNextPayoutDate(data);
    });
    return () => { active = false; };
  }, [isListener]);

  const loadAll = useCallback(async () => {
    if (!profile?.id) return;

    setLoading(true);
    const { data: wallet } = await supabase
      .from('wallets')
      .select('balance, total_earned')
      .eq('user_id', profile.id)
      .maybeSingle();
    if (wallet) {
      setBalance(Number(wallet.balance));
      setEarned(Number(wallet.total_earned));
    }
    setLoading(false);

    setPackagesLoading(true);
    const { data: pkgs } = await supabase
      .from('coin_packages')
      .select('id, name, coins, price_bdt')
      .eq('is_active', true)
      .order('sort_order');
    setPackages(pkgs || []);
    setPackagesLoading(false);

    setTxLoading(true);
    const [{ data: tx }, { data: tops }, { data: pays }] = await Promise.all([
      supabase
        .from('transactions')
        .select('id, amount, type, description, created_at')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('topup_requests')
        .select('id, amount_bdt, coins, package_name, status, created_at')
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('payout_requests')
        .select('id, coins, method, status, created_at')
        .order('created_at', { ascending: false })
        .limit(10),
    ]);
    setTransactions(tx || []);
    setTopups(tops || []);
    setPayouts(pays || []);
    setTxLoading(false);
  }, [profile?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!profile?.id || isListener) return;
    const channel = supabase.channel('wallet-topups-' + profile.id)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'topup_requests',
        filter: 'user_id=eq.' + profile.id,
      }, () => void loadAll())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [profile?.id, isListener, loadAll]);

  const startTopup = async (pkg: CoinPackage) => {
    if (submittingPackage) return;
    setTopupError(false);
    setSubmittingPackage(pkg.id);
    setChatNotice('প্যাকেজ রিকোয়েস্ট পাঠানো হচ্ছে…');
    setChatTopic('message');

    const { data, error } = await supabase.rpc('start_topup_chat', { p_package_id: pkg.id }).single<TopupRequest>();
    setSubmittingPackage(null);
    if (error || !data) {
      setTopupError(true);
      setChatNotice('প্যাকেজ রিকোয়েস্ট পাঠানো যায়নি।');
      return;
    }

    setTopups((previous) => [data, ...previous.filter((request) => request.id !== data.id)]);
    setChatNotice('প্যাকেজ রিকোয়েস্ট অ্যাডমিনের চ্যাটে গেছে।');
  };

  const submitPayout = async () => {
    if (!profile?.id) return;
    setPayoutMsg(null);

    const coins = parseInt(payoutCoins, 10);
    if (!Number.isFinite(coins) || coins < 100) {
      setPayoutMsg({ ok: false, text: 'সর্বনিম্ন ১০০ কয়েন উত্তোলন করা যায়' });
      return;
    }
    if (balance !== null && coins > balance) {
      setPayoutMsg({ ok: false, text: 'ব্যালেন্স যথেষ্ট নয়' });
      return;
    }
    if (payoutAccount.trim().length < 6) {
      setPayoutMsg({ ok: false, text: 'সঠিক একাউন্ট নম্বর দিন' });
      return;
    }

    setPayoutSubmitting(true);
    setChatNotice('উত্তোলনের রিকোয়েস্ট পাঠানো হচ্ছে…');
    setChatTopic('withdrawal');
    const { error } = await supabase.rpc('request_payout', {
      p_coins: coins,
      p_method: payoutMethod,
      p_account_number: payoutAccount.trim(),
    });
    setPayoutSubmitting(false);

    if (error) {
      setPayoutMsg({ ok: false, text: 'উত্তোলনের অনুরোধ পাঠানো যায়নি' });
      setChatNotice('উত্তোলনের রিকোয়েস্ট পাঠানো যায়নি।');
      return;
    }
    setPayoutMsg({ ok: true, text: 'অনুরোধ পাঠানো হয়েছে। যাচাই হলে টাকা পাঠানো হবে।' });
    setChatNotice('উত্তোলনের রিকোয়েস্ট অ্যাডমিনের চ্যাটে গেছে।');
    setPayoutCoins('');
    setPayoutAccount('');
    void loadAll();
  };

  return (
    <main className="min-h-screen bg-[#f7f7fb] text-gray-900 pb-24">
      <header className="bg-white border-b border-gray-100 px-5 py-4">
        <div className="max-w-lg mx-auto flex justify-between items-center">
          <div>
            <h1 className="text-xl font-extrabold text-orange-600">ওয়ালেট</h1>
            <p className="text-xs text-gray-500">কয়েন ও লেনদেন</p>
          </div>
          <button
            onClick={() => void loadAll()}
            className="p-2 rounded-xl bg-orange-50 text-orange-600"
            aria-label="রিফ্রেশ"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      <div className="max-w-lg mx-auto px-5 pt-6 space-y-5">
        {/* Balance */}
        <section className="rounded-3xl p-6 text-white bg-gradient-to-br from-orange-500 to-rose-600 shadow-lg">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Coins size={22} />
              <span className="text-sm font-medium">আপনার ব্যালেন্স</span>
            </div>
            <Wallet size={24} />
          </div>
          <h2 className="text-4xl font-extrabold mt-5">
            {loading ? '...' : balance?.toLocaleString('en-US') ?? '--'}
            <span className="text-sm font-normal ml-2">Coins</span>
          </h2>
          {isListener && (
            <div className="mt-4 pt-4 border-t border-white/20">
              <p className="text-xs text-white/80">সর্বমোট আয়</p>
              <p className="text-2xl font-bold mt-1">
                {loading ? '...' : earned?.toLocaleString('en-US') ?? '--'}
                <span className="text-xs font-normal ml-2">Coins</span>
              </p>
            </div>
          )}
        </section>

        {/* Group A: buy coins */}
        {!isListener && (
          <section className="bg-white rounded-2xl p-5 border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
                <ArrowDownToLine size={24} />
              </div>
              <div>
                <h3 className="font-bold">কয়েন কিনুন</h3>
                <p className="text-xs text-gray-500 mt-1">
                  প্যাকেজ বেছে নিলে পেমেন্টের জন্য অ্যাডমিনের সাথে চ্যাট খুলবে
                </p>
              </div>
            </div>

            {packagesLoading ? (
              <p className="text-center text-sm text-gray-500 py-6">লোড হচ্ছে...</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 mt-5">
                {packages.map((pkg) => (
                  <button
                    key={pkg.id}
                    onClick={() => void startTopup(pkg)}
                    disabled={submittingPackage !== null}
                    className="rounded-2xl border-2 border-gray-100 bg-white p-4 text-left disabled:opacity-50"
                  >
                    <p className="text-lg font-extrabold text-orange-600">
                      {pkg.coins.toLocaleString('en-US')}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">কয়েন · {pkg.name}</p>
                    <p className="text-sm font-bold mt-2">৳ {pkg.price_bdt}</p>
                  </button>
                ))}
              </div>
            )}

            {submittingPackage && <p role="status" className="mt-3 text-xs">চ্যাট খোলা হচ্ছে…</p>}
            {topupError && <p role="alert" className="mt-3 text-xs text-red-600">চ্যাট খোলা যায়নি। আবার চেষ্টা করুন।</p>}

            {topups.length > 0 && (
              <div className="mt-5 space-y-2">
                <p className="text-xs font-bold text-gray-500">আপনার রিকোয়েস্টগুলো</p>
                {topups.map((t) => {
                  const badge = statusBadge[t.status];
                  return (
                    <div key={t.id} className="rounded-xl border border-gray-100 px-3 py-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium">
                            {t.package_name && t.package_name + ' · '}{t.coins} কয়েন · ৳ {t.amount_bdt}
                          </p>
                          <p className="text-[11px] text-gray-400">
                            {timeAgoBn(t.created_at)}
                          </p>
                        </div>
                        <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <button type="button" className="mt-2 text-sm font-medium text-orange-700"
                        onClick={() => { setChatNotice(''); setChatTopic('message'); }}>
                        লাইভ চ্যাট খুলুন
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Group B: withdraw */}
        {isListener && (
          <section className="bg-white rounded-2xl p-5 border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
                <ArrowUpFromLine size={24} />
              </div>
              <div>
                <h3 className="font-bold">আয় উত্তোলন করুন</h3>
                <p className="text-xs text-gray-500 mt-1">
                  সর্বনিম্ন ১০০ কয়েন · ১ কয়েন = ১ টাকা
                </p>
                {nextPayoutDate && <p className="mt-1 text-xs text-slate-600">
                  পরবর্তী পরিশোধের দিন {new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' }).format(new Date(nextPayoutDate + 'T00:00:00Z'))}
                </p>}
              </div>
            </div>

            <div className="mt-5 space-y-3">
              <input
                value={payoutCoins}
                onChange={(e) => setPayoutCoins(e.target.value.replace(/\D/g, ''))}
                placeholder="কয়েন সংখ্যা (যেমন: 500)"
                inputMode="numeric"
                maxLength={7}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm"
              />
              <div className="flex gap-2">
                {(['bkash', 'nagad', 'rocket'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPayoutMethod(m)}
                    className={`flex-1 rounded-lg py-2 text-xs font-bold border ${
                      payoutMethod === m
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-white text-gray-600 border-gray-200'
                    }`}
                  >
                    {m === 'bkash' ? 'বিকাশ' : m === 'nagad' ? 'নগদ' : 'রকেট'}
                  </button>
                ))}
              </div>
              <input
                value={payoutAccount}
                onChange={(e) => setPayoutAccount(e.target.value)}
                placeholder="আপনার একাউন্ট নম্বর"
                maxLength={15}
                inputMode="numeric"
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm"
              />
              <button
                onClick={() => void submitPayout()}
                disabled={payoutSubmitting}
                className="w-full rounded-xl bg-orange-500 text-white py-3 text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {payoutSubmitting ? <Loader2 size={16} className="animate-spin" /> : <ArrowUpFromLine size={16} />}
                উত্তোলনের অনুরোধ
              </button>

              {payoutMsg && (
                <p className={`text-xs ${payoutMsg.ok ? 'text-green-600' : 'text-red-500'}`}>
                  {payoutMsg.text}
                </p>
              )}
            </div>

            {payouts.length > 0 && (
              <div className="mt-5 space-y-2">
                {payouts.map((p) => {
                  const badge = statusBadge[p.status];
                  return (
                    <div key={p.id} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2">
                      <div>
                        <p className="text-sm font-medium">{p.coins} কয়েন</p>
                        <p className="text-[11px] text-gray-400">{timeAgoBn(p.created_at)}</p>
                      </div>
                      <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Transactions */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <div className="flex items-center gap-3">
            <div className="bg-orange-50 p-3 rounded-xl text-orange-600">
              <ReceiptText size={24} />
            </div>
            <div>
              <h3 className="font-bold">লেনদেনের ইতিহাস</h3>
              <p className="text-xs text-gray-500 mt-1">সর্বশেষ ৩০টি</p>
            </div>
          </div>

          {txLoading ? (
            <p className="text-center text-sm text-gray-500 py-6">লোড হচ্ছে...</p>
          ) : transactions.length === 0 ? (
            <div className="text-center py-8">
              <Clock3 size={30} className="mx-auto text-gray-300 mb-2" />
              <p className="text-sm text-gray-500">এখনো কোনো লেনদেন নেই</p>
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              {transactions.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {t.description || (t.type === 'purchase' ? 'কয়েন ক্রয়' : t.type)}
                    </p>
                    <p className="text-[11px] text-gray-400">{timeAgoBn(t.created_at)}</p>
                  </div>
                  <p className={`text-sm font-extrabold shrink-0 ml-3 ${
                    t.amount >= 0 ? 'text-green-600' : 'text-red-500'
                  }`}>
                    {t.amount >= 0 ? '+' : ''}{t.amount}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <footer className="text-center pt-2">
          <p className="text-xs text-gray-400">Kotha Bolar Platform © 2026</p>
        </footer>
      </div>

      {chatTopic && profile && (
        <SupportPopup userId={profile.id} topic={chatTopic} notice={chatNotice} onClose={() => setChatTopic(null)} />
      )}
      <TabBar active="wallet" />
    </main>
  );
}

export default function WalletPage() {
  return (
    <RequireAuth>
      <WalletContent />
    </RequireAuth>
  );
}
