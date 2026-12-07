'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Coins, Wallet, RefreshCw, Smartphone, ArrowDownToLine,
  ArrowUpFromLine, ReceiptText, Loader2, BadgeCheck, Clock3, XCircle,
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import TopupChat from '@/components/topup-chat';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

const BKASH_NUMBER = '01700-000000';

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
  user_id: string;
  amount_bdt: number;
  coins: number;
  method: string;
  transaction_id: string;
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

  const [selected, setSelected] = useState<CoinPackage | null>(null);
  const [method, setMethod] = useState<'bkash' | 'nagad' | 'rocket'>('bkash');
  const [senderNumber, setSenderNumber] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [topupMsg, setTopupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [payoutCoins, setPayoutCoins] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'bkash' | 'nagad' | 'rocket'>('bkash');
  const [payoutAccount, setPayoutAccount] = useState('');
  const [payoutMsg, setPayoutMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [payoutSubmitting, setPayoutSubmitting] = useState(false);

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
        .select('id, user_id, amount_bdt, coins, method, transaction_id, status, created_at')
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

  const submitTopup = async () => {
    if (!selected || !profile?.id) return;
    setTopupMsg(null);

    if (!/^01\d{9}$/.test(senderNumber.replace(/[-\s]/g, ''))) {
      setTopupMsg({ ok: false, text: 'সঠিক ১১ ডিজিটের ফোন নম্বর দিন' });
      return;
    }
    if (transactionId.trim().length < 4) {
      setTopupMsg({ ok: false, text: 'ট্রানজেকশন আইডি লিখুন' });
      return;
    }

    setSubmitting(true);
    const { error } = await supabase.from('topup_requests').insert({
      user_id: profile.id,
      amount_bdt: selected.price_bdt,
      coins: selected.coins,
      method,
      sender_number: senderNumber.replace(/[-\s]/g, ''),
      transaction_id: transactionId.trim(),
    });
    setSubmitting(false);

    if (error) {
      setTopupMsg({ ok: false, text: 'রিকোয়েস্ট পাঠানো যায়নি, আবার চেষ্টা করুন' });
      return;
    }
    setTopupMsg({
      ok: true,
      text: 'রিকোয়েস্ট পাঠানো হয়েছে। যাচাই হলে কয়েন যোগ হবে।',
    });
    setSelected(null);
    setSenderNumber('');
    setTransactionId('');
    void loadAll();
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
    const { error } = await supabase.rpc('request_payout', {
      p_coins: coins,
      p_method: payoutMethod,
      p_account_number: payoutAccount.trim(),
    });
    setPayoutSubmitting(false);

    if (error) {
      setPayoutMsg({ ok: false, text: 'উত্তোলনের অনুরোধ পাঠানো যায়নি' });
      return;
    }
    setPayoutMsg({ ok: true, text: 'অনুরোধ পাঠানো হয়েছে। যাচাই হলে টাকা পাঠানো হবে।' });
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
                  প্যাকেজ বেছে নিয়ে বিকাশ/নগদ পেমেন্ট করুন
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
                    onClick={() => {
                      setSelected(pkg);
                      setTopupMsg(null);
                    }}
                    className={`rounded-2xl border-2 p-4 text-left transition-colors ${
                      selected?.id === pkg.id
                        ? 'border-orange-500 bg-orange-50'
                        : 'border-gray-100 bg-white'
                    }`}
                  >
                    <p className="text-lg font-extrabold text-orange-600">
                      {pkg.coins.toLocaleString('en-US')}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">কয়েন</p>
                    <p className="text-sm font-bold mt-2">৳ {pkg.price_bdt}</p>
                  </button>
                ))}
              </div>
            )}

            {selected && (
              <div className="mt-5 rounded-2xl bg-gray-50 p-4 space-y-3">
                <p className="text-sm font-bold">
                  ৳ {selected.price_bdt} পাঠান এই নম্বরে:
                </p>
                <p className="text-xl font-extrabold text-orange-600 tracking-wide">
                  {BKASH_NUMBER}
                  <span className="text-xs font-normal text-gray-500 ml-2">
                    ({method === 'bkash' ? 'বিকাশ' : method === 'nagad' ? 'নগদ' : 'রকেট'} পার্সোনাল)
                  </span>
                </p>

                <div className="flex gap-2">
                  {(['bkash', 'nagad', 'rocket'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setMethod(m)}
                      className={`flex-1 rounded-lg py-2 text-xs font-bold border ${
                        method === m
                          ? 'bg-orange-500 text-white border-orange-500'
                          : 'bg-white text-gray-600 border-gray-200'
                      }`}
                    >
                      {m === 'bkash' ? 'বিকাশ' : m === 'nagad' ? 'নগদ' : 'রকেট'}
                    </button>
                  ))}
                </div>

                <input
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value.replace(/[^\d-]/g, ''))}
                  placeholder="যে নম্বর থেকে পাঠিয়েছেন"
                  maxLength={13}
                  inputMode="numeric"
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm"
                />
                <input
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  placeholder="ট্রানজেকশন আইডি"
                  maxLength={20}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm"
                />

                <button
                  onClick={() => void submitTopup()}
                  disabled={submitting}
                  className="w-full rounded-xl bg-orange-500 text-white py-3 text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />}
                  পেমেন্ট জানান
                </button>
              </div>
            )}

            {topupMsg && (
              <p className={`mt-3 text-xs ${topupMsg.ok ? 'text-green-600' : 'text-red-500'}`}>
                {topupMsg.text}
              </p>
            )}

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
                            {t.coins} কয়েন — ৳ {t.amount_bdt}
                          </p>
                          <p className="text-[11px] text-gray-400">
                            TrxID: {t.transaction_id} · {timeAgoBn(t.created_at)}
                          </p>
                        </div>
                        <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      {t.status === 'pending' && (
                        <TopupChat topupId={t.id} ownerId={t.user_id} />
                      )}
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
