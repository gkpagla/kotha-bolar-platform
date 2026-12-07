'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  package_name: string | null;
  method: string | null;
  transaction_id: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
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

function timeAgoBn(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'এইমাত্র';
  if (mins < 60) return `${mins} মিনিট আগে`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ঘণ্টা আগে`;
  return new Date(iso).toLocaleDateString('bn-BD');
}

function AdminPasswordForm() {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = String(values.get('password'));
    if (password !== values.get('confirmation')) {
      setMessage('দুইবার একই পাসওয়ার্ড দিন।');
      return;
    }
    setSaving(true);
    setMessage('');
    const { error } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (error) setMessage('পাসওয়ার্ড পরিবর্তন হয়নি। নতুন পাসওয়ার্ড দিয়ে চেষ্টা করুন।');
    else {
      form.reset();
      setMessage('পাসওয়ার্ড পরিবর্তন হয়েছে।');
    }
  }

  return (
    <details className="rounded-2xl border border-gray-100 bg-white p-5">
      <summary className="cursor-pointer font-bold">অ্যাডমিন পাসওয়ার্ড পরিবর্তন</summary>
      <form onSubmit={changePassword} className="mt-3 grid gap-3">
        <label className="grid gap-1 text-sm">নতুন পাসওয়ার্ড (অন্তত ১৬ অক্ষর)
          <input type="password" name="password" autoComplete="new-password" minLength={16} required
            className="rounded border px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm">নতুন পাসওয়ার্ড আবার লিখুন
          <input type="password" name="confirmation" autoComplete="new-password" minLength={16} required
            className="rounded border px-3 py-2" />
        </label>
        <button type="submit" disabled={saving} className="rounded bg-orange-600 px-3 py-2 text-white">পাসওয়ার্ড সংরক্ষণ করুন</button>
        {message && <p role="status" className="text-sm">{message}</p>}
      </form>
    </details>
  );
}

function AdminContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();

  const [isAdmin, setIsAdmin] = useState(false);
  const [checking, setChecking] = useState(true);

  const [topupLoadError, setTopupLoadError] = useState(false);
  const [openTopupId, setOpenTopupId] = useState<string | null>(null);
  const [topups, setTopups] = useState<TopupRow[]>([]);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [{ data: tops, error: topsError }, { data: pays }, { data: reps }, { data: usrs }] = await Promise.all([
      supabase
        .from('topup_requests')
        .select('id, user_id, amount_bdt, coins, package_name, method, transaction_id, status, created_at')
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
    ]);
    setTopupLoadError(Boolean(topsError));
    if (tops) setTopups(tops);
    setPayouts((pays as PayoutRow[]) || []);
    setReports(reps || []);
    setUsers((usrs as UserRow[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const check = async () => {
      const { data } = await supabase.rpc('is_admin');
      setIsAdmin(data === true);
      setChecking(false);
      if (data === true) void loadAll();
      else if (profile?.role === 'admin') router.replace('/login');
    };
    void check();
  }, [loadAll, profile?.role, router]);

  useEffect(() => {
    if (!isAdmin) return;
    const channel = supabase.channel('admin-topup-requests')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'topup_requests',
      }, () => void loadAll())
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void loadAll();
      });
    return () => { void supabase.removeChannel(channel); };
  }, [isAdmin, loadAll]);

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

  return (
    <main className="min-h-screen bg-[#f7f7fb] text-gray-900 pb-10">
      <header className="bg-white border-b border-gray-100 px-5 py-4">
        <div className="max-w-2xl mx-auto flex justify-between items-center">
          <div>
            <h1 className="text-xl font-extrabold text-orange-600 flex items-center gap-2">
              <ShieldCheck size={22} /> অ্যাডমিন প্যানেল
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

        <AdminPasswordForm />

        {/* Top-ups */}
        <section className="bg-white rounded-2xl p-5 border border-gray-100">
          <h2 className="font-bold flex items-center gap-2">
            <Coins size={18} className="text-orange-600" /> কয়েন ক্রয় রিকোয়েস্ট
            <span className="text-xs font-normal text-gray-400">({pendingTopups.length} টি অপেক্ষমাণ)</span>
          </h2>
          {topupLoadError && <p role="alert" className="mt-3 text-sm text-red-600">পেমেন্ট রিকোয়েস্ট লোড হয়নি।</p>}
          {!topupLoadError && topups.length === 0 && (
            <p className="mt-4 text-sm text-gray-500">কোনো রিকোয়েস্ট নেই।</p>
          )}
          <div className="mt-4 space-y-2">
            {topups.map((request) => {
              const pending = request.status === 'pending';
              const isOpen = openTopupId === request.id;
              return (
                <div key={request.id} className="rounded-xl border border-gray-100 p-3">
                  <button type="button" aria-expanded={isOpen}
                    onClick={() => setOpenTopupId(isOpen ? null : request.id)}
                    className="w-full text-left text-sm font-semibold">
                    {request.package_name && request.package_name + ' · '}
                    {request.coins} কয়েন · ৳ {request.amount_bdt} · {pending ? 'অপেক্ষমাণ' : request.status === 'approved' ? 'অনুমোদিত' : 'বাতিল'}
                  </button>
                  <p className="mt-2 break-all text-xs text-gray-600">
                    {request.id} · {timeAgoBn(request.created_at)}
                  </p>
                  {request.transaction_id && (
                    <p className="mt-1 text-xs text-gray-600">{request.method} · {request.transaction_id}</p>
                  )}
                  {isOpen && <TopupChat topupId={request.id} isAdmin readOnly={!pending} />}
                  {isOpen && pending && (
                    <form className="mt-3 space-y-2" onSubmit={(event) => {
                      event.preventDefault();
                      const payment = new FormData(event.currentTarget);
                      void run(request.id, 'approve_topup', {
                        p_request_id: request.id,
                        p_method: payment.get('method'),
                        p_transaction_id: payment.get('reference'),
                      });
                    }}>
                      <label className="block text-xs font-medium">
                        পেমেন্ট মাধ্যম
                        <select name="method" defaultValue={request.method ?? 'bkash'} className="ml-2 rounded border px-2 py-1">
                          <option value="bkash">বিকাশ</option>
                          <option value="nagad">নগদ</option>
                          <option value="rocket">রকেট</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        যাচাইকৃত ট্রানজেকশন আইডি
                        <input name="reference" required pattern="[A-Za-z0-9]{4,40}" defaultValue={request.transaction_id ?? ''}
                          className="mt-1 block w-full rounded border px-2 py-1" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" disabled={acting === request.id} className="rounded bg-green-50 px-3 py-2 text-sm text-green-700">
                          পেমেন্ট যাচাই করে অনুমোদন
                        </button>
                        <button type="button" disabled={acting === request.id} className="rounded bg-red-50 px-3 py-2 text-sm text-red-700"
                          onClick={() => void run(request.id, 'reject_topup', { p_request_id: request.id })}>
                          বাতিল
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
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
          <div className="mt-4 space-y-2">
            {users.map((u) => (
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
          </div>
        </section>

        <footer className="text-center pt-2">
          <p className="text-xs text-gray-400">Kotha Bolar Platform © 2026</p>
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
