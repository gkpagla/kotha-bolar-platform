'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDownToLine, ArrowLeft, CheckCircle2, ChevronRight, Clock3, Coins,
  Flag, Inbox, Loader2, LogOut, RefreshCw, Search, Settings2, ShieldCheck, Users, XCircle,
} from 'lucide-react';

import AdminWithdrawals from '@/components/admin-withdrawals';
import AdminUserDirectory from '@/components/admin-user-directory';
import { RequireAuth } from '@/components/tab-bar';
import SupportChat from '@/components/support-chat';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

type RequestStatus = 'pending' | 'approved' | 'rejected';
type View = 'inbox' | 'users' | 'payouts' | 'reports' | 'settings';

type Topup = {
  id: string;
  user_id: string;
  amount_bdt: number;
  coins: number;
  package_name: string | null;
  method: string | null;
  transaction_id: string | null;
  status: RequestStatus;
  created_at: string;
};

type Payout = { id: string; coins: number; method: string; status: string; created_at: string };
type Report = { id: string; reason: string; status: string; created_at: string };

const views = [
  { id: 'inbox', label: 'লাইভ চ্যাট', icon: Inbox },
  { id: 'users', label: 'ইউজার', icon: Users },
  { id: 'payouts', label: 'উত্তোলন', icon: ArrowDownToLine },
  { id: 'reports', label: 'রিপোর্ট', icon: Flag },
  { id: 'settings', label: 'সেটিংস', icon: Settings2 },
] as const;

const status = {
  pending: { label: 'অপেক্ষমাণ', tone: 'bg-amber-100 text-amber-900', icon: Clock3 },
  approved: { label: 'অনুমোদিত', tone: 'bg-teal-100 text-teal-900', icon: CheckCircle2 },
  rejected: { label: 'বাতিল', tone: 'bg-rose-100 text-rose-900', icon: XCircle },
};

const methods = { bkash: 'বিকাশ', nagad: 'নগদ', rocket: 'রকেট' } as const;
const number = new Intl.NumberFormat('bn-BD');
const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const fields = 'id,user_id,amount_bdt,coins,package_name,method,transaction_id,status,created_at';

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

function PaymentReview({ request, onUpdate }: { request: Topup; onUpdate: () => void }) {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || request.status !== 'pending' || !mode) return;
    const payment = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const { error } = mode === 'approve'
      ? await supabase.rpc('approve_topup', {
        p_request_id: request.id,
        p_method: payment.get('method'),
        p_transaction_id: String(payment.get('reference')).trim(),
      })
      : await supabase.rpc('reject_topup', { p_request_id: request.id });
    setBusy(false);
    if (error) {
      if (error.message.includes('reference already used')) setError('এই ট্রানজেকশন আইডিতে আগে কয়েন যোগ হয়েছে।');
      else if (error.message.includes('already processed')) {
        setError('রিকোয়েস্টটি আগেই প্রক্রিয়া করা হয়েছে।');
        onUpdate();
      } else setError('পেমেন্ট আপডেট করা যায়নি। আবার চেষ্টা করুন।');
    } else {
      setNotice(mode === 'approve' ? number.format(request.coins) + ' কয়েন যোগ হয়েছে।' : 'রিকোয়েস্ট বাতিল হয়েছে।');
      setMode(null);
      onUpdate();
    }
  }

  return (
    <div className="border-t border-slate-200 bg-slate-50 p-4 sm:p-5">
      {notice && <p role="status" className="mb-3 text-sm font-semibold text-teal-800">{notice}</p>}
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-rose-800">{error}</p>}
      {request.status !== 'pending' ? (
        <p className="text-sm text-slate-700">{status[request.status].label}{request.transaction_id && ' · TrxID ' + request.transaction_id}</p>
      ) : mode ? (
        <form onSubmit={finish} className="grid gap-3">
          {mode === 'approve' ? <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold">পেমেন্ট মাধ্যম
                <select name="method" defaultValue={request.method ?? 'bkash'} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5">
                  {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-semibold">যাচাইকৃত ট্রানজেকশন আইডি
                <input name="reference" required pattern="[A-Za-z0-9]{4,40}" autoCapitalize="characters" autoComplete="off"
                  defaultValue={request.transaction_id ?? ''} className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5" />
              </label>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" required className="mt-0.5 h-4 w-4 accent-teal-700" />
              <span>পেমেন্ট অ্যাপে ৳{number.format(request.amount_bdt)} জমা হয়েছে, আমি যাচাই করেছি।</span>
            </label>
          </> : <p className="text-sm">এই পেমেন্ট রিকোয়েস্ট বাতিল করবেন?</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy} className={`rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 ${mode === 'approve' ? 'bg-teal-800' : 'bg-rose-800'}`}>
              {busy ? 'অপেক্ষা করুন…' : mode === 'approve' ? number.format(request.coins) + ' কয়েন যোগ করুন' : 'রিকোয়েস্ট বাতিল করুন'}
            </button>
            <button type="button" disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm" onClick={() => { setMode(null); setError(''); }}>ফিরুন</button>
          </div>
        </form>
      ) : <div className="flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(notice)} onClick={() => setMode('approve')} className="inline-flex items-center gap-2 rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Coins size={17} /> পেমেন্ট যাচাই ও কয়েন যোগ</button>
        <button type="button" disabled={Boolean(notice)} onClick={() => setMode('reject')} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm disabled:opacity-50">বাতিল করুন</button>
      </div>}
    </div>
  );
}

