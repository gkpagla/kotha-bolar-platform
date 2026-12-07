'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck, Loader2, RefreshCw, LogOut, Check, X, Coins,
  ArrowUpFromLine, Flag, Users, Ban,
} from 'lucide-react';

import { RequireAuth } from '@/components/tab-bar';
import TopupChat from '@/components/topup-chat';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

interface TopupRow {
  id: string;
  user_id: string;
  amount_bdt: number;
  coins: number;
  method: string;
  sender_number: string;
  transaction_id: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  profiles?: { nickname: string } | null;
}

interface PayoutRow {
  id: string;
  coins: number;
  method: string;
  account_number: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  created_at: string;
  profiles?: { nickname: string } | null;
}

interface ReportRow {
  id: string;
  reason: string;
  status: string;
  created_at: string;
}

interface UserRow {
  id: string;
  nickname: string;
  role: string;
  is_verified: boolean;
  created_at: string;
  wallets: { balance: number }[] | null;
}

interface CashMetrics {
  income: number;
  listenerEarnings: number;
  subsidy: number;
  activeCalls: number;
}

function timeAgoBn(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'এইমাত্র';
  if (mins < 60) return `${mins} মিনিট আগে`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ঘণ্টা আগে`;
  return new Date(iso).toLocaleDateString('bn-BD');
}

function AdminContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [isAdmin, setIsAdmin] = useState(false);
  const [checking, setChecking] = useState(true);

  const [topups, setTopups] = useState<TopupRow[]>([]);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [cashMetrics, setCashMetrics] = useState<CashMetrics>({ income: 0, listenerEarnings: 0, subsidy: 0, activeCalls: 0 });
  const [userSearch, setUserSearch] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [{ data: tops }, { data: pays }, { data: reps }, { data: usrs }, { data: ledger }, { data: calls }] = await Promise.all([
      supabase
        .from('topup_requests')
        .select('*, profiles(nickname)')
        .order('created_at', { ascending: false })
        .limit(50),      supabase
        .from('payout_requests')
        .select('*, profiles(nickname)')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('reports')
        .select('id, reason, status, created_at')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('profiles')
        .select('id, nickname, role, is_verified, created_at, wallets(balance)')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase.from('cash_ledger').select('kind,paisa').in('kind', ['charge', 'earning', 'platform']).limit(5000),
      supabase.from('cash_dispatches').select('state').in('state', ['ringing', 'connected']),
    ]);
    setTopups((tops as TopupRow[]) || []);
    setPayouts((pays as PayoutRow[]) || []);
    setReports(reps || []);
    setUsers((usrs as UserRow[]) || []);
    const income = (ledger || []).filter((row) => row.kind === 'platform').reduce((sum, row) => sum + Number(row.paisa || 0), 0);
    const listenerEarnings = (ledger || []).filter((row) => row.kind === 'earning').reduce((sum, row) => sum + Number(row.paisa || 0), 0);
    const subsidy = Math.max(0, -income);
    setCashMetrics({ income, listenerEarnings, subsidy, activeCalls: (calls || []).length });
    setLoading(false);
  }, []);

  useEffect(() => {
    const check = async () => {
      const { data } = await supabase.rpc('is_admin');
      setIsAdmin(data === true);
      setChecking(false);
      if (data === true) void loadAll();
    };
    void check();
  }, [loadAll]);

  const run = async (id: string, fn: string, args: Record<string, unknown>) => {
    setActing(id);
    setMsg('');
    const { error } = await supabase.rpc(fn, args);
    setActing(null);
    if (error) {
      setMsg('কাজটি হয়নি: ' + error.message);
      return;
    }
    void loadAll();
  };

  const handleLogout = async () => {
    await signOut();
    router.replace('/login');
  };

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
        <ShieldCheck size={44} className="text-gray-300" />
        <p className="mt-4 font-bold">এই পেজের অনুমতি নেই</p>
        <p className="mt-1 text-sm text-gray-500">শুধু অ্যাডমিনরা প্রবেশ করতে পারেন।</p>
        <button onClick={() => void handleLogout()} className="mt-6 text-sm text-orange-600 font-bold">
          লগইন পেজে ফিরুন
        </button>
      </main>
    );
  }

  const pendingTopups = topups.filter((t) => t.status === 'pending');
  const doneTopups = topups.filter((t) => t.status !== 'pending');
  const pendingPayouts = payouts.filter((p) => p.status === 'pending');
  const donePayouts = payouts.filter((p) => p.status !== 'pending');
  const visibleUsers = users.filter((user) => !userSearch.trim() || `${user.nickname} ${user.id}`.toLowerCase().includes(userSearch.trim().toLowerCase()));

  return (
    <main className="min-h-screen bg-[#f7f7fb] text-gray-900 pb-10">
      <header className="bg-white border-b border-gray-100 px-5 py-4">
        <div className="max-w-2xl mx-auto flex justify-between items-center">
          <div>
            <h1 className="text-xl font-extrabold text-orange-600 flex items-center gap-2">
              <ShieldCheck size={22} /> অপূর্নতা অ্যাডমিন
            </h1>
            <p className="text-xs text-gray-500">পেমেন্ট, ইউজার ও রিপোর্ট</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void loadAll()} className="p-2 rounded-xl bg-orange-50 text-orange-600" aria-label="রিফ্রেশ">
              <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={() => void handleLogout()} className="p-2 rounded-xl bg-gray-50 text-gray-500" aria-label="লগআউট">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-5 pt-6 space-y-6">
        {msg && <p className="rounded-xl bg-red-50 text-red-600 text-sm px-4 py-2">{msg}</p>}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="রিয়েলটাইম হিসাব">
          {[
            ['Platform income', cashMetrics.income],
            ['Group B earning', cashMetrics.listenerEarnings],
            ['Free subsidy', cashMetrics.subsidy],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 p-4 text-white shadow-sm">
              <p className="text-[11px] text-white/80">{label}</p>
              <p className="mt-2 text-xl font-extrabold">৳{(Number(value) / 100).toLocaleString('bn-BD')}</p>
            </div>
          ))}
          <div className="rounded-2xl bg-slate-900 p-4 text-white shadow-sm">
            <p className="text-[11px] text-white/70">Active calls</p>
            <p className="mt-2 text-xl font-extrabold">{cashMetrics.activeCalls.toLocaleString('bn-BD')}</p>
          </div>
        </section>

        {/* Top-ups */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <h2 className="font-bold flex items-center gap-2">
            <Coins size={18} className="text-orange-600" /> কয়েন ক্রয় রিকোয়েস্ট
            <span className="text-xs font-normal text-gray-400">({pendingTopups.length} টি অপেক্ষমাণ)</span>
          </h2>
          {pendingTopups.length === 0 ? (
            <p className="text-sm text-gray-500 mt-4">কোনো অপেক্ষমাণ রিকোয়েস্ট নেই।</p>
          ) : (
            <div className="mt-4 space-y-2">
              {pendingTopups.map((t) => (
                <div key={t.id} className="rounded-xl border border-gray-100 p-3">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold">
                        {t.profiles?.nickname || 'ইউজার'} — {t.coins} কয়েন · ৳ {t.amount_bdt}
                      </p>
                      <p className="text-[11px] text-gray-400 mt-0.5 break-all">
                        {t.method} · {t.sender_number} · TrxID {t.transaction_id} · {timeAgoBn(t.created_at)}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => void run(t.id, 'approve_topup', { p_request_id: t.id })}
                        disabled={acting === t.id}
                        className="p-2 rounded-lg bg-green-50 text-green-600"
                        aria-label="অনুমোদন"
                      >
                        {acting === t.id ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                      </button>
                      <button
                        onClick={() => void run(t.id, 'reject_topup', { p_request_id: t.id })}
                        disabled={acting === t.id}
                        className="p-2 rounded-lg bg-red-50 text-red-600"
                        aria-label="বাতিল"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                  <TopupChat topupId={t.id} ownerId={t.user_id} isAdmin />
                </div>
              ))}
            </div>
          )}

          {doneTopups.length > 0 && (
            <div className="mt-3 space-y-1">
              {doneTopups.slice(0, 8).map((t) => (
                <p key={t.id} className="text-[11px] text-gray-400">
                  {t.coins} কয়েন — {t.status === 'approved' ? 'অনুমোদিত' : 'বাতিল'}
                </p>
              ))}
            </div>
          )}
        </section>

        {/* Payouts */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <h2 className="font-bold flex items-center gap-2">
            <ArrowUpFromLine size={18} className="text-orange-600" /> উত্তোলন রিকোয়েস্ট
            <span className="text-xs font-normal text-gray-400">({pendingPayouts.length} টি অপেক্ষমাণ)</span>
          </h2>
          {pendingPayouts.length === 0 ? (
            <p className="text-sm text-gray-500 mt-4">কোনো অপেক্ষমাণ রিকোয়েস্ট নেই।</p>
          ) : (
            <div className="mt-4 space-y-2">
              {pendingPayouts.map((p) => (
                <div key={p.id} className="rounded-xl border border-gray-100 p-3">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold">
                        {p.profiles?.nickname || 'ইউজার'} — {p.coins} কয়েন
                      </p>
                      <p className="text-[11px] text-gray-400 mt-0.5 break-all">
                        {p.method} · {p.account_number} · {timeAgoBn(p.created_at)}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => void run(p.id, 'approve_payout', { p_request_id: p.id })}
                        disabled={acting === p.id}
                        className="p-2 rounded-lg bg-green-50 text-green-600"
                        aria-label="পরিশোধ"
                      >
                        {acting === p.id ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                      </button>
                      <button
                        onClick={() => void run(p.id, 'reject_payout', { p_request_id: p.id })}
                        disabled={acting === p.id}
                        className="p-2 rounded-lg bg-red-50 text-red-600"
                        aria-label="বাতিল"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reports */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <h2 className="font-bold flex items-center gap-2">
            <Flag size={18} className="text-orange-600" /> রিপোর্ট
          </h2>
          {reports.length === 0 ? (
            <p className="text-sm text-gray-500 mt-4">কোনো রিপোর্ট নেই।</p>
          ) : (
            <div className="mt-4 space-y-2">
              {reports.map((r) => (
                <div key={r.id} className="rounded-xl border border-gray-100 p-3">
                  <p className="text-sm">{r.reason}</p>
                  <p className="text-[11px] text-gray-400 mt-1">{timeAgoBn(r.created_at)} · {r.status}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Users */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <h2 className="font-bold flex items-center gap-2">
            <Users size={18} className="text-orange-600" /> ইউজার
          </h2>
          <input value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="নাম বা ইউজার আইডি দিয়ে খুঁজুন" className="mt-4 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-orange-400" />
          <div className="mt-4 space-y-2">
            {visibleUsers.map((u) => (
              <div key={u.id} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2">
                <div>
                  <p className="text-sm font-medium">
                    {u.nickname}
                    <span className="ml-2 text-[11px] text-gray-400">
                      {u.role === 'b' ? 'দল বি' : u.role === 'admin' ? 'অ্যাডমিন' : 'দল এ'}
                    </span>
                  </p>
                  <p className="text-[11px] text-gray-400">
                    ব্যালেন্স: {u.wallets?.[0]?.balance ?? 0} কয়েন
                  </p>
                </div>
                {u.is_verified && <Ban size={14} className="text-green-500" aria-label="ভেরিফায়েড" />}
              </div>
            ))}
            {visibleUsers.length === 0 && <p className="text-sm text-gray-500">কোনো ইউজার পাওয়া যায়নি।</p>}
          </div>
        </section>

        <footer className="text-center pt-2">
          <p className="text-xs text-gray-400">Opurnota © 2026</p>
        </footer>
      </div>
    </main>
  );
}

export default function AdminPage() {
  return (
    <RequireAuth>
      <AdminContent />
    </RequireAuth>
  );
}
