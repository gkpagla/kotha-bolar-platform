'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDownToLine, ArrowLeft, CheckCircle2, ChevronRight, Clock3, Coins,
  Flag, Inbox, Loader2, LogOut, RefreshCw, Search, Settings2, ShieldCheck, Users, XCircle,
} from 'lucide-react';

import AdminUserDirectory from '@/components/admin-user-directory';
import { RequireAuth } from '@/components/tab-bar';
import TopupChat from '@/components/topup-chat';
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
  { id: 'inbox', label: 'পেমেন্ট ইনবক্স', icon: Inbox },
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

function PaymentInbox({ refresh }: { refresh: number }) {
  const [requests, setRequests] = useState<Topup[]>([]);
  const [counts, setCounts] = useState<Record<RequestStatus, number> | null>(null);
  const [filter, setFilter] = useState<RequestStatus>('pending');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const results = await Promise.all((['pending', 'approved', 'rejected'] as const).map((state) =>
      supabase.from('topup_requests').select(fields, { count: 'exact' }).eq('status', state).order('created_at', { ascending: false }).limit(50),
    ));
    const failed = results.some((result) => result.error);
    setError(failed);
    if (!failed) {
      const [pending, approved, rejected] = results;
      setCounts({ pending: pending.count ?? 0, approved: approved.count ?? 0, rejected: rejected.count ?? 0 });
      setRequests(results.flatMap((result) => (result.data ?? []) as Topup[]));
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load, refresh]);
  useEffect(() => {
    const channel = supabase.channel('admin-payment-inbox')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'topup_requests' }, () => void load())
      .subscribe((state) => { if (state === 'SUBSCRIBED') void load(); });
    return () => { void supabase.removeChannel(channel); };
  }, [load]);

  const query = search.trim().toLowerCase();
  const filtered = requests.filter((request) => request.status === filter &&
    (!query || [request.id, request.user_id, request.package_name, request.transaction_id].some((value) => value?.toLowerCase().includes(query))));
  const selected = requests.find((request) => request.id === selectedId);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {(Object.entries(status) as [RequestStatus, typeof status.pending][]).map(([key, item]) => (
          <button type="button" key={key} aria-pressed={key === filter}
            onClick={() => { setFilter(key); setSelectedId(null); }}
            className={`rounded-2xl border bg-white p-3 text-left sm:px-5 sm:py-4 ${key === filter ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200'}`}>
            <span className={`mb-2 inline-flex rounded-lg p-1.5 ${item.tone}`}><item.icon size={16} /></span>
            <span className="block text-xl font-bold text-slate-950 sm:text-2xl">{counts ? number.format(counts[key]) : '—'}</span>
            <span className="block text-xs font-semibold text-slate-600 sm:text-sm">{item.label}</span>
          </button>
        ))}
      </div>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <section className={`min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white ${selected ? 'hidden lg:block' : ''}`}>
          <div className="space-y-3 border-b border-slate-100 p-4 sm:p-5">
            <h2 className="text-lg font-bold">{status[filter].label} রিকোয়েস্ট</h2>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3">
              <Search size={16} className="shrink-0 text-slate-500" />
              <input aria-label="রিকোয়েস্ট খুঁজুন" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="আইডি, প্যাকেজ বা TrxID"
                className="w-full min-w-0 bg-transparent py-2.5 text-sm focus:outline-none" />
            </label>
            {counts && counts[filter] > 50 && <p className="text-xs text-slate-600">সর্বশেষ ৫০টি রিকোয়েস্ট দেখানো হচ্ছে।</p>}
          </div>
          {error ? <p className="p-5 text-sm text-rose-800" role="alert">ইনবক্স লোড করা যায়নি।</p> : filtered.length === 0 ? (
            <div className="grid justify-items-center gap-2 px-4 py-12 text-center">
              <span className="rounded-2xl bg-indigo-50 p-4 text-indigo-700"><Inbox size={27} /></span>
              <p className="mt-1 text-sm font-bold">{loading ? 'রিকোয়েস্ট লোড হচ্ছে…' : 'কোনো রিকোয়েস্ট নেই'}</p>
              {!loading && !query && filter === 'pending' && <p className="max-w-xs text-sm text-slate-600">গ্রাহক কয়েন প্যাকেজ বেছে নিলে রিকোয়েস্ট ও চ্যাট এখানে আসবে।</p>}
            </div>
          ) : <ul className="max-h-[40rem] divide-y divide-slate-100 overflow-y-auto">
            {filtered.map((request) => (
              <li key={request.id}>
                <button aria-expanded={request.id === selectedId} onClick={() => setSelectedId(request.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-slate-50 ${request.id === selectedId ? 'bg-indigo-50' : ''}`}>
                  <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700"><Coins size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{request.package_name ?? 'কয়েন প্যাকেজ'}</span>
                    <span className="text-xs text-slate-600">{number.format(request.coins)} কয়েন · {request.id.slice(0, 8)}</span>
                  </span>
                  <span className="shrink-0 text-sm font-bold tabular-nums">৳{number.format(request.amount_bdt)}</span>
                  <ChevronRight size={16} className="shrink-0 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>}
        </section>

        {selected ? (
          <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 p-4 sm:p-5">
              <button type="button" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 lg:hidden" onClick={() => setSelectedId(null)}><ArrowLeft size={17} /> ইনবক্সে ফিরুন</button>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h2 className="text-lg font-bold">{selected.package_name ?? 'কয়েন প্যাকেজ'}</h2><p className="text-sm text-slate-600">{number.format(selected.coins)} কয়েন · ৳{number.format(selected.amount_bdt)}</p></div>
                <span className={`rounded-full px-3 py-1 text-xs font-medium ${status[selected.status].tone}`}>{status[selected.status].label}</span>
              </div>
              <p className="mt-3 break-all text-xs text-slate-600">ইউজার আইডি {selected.user_id}</p>
              <p className="mt-1 break-all text-xs text-slate-600">রিকোয়েস্ট আইডি {selected.id} · {date.format(new Date(selected.created_at))}</p>
            </div>
            <div className="p-3 pb-4 sm:px-5"><TopupChat key={selected.id} topupId={selected.id} isAdmin readOnly={selected.status !== 'pending'} /></div>
            <PaymentReview key={selected.id} request={selected} onUpdate={() => void load()} />
          </section>
        ) : <div className="hidden min-h-60 place-items-center rounded-2xl border border-dashed border-slate-300 text-sm text-slate-600 lg:grid">চ্যাট খুলতে একটি রিকোয়েস্ট বেছে নিন।</div>}
      </div>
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
          {view === 'inbox' && <PaymentInbox refresh={refresh} />}
          {view === 'users' && <AdminUserDirectory refresh={refresh} />}
          {(view === 'payouts' || view === 'reports') && <OperationsList key={view} view={view} refresh={refresh} />}
          {view === 'settings' && <AdminPasswordForm />}
        </main>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return <RequireAuth><AdminContent /></RequireAuth>;
}