type Thread = { user_id: string; nickname: string; blocked: boolean; last_message_at: string | null };

function UserConversation({ userId, name, status, onUpdated }: {
  userId: string; name: string; status?: Thread; onUpdated: () => void;
}) {
  const [payments, setPayments] = useState<Topup[]>([]);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [error, setError] = useState('');
  const [paymentError, setPaymentError] = useState(false);

  const loadPayments = useCallback(async () => {
    const { data, error } = await supabase.from('topup_requests').select(fields).eq('user_id', userId)
      .order('created_at', { ascending: false });
    setPaymentError(Boolean(error));
    if (!error) setPayments((data ?? []) as Topup[]);
  }, [userId]);

  useEffect(() => {
    void loadPayments();
    const channel = supabase.channel('support-payments-' + userId).on('postgres_changes', {
      event: '*', schema: 'public', table: 'topup_requests', filter: 'user_id=eq.' + userId,
    }, () => void loadPayments()).subscribe((state) => {
      if (state === 'SUBSCRIBED') void loadPayments();
    });
    return () => { void supabase.removeChannel(channel); };
  }, [loadPayments, userId]);

  async function toggleBlock() {
    const blocked = !status?.blocked;
    if (blocked && !window.confirm('এই ইউজারের নতুন কল, রিকোয়েস্ট ও মেসেজ বন্ধ করবেন?')) return;
    setBlocking(true);
    setError('');
    const { error } = await supabase.rpc('admin_set_user_blocked', { p_user_id: userId, p_blocked: blocked });
    setBlocking(false);
    if (error) setError('ব্লক স্ট্যাটাস বদলানো যায়নি।');
    else onUpdated();
  }

  const selectedPayment = payments.find((payment) => payment.id === paymentId);
  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><h2 className="break-words text-lg font-bold">{name}</h2><p className="break-all text-xs text-slate-600">{userId}</p></div>
          <button disabled={blocking} type="button" onClick={() => void toggleBlock()}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40">
            {status?.blocked ? 'আনব্লক করুন' : 'ব্লক করুন'}
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
        {status?.blocked && <p className="mt-2 text-sm text-rose-800">ইউজার ব্লক আছে।</p>}
        <div className="mt-4"><SupportChat userId={userId} admin /></div>
      </div>
      {(payments.length > 0 || paymentError) && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="space-y-2 p-4">
          <h3 className="font-bold">এই ইউজারের পেমেন্ট</h3>
          {paymentError && <p role="alert" className="text-sm text-rose-800">পেমেন্ট রিকোয়েস্ট লোড হয়নি।</p>}
          {payments.map((payment) => (
            <button key={payment.id} type="button" aria-expanded={paymentId === payment.id} onClick={() => setPaymentId(paymentId === payment.id ? null : payment.id)}
              className={`flex w-full flex-wrap justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${paymentId === payment.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200'}`}>
              <span>{payment.package_name ?? 'কয়েন প্যাকেজ'} · {number.format(payment.coins)} কয়েন · ৳{number.format(payment.amount_bdt)}</span>
              <span className="font-semibold">{payment.status === 'pending' ? 'অপেক্ষমাণ' : payment.status === 'approved' ? 'অনুমোদিত' : 'বাতিল'}</span>
            </button>
          ))}
        </div>
        {selectedPayment && <PaymentReview key={selectedPayment.id} request={selectedPayment} onUpdate={() => void loadPayments()} />}
      </section>}
    </div>
  );
}

function SupportInbox({ refresh, selected, onSelect }: {
  refresh: number;
  selected: { id: string; name: string } | null;
  onSelect: (selection: { id: string; name: string } | null) => void;
}) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThread, setActiveThread] = useState<Thread>();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    let query = supabase.from('support_threads').select('user_id,nickname,blocked,last_message_at', { count: 'exact' });
    const value = search.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) query = query.eq('user_id', value);
    else if (value) query = query.ilike('nickname', '%' + value.replace(/[\%_]/g, '\$&') + '%');
    const { data, error, count } = await query.order('last_message_at', { ascending: false, nullsFirst: false })
      .order('user_id').range(offset, offset + 24);
    setError(Boolean(error));
    if (!error) {
      setThreads(data ?? []);
      setCount(count ?? 0);
    }
    setLoading(false);
  }, [offset, search]);

  const selectedId = selected?.id;
  const loadSelected = useCallback(async () => {
    if (!selectedId) return;
    const { data } = await supabase.from('support_threads').select('user_id,nickname,blocked,last_message_at')
      .eq('user_id', selectedId).maybeSingle();
    setActiveThread((current) => data ?? (current?.user_id === selectedId ? current : undefined));
  }, [selectedId]);

  useEffect(() => { void load(); void loadSelected(); }, [load, loadSelected, refresh]);
  useEffect(() => {
    const channel = supabase.channel('admin-support-inbox').on('postgres_changes', {
      event: '*', schema: 'public', table: 'support_threads',
    }, () => { void load(); void loadSelected(); }).subscribe((state) => {
      if (state === 'SUBSCRIBED') { void load(); void loadSelected(); }
    });
    return () => { void supabase.removeChannel(channel); };
  }, [load, loadSelected]);

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
      <section className={`min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white ${selected ? 'hidden lg:block' : ''}`}>
        <label className="flex items-center gap-2 border-b border-slate-100 px-4"><Search size={17} />
          <input aria-label="চ্যাট খুঁজুন" placeholder="নাম বা পূর্ণ ইউজার আইডি" value={search} maxLength={100}
            onChange={(event) => { setSearch(event.target.value); setOffset(0); }} className="min-w-0 flex-1 py-3 text-sm focus:outline-none" />
        </label>
        {error ? <p role="alert" className="p-5 text-sm text-rose-800">ইনবক্স লোড হয়নি।</p>
          : threads.length === 0 ? <div className="grid justify-items-center gap-3 px-4 py-12 text-center">
            <Inbox size={28} className="text-indigo-700" />
            <p className="text-sm text-slate-700">{loading ? 'চ্যাট লোড হচ্ছে…' : 'কোনো চ্যাট নেই। ইউজার তালিকা থেকেও চ্যাট শুরু করতে পারবেন।'}</p>
          </div> : <ul className="divide-y divide-slate-100">
            {threads.map((thread) => (
              <li key={thread.user_id}>
                <button type="button" aria-expanded={selectedId === thread.user_id}
                  onClick={() => { setActiveThread(thread); onSelect({ id: thread.user_id, name: thread.nickname }); }}
                  className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left ${selectedId === thread.user_id ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
                  <span className="min-w-0"><span className="block truncate text-sm font-bold">{thread.nickname}</span>
                    <span className="text-xs text-slate-600">{thread.user_id.slice(0, 8)}{thread.blocked && ' · ব্লক'}</span></span>
                  <ChevronRight size={16} className="shrink-0" />
                </button>
              </li>
            ))}
          </ul>}
        {(offset > 0 || count > 25) && <div className="flex justify-between gap-2 border-t p-3 text-sm">
          <button disabled={loading || offset === 0} onClick={() => setOffset(offset - 25)} className="rounded border px-3 py-1 disabled:opacity-30">আগের</button>
          <button disabled={loading || offset + 25 >= count} onClick={() => setOffset(offset + 25)} className="rounded border px-3 py-1 disabled:opacity-30">পরের</button>
        </div>}
      </section>
      {selected && <div className="min-w-0">
        <button type="button" className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 lg:hidden" onClick={() => onSelect(null)}><ArrowLeft size={17} /> ইনবক্সে ফিরুন</button>
        <UserConversation key={selected.id} userId={selected.id} name={selected.name} status={activeThread?.user_id === selected.id ? activeThread : undefined}
          onUpdated={() => { void load(); void loadSelected(); }} />
      </div>}
    </div>
  );
}

function OperationsList({ view, refresh }: { view: 'payouts' | 'reports'; refresh: number }) {
  const [rows, setRows] = useState<(Payout | Report)[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setRows(null);
    setError(false);
    const query = view === 'payouts'
      ? supabase.from('payout_requests').select('id, coins, method, status, created_at')
      : supabase.from('reports').select('id, reason, status, created_at');
    void query.order('created_at', { ascending: false }).limit(50).then(({ data, error }) => {
      if (!active) return;
      setError(Boolean(error));
      setRows(data ?? []);
    });
    return () => { active = false; };
  }, [view, refresh]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="text-lg font-bold">{view === 'payouts' ? 'সাম্প্রতিক উত্তোলন রিকোয়েস্ট' : 'সাম্প্রতিক রিপোর্ট'}</h2>
      {error ? <p role="alert" className="mt-3 text-sm text-rose-800">তালিকা লোড করা যায়নি।</p>
        : !rows ? <p role="status" className="mt-3 text-sm text-slate-600">তালিকা লোড হচ্ছে…</p>
        : rows.length === 0 ? <p className="mt-3 text-sm text-slate-600">কোনো রেকর্ড নেই।</p>
        : <ul className="mt-3 divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold">{'reason' in row ? row.reason : number.format(row.coins) + ' কয়েন · ' + (methods[row.method as keyof typeof methods] ?? row.method)}</p>
                <p className="mt-1 text-xs text-slate-600">{date.format(new Date(row.created_at))}</p>
              </div>
              <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{{ pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', rejected: 'বাতিল', paid: 'পরিশোধিত', open: 'খোলা', resolved: 'সমাধান হয়েছে', dismissed: 'বন্ধ' }[row.status] ?? row.status}</span>
            </li>
          ))}
        </ul>}
    </section>
  );
}

function AdminContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [view, setView] = useState<View>('inbox');
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    void supabase.rpc('is_admin').then(({ data }) => {
      if (!active) return;
      setAuthorized(data === true);
      if (data !== true && profile?.role === 'admin') router.replace('/login');
    });
    return () => { active = false; };
  }, [profile?.role, router]);

  async function logout() {
    await signOut();
    router.replace('/login');
  }

  if (authorized === null) return <div className="grid min-h-screen place-items-center"><Loader2 aria-label="অনুমতি যাচাই হচ্ছে" className="animate-spin text-indigo-700" /></div>;
  if (!authorized) return (
    <div className="grid min-h-screen place-items-center p-6 text-center">
      <div><p className="font-bold">এই পেজের অনুমতি নেই।</p><button onClick={() => void logout()} className="mt-4 text-indigo-700 underline">লগইনে ফিরুন</button></div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f1f4fa] text-slate-900">
      <header className="bg-[#101730] text-white">
        <div className="mx-auto flex max-w-[90rem] items-center justify-between gap-4 px-4 py-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-500/25 text-indigo-200 ring-1 ring-inset ring-indigo-300/25"><ShieldCheck size={23} /></span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold sm:text-base">কথা বলার প্ল্যাটফর্ম</p>
              <p className="text-xs text-slate-300">অ্যাডমিন প্যানেল</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" title="রিফ্রেশ" aria-label="রিফ্রেশ" onClick={() => setRefresh(refresh + 1)} className="rounded-lg border border-white/20 p-2.5 hover:bg-white/10"><RefreshCw size={17} /></button>
            <button type="button" title="লগআউট" aria-label="লগআউট" onClick={() => void logout()} className="rounded-lg border border-white/20 p-2.5 hover:bg-white/10"><LogOut size={17} /></button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[90rem] lg:grid lg:min-h-[calc(100vh-72px)] lg:grid-cols-[210px_minmax(0,1fr)]">
        <nav aria-label="অ্যাডমিন নেভিগেশন" className="grid grid-cols-5 gap-1 border-b border-slate-200 bg-white px-2 py-2 lg:block lg:border-b-0 lg:border-r lg:p-4">
          {views.map((item) => (
            <button type="button" key={item.id} aria-current={view === item.id ? 'page' : undefined} onClick={() => setView(item.id)}
              className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-center text-[11px] font-semibold lg:mb-1 lg:w-full lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-sm ${view === item.id ? 'bg-indigo-100 text-indigo-950' : 'text-slate-700 hover:bg-slate-100'}`}>
              <item.icon size={17} className="shrink-0" />{item.label}
            </button>
          ))}
        </nav>
        <main className="min-w-0 p-4 sm:p-7">
          <div className="mb-4 sm:mb-6"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{views.find((item) => item.id === view)?.label}</h1></div>
          {view === 'inbox' && <SupportInbox refresh={refresh} selected={selected} onSelect={setSelected} />}
          {view === 'users' && <AdminUserDirectory refresh={refresh} onChat={(id, name) => { setSelected({ id, name }); setView('inbox'); }} />}
          {view === 'payouts' && <AdminWithdrawals refresh={refresh} />}
          {view === 'reports' && <OperationsList view="reports" refresh={refresh} />}
          {view === 'settings' && <AdminPasswordForm />}
        </main>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return <RequireAuth><AdminContent /></RequireAuth>;
}
