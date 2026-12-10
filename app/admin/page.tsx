'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import InstallApp from '@/components/install-app';
import Announcements from '@/components/announcements';
import AdminGroupLedger from '@/components/admin-group-ledger';
import {
  ArrowDownToLine, ArrowLeft, ChevronRight,
  Flag, Inbox, LayoutDashboard, Loader2, LogOut, RefreshCw, Search, Settings2, Users,
} from 'lucide-react';

import AdminCash, { AdminCashSettings, CashQueue, type CashQueueKind } from '@/components/admin-cash';
import AdminUserDirectory from '@/components/admin-user-directory';
import AdminAgora from '@/components/admin-agora';
import { RequireAuth } from '@/components/tab-bar';
import SupportChat from '@/components/support-chat';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import { taka } from '@/lib/money';

type View = 'dashboard' | 'inbox' | 'users' | 'payouts' | 'reports' | 'calls' | 'settings' | 'announcements';

type Report = { id: string; reason: string; status: string; created_at: string };

const views = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', icon: LayoutDashboard },
  { id: 'inbox', label: 'লাইভ চ্যাট', icon: Inbox },
  { id: 'announcements', label: 'ঘোষণা', icon: Inbox },
  { id: 'users', label: 'ইউজার', icon: Users },
  { id: 'payouts', label: 'টাকার হিসাব', icon: ArrowDownToLine },
  { id: 'reports', label: 'রিপোর্ট', icon: Flag },
  { id: 'calls', label: 'কলের হিসাব', icon: LayoutDashboard },
  { id: 'settings', label: 'সেটিংস', icon: Settings2 },
] as const;

const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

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

type Thread = { user_id: string; nickname: string; blocked: boolean; last_message_at: string | null; admin_unread?: boolean };

function UserConversation({ userId, name, status, onUpdated }: {
  userId: string; name: string; status?: Thread; onUpdated: () => void;
}) {
  const [blocking, setBlocking] = useState(false);
  const [error, setError] = useState('');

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
      <CashQueue key={userId} kind="deposit" userId={userId} refresh={0} />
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
  const [readFilter, setReadFilter] = useState<'all' | 'read' | 'unread'>('all');
  const latestLoad = useRef(0);
  const [offset, setOffset] = useState(0);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    setLoading(true);
    let query = supabase.from('support_threads').select('user_id,nickname,blocked,last_message_at,admin_unread', { count: 'exact' });
    if (readFilter !== 'all') query = query.eq('admin_unread', readFilter === 'unread');
    const value = search.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) query = query.eq('user_id', value);
    else if (value) query = query.ilike('nickname', '%' + value.replace(/[\%_]/g, '\$&') + '%');
    const { data, error, count } = await query.order('last_message_at', { ascending: false, nullsFirst: false })
      .order('user_id').range(offset, offset + 24);
    if (request !== latestLoad.current) return;
    setError(Boolean(error));
    if (!error) {
      setThreads(data ?? []);
      setCount(count ?? 0);
    }
    setLoading(false);
  }, [offset, search, readFilter]);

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
    const onRead = () => void load();
    window.addEventListener('support-read', onRead);
    return () => { latestLoad.current++; window.removeEventListener('support-read', onRead); void supabase.removeChannel(channel); };
  }, [load, loadSelected]);

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
      <section className={`min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white ${selected ? 'hidden lg:block' : ''}`}>
        <label className="flex items-center gap-2 border-b border-slate-100 px-4"><Search size={17} />
          <input aria-label="চ্যাট খুঁজুন" placeholder="নাম বা পূর্ণ ইউজার আইডি" value={search} maxLength={100}
            onChange={(event) => { setSearch(event.target.value); setOffset(0); }} className="min-w-0 flex-1 py-3 text-sm focus:outline-none" />
        </label>
        <div role="group" aria-label="চ্যাট পড়ার অবস্থা" className="flex flex-wrap gap-2 border-b px-4 py-2">
          {([['all', 'সব'], ['read', 'পড়া'], ['unread', 'না-পড়া']] as const).map(([value, label]) => <button key={value}
            type="button" aria-pressed={readFilter === value} onClick={() => { setReadFilter(value); setOffset(0); }}
            className="min-h-10 rounded-lg border px-3 text-sm font-semibold aria-pressed:bg-indigo-950 aria-pressed:text-white">{label}</button>)}
        </div>
        {error ? <p role="alert" className="p-5 text-sm text-rose-800">ইনবক্স লোড হয়নি।</p>
          : threads.length === 0 ? <div className="grid justify-items-center gap-3 px-4 py-12 text-center">
            <Inbox size={28} className="text-indigo-700" />
            <p className="text-sm text-slate-700">{loading ? 'চ্যাট লোড হচ্ছে…' : readFilter === 'all' ? 'কোনো চ্যাট নেই। ইউজার তালিকা থেকেও চ্যাট শুরু করতে পারবেন।' : 'এই ফিল্টারে কোনো চ্যাট নেই।'}</p>
          </div> : <ul className="divide-y divide-slate-100">
            {threads.map((thread) => (
              <li key={thread.user_id}>
                <button type="button" aria-expanded={selectedId === thread.user_id}
                  onClick={() => { setActiveThread(thread); onSelect({ id: thread.user_id, name: thread.nickname }); }}
                  className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left ${selectedId === thread.user_id ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
                  <span className="min-w-0"><span className="block truncate text-sm font-bold">{thread.nickname}</span>
                    <span className="text-xs text-slate-600">{thread.user_id.slice(0, 8)}{thread.blocked && ' · ব্লক'}</span></span>
                  {thread.admin_unread ? <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900">না-পড়া</span> : <ChevronRight size={16} className="shrink-0" />}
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

function ReportsList({ refresh }: { refresh: number }) {
  const [rows, setRows] = useState<Report[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setRows(null);
    setError(false);
    const query = supabase.from('reports').select('id, reason, status, created_at');
    void query.order('created_at', { ascending: false }).limit(50).then(({ data, error }) => {
      if (!active) return;
      setError(Boolean(error));
      setRows(data ?? []);
    });
    return () => { active = false; };
  }, [refresh]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="text-lg font-bold">সাম্প্রতিক রিপোর্ট</h2>
      {error ? <p role="alert" className="mt-3 text-sm text-rose-800">তালিকা লোড করা যায়নি।</p>
        : !rows ? <p role="status" className="mt-3 text-sm text-slate-600">তালিকা লোড হচ্ছে…</p>
        : rows.length === 0 ? <p className="mt-3 text-sm text-slate-600">কোনো রেকর্ড নেই।</p>
        : <ul className="mt-3 divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold">{row.reason}</p>
                <p className="mt-1 text-xs text-slate-600">{date.format(new Date(row.created_at))}</p>
              </div>
              <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{{ pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', rejected: 'বাতিল', paid: 'পরিশোধিত', open: 'খোলা', resolved: 'সমাধান হয়েছে', dismissed: 'বন্ধ' }[row.status] ?? row.status}</span>
            </li>
          ))}
        </ul>}
    </section>
  );
}

type Period = 'today' | 'month' | 'pick' | 'custom';
type Range = { from: string; to: string };
type Summary = { selection: string; totals: Record<string, number>; shown: Range; updated: Date };

const periods: { id: Period; label: string }[] = [
  { id: 'today', label: 'আজ' },
  { id: 'month', label: 'চলতি মাস' },
  { id: 'pick', label: 'নির্দিষ্ট মাস' },
  { id: 'custom', label: 'তারিখ থেকে তারিখ' },
];
const periodTitles: Record<Period, string> = {
  today: 'আজকের হিসাব', month: 'চলতি মাসের হিসাব', pick: 'নির্বাচিত মাসের হিসাব', custom: 'নির্বাচিত সময়ের হিসাব',
};

// Keep these limits in sync with admin_cash_summary_range in the migration.
const MIN_DAY = '2020-01-01';
const MAX_DAYS = 366;
const tooOld = 'এত পুরোনো তারিখের হিসাব দেখা যায় না।';
const dhakaParts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayLabel = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'UTC' });

function dhakaToday() {
  const parts = Object.fromEntries(dhakaParts.formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function validDay(value: string) {
  const time = Date.parse(value + 'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function resolveRange(mode: Period, month: string, from: string, to: string, today: string): Range | { error: string } {
  if (mode === 'today') return { from: today, to: today };
  if (mode === 'month') return { from: today.slice(0, 7) + '-01', to: today };
  if (mode === 'pick') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'মাস বাছাই করুন।' };
    if (month > today.slice(0, 7)) return { error: 'ভবিষ্যতের মাস বাছাই করা যাবে না।' };
    const first = month + '-01';
    if (first < MIN_DAY) return { error: tooOld };
    const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const last = month + '-' + String(lastDay).padStart(2, '0');
    return { from: first, to: last < today ? last : today };
  }
  if (!validDay(from) || !validDay(to)) return { error: 'শুরু ও শেষের তারিখ দিন।' };
  if (from > to) return { error: 'শুরুর তারিখ শেষের তারিখের পরে হতে পারবে না।' };
  if (to > today) return { error: 'ভবিষ্যতের তারিখ বাছাই করা যাবে না।' };
  if (from < MIN_DAY) return { error: tooOld };
  const span = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
  if (span > MAX_DAYS) return { error: `একবারে সর্বোচ্চ ${MAX_DAYS} দিনের হিসাব দেখা যাবে।` };
  return { from, to };
}

function rangeLabel({ from, to }: Range) {
  const format = (value: string) => dayLabel.format(new Date(value + 'T00:00:00Z'));
  return from === to ? format(from) : `${format(from)} – ${format(to)}`;
}

const shortcuts: { view: View; kind?: CashQueueKind; label: string; icon: typeof Inbox }[] = [
  { view: 'payouts', kind: 'deposit', label: 'জমা রিকোয়েস্ট', icon: ArrowDownToLine },
  { view: 'payouts', kind: 'withdrawal', label: 'উত্তোলন রিকোয়েস্ট', icon: ArrowDownToLine },
  { view: 'inbox', label: 'লাইভ চ্যাট', icon: Inbox },
  { view: 'users', label: 'ইউজার', icon: Users },
  { view: 'reports', label: 'রিপোর্ট', icon: Flag },
];

function AdminDashboard({ refresh, onOpen }: { refresh: number; onOpen: (view: View, kind?: CashQueueKind) => void }) {
  const [mode, setMode] = useState<Period>('today');
  const [month, setMonth] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<Summary | null>(null);
  const [failure, setFailure] = useState<{ selection: string; message: string } | null>(null);

  const today = dhakaToday();
  const selection = [mode, month, from, to].join('|');
  const checked = resolveRange(mode, month, from, to, today);
  const invalid = 'error' in checked ? checked.error : '';
  // Results and errors belong to the selection that produced them; anything else is hidden.
  const current = result?.selection === selection ? result : null;
  const failed = failure?.selection === selection ? failure.message : '';

  useEffect(() => {
    let active = true;
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      const range = resolveRange(mode, month, from, to, dhakaToday());
      if ('error' in range) return;
      loading = true;
      const { data, error } = await supabase.rpc('admin_cash_summary_range', { p_from: range.from, p_to: range.to });
      loading = false;
      if (!active) return;
      if (error || !Array.isArray(data)) {
        setFailure({ selection, message: error?.code === '22023' ? 'তারিখের সীমা সঠিক নয়।' : 'হিসাব আপডেট করা যায়নি।' });
        return;
      }
      setFailure(null);
      setResult({ selection, totals: Object.fromEntries(data.map((row) => [row.kind, Number(row.paisa)])), shown: range, updated: new Date() });
    }
    void load();
    const interval = window.setInterval(load, 15000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', load);
    };
  }, [refresh, selection, mode, month, from, to]);

  function choose(next: Period) {
    if (next === 'pick' && !month) setMonth(today.slice(0, 7));
    if (next === 'custom' && !from && !to) { setFrom(today); setTo(today); }
    setMode(next);
  }

  const totals = current?.totals;
  const cards = [
    { label: 'প্ল্যাটফর্মের নিট কল আয়', value: totals?.platform },
    { label: 'গ্রুপ A-এর কল চার্জ', value: totals ? -(totals.charge ?? 0) : undefined },
    { label: 'গ্রুপ B-এর কল আয়', value: totals?.earning },
    { label: 'পরিশোধিত উত্তোলন', value: totals?.paid },
  ];
  const inputClass = 'rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal';
  const label = current?.shown ?? ('error' in checked ? null : checked);
  return <section aria-label="আজকের হিসাব ও শর্টকাট" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
    <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      <h2 className="text-lg font-bold">{periodTitles[mode]}</h2>
      <p className="mt-1 text-sm text-slate-700">{label ? rangeLabel(label) : 'সময় বাছাই করুন'} · বাংলাদেশ সময়</p>
      <p className="text-xs text-slate-600">{current ? `শেষ সফল আপডেট ${date.format(current.updated)}` : 'এখনো আপডেট হয়নি'}</p>
      {invalid && <p role="alert" className="mt-2 text-sm text-rose-800">{invalid}</p>}
      {!invalid && failed && <p role="alert" className="mt-2 text-sm text-rose-800">{failed}</p>}
      {!invalid && !failed && !current && <p role="status" className="mt-2 text-sm text-slate-600">হিসাব লোড হচ্ছে…</p>}
    </div>
    <div role="group" aria-label="সময়সীমা" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-1">
        {periods.map((item) => <button type="button" key={item.id} aria-pressed={mode === item.id} onClick={() => choose(item.id)}
          className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold ${mode === item.id ? 'border-indigo-950 bg-indigo-950 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}>{item.label}</button>)}
      </div>
      {mode === 'pick' && <label className="mt-3 grid gap-1 text-sm font-semibold">মাস
        <input type="month" value={month} min={MIN_DAY.slice(0, 7)} max={today.slice(0, 7)} placeholder="YYYY-MM"
          onChange={(event) => setMonth(event.target.value)} className={inputClass} />
      </label>}
      {mode === 'custom' && <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <label className="grid gap-1 text-sm font-semibold">শুরুর তারিখ
          <input type="date" value={from} min={MIN_DAY} max={today} onChange={(event) => setFrom(event.target.value)} className={inputClass} />
        </label>
        <label className="grid gap-1 text-sm font-semibold">শেষের তারিখ (এই দিনসহ)
          <input type="date" value={to} min={MIN_DAY} max={today} onChange={(event) => setTo(event.target.value)} className={inputClass} />
        </label>
      </div>}
    </div>
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4 lg:col-start-1 lg:row-start-2">
      {cards.map(({ label, value }, index) => <div key={label} className={`min-w-0 rounded-2xl border p-4 ${index === 0 ? 'border-indigo-950 bg-indigo-950 text-white' : 'border-slate-200 bg-white'}`}>
        <dt className="text-sm">{label}</dt>
        <dd className="mt-2 break-words text-xl font-bold tabular-nums">{totals ? taka(value ?? 0) : '—'}</dd>
      </div>)}
    </dl>
    <nav aria-label="দ্রুত শর্টকাট" className="min-w-0 lg:col-span-2 lg:row-start-3">
      <h3 className="mb-2 text-sm font-bold text-slate-700">শর্টকাট</h3>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shortcuts.map(({ view, kind, label, icon: Icon }) => <li key={kind ?? view}>
          <button type="button" onClick={() => onOpen(view, kind)}
            className="flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left text-sm font-bold hover:bg-slate-50">
            <span className="flex min-w-0 items-center gap-2"><Icon size={18} className="shrink-0 text-indigo-700" /><span>{label}</span></span>
            <ChevronRight size={16} className="shrink-0" />
          </button>
        </li>)}
      </ul>
    </nav>
  </section>;
}

type CallReport = {
  id: string; media: string; closed_at: string; media_at: string | null;
  stop_at: string | null; paid_seconds: number | null;
  charge: number; earning: number; platform: number;
};

function CallReports({ refresh }: { refresh: number }) {
  const [rows, setRows] = useState<CallReport[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      setFailed(false);
      const calls = await supabase.from('cash_dispatches')
        .select('id,media,closed_at,media_at,stop_at,paid_seconds')
        .eq('state', 'closed').not('accepted_at', 'is', null)
        .order('closed_at', { ascending: false }).limit(30);
      if (!active) return;
      if (calls.error) { setFailed(true); return; }
      if (!calls.data.length) { setRows([]); return; }
      const ledger = await supabase.from('cash_ledger').select('source,kind,paisa')
        .in('source', calls.data.map((call) => call.id)).in('kind', ['charge', 'earning', 'platform']);
      if (!active) return;
      if (ledger.error) { setFailed(true); return; }
      setRows(calls.data.map((call) => {
        const entries = ledger.data.filter((entry) => entry.source === call.id);
        const amount = (kind: string) => Number(entries.find((entry) => entry.kind === kind)?.paisa ?? 0);
        return { ...call, charge: -amount('charge'), earning: amount('earning'), platform: amount('platform') };
      }));
    }
    void load();
    return () => { active = false; };
  }, [refresh]);
  return <section className="rounded-2xl border bg-white p-4">
    <h2 className="font-bold">সাম্প্রতিক ৩০টি গ্রহণ করা কল</h2>
    {failed && <p role="alert" className="mt-3 text-sm text-rose-800">কলের হিসাব লোড হয়নি।</p>}
    {!failed && rows === null && <p className="mt-3 text-sm">লোড হচ্ছে…</p>}
    {rows?.length === 0 && <p className="mt-3 text-sm">কোনো কল পাওয়া যায়নি।</p>}
    <ul className="mt-3 divide-y">{rows?.map((row) => {
      const end = Math.min(Date.parse(row.closed_at), row.stop_at ? Date.parse(row.stop_at) : Infinity);
      const duration = row.media_at ? Math.max(0, Math.floor((end - Date.parse(row.media_at)) / 1000)) : 0;
      return <li key={row.id} className="py-3 text-sm">
        <p className="font-semibold">{row.media === 'video' ? 'ভিডিও' : 'ভয়েস'} · {date.format(new Date(row.closed_at))}</p>
        <p>{row.media_at ? `সংযুক্ত ${duration} সেকেন্ড · পেইড ${row.paid_seconds ?? 0} সেকেন্ড` : 'মিডিয়া সংযোগ হয়নি'}</p>
        <p>চার্জ {taka(row.charge)} · শ্রোতার আয় {taka(row.earning)} · প্ল্যাটফর্মের নিট আয় {taka(row.platform)}</p>
      </li>;
    })}</ul>
  </section>;
}

const activityLabels: Record<string, string> = {
  block: 'ইউজার ব্লক', unblock: 'ইউজার আনব্লক', rate: 'কলের দর পরিবর্তন',
  deposit_approved: 'জমা অনুমোদন', deposit_rejected: 'জমা বাতিল',
  withdrawal_paid: 'উত্তোলন পরিশোধ', withdrawal_rejected: 'উত্তোলন বাতিল',
};

function AdminActivity({ refresh }: { refresh: number }) {
  const [rows, setRows] = useState<{ event: string; target: string; actor: string; occurred_at: string; amount_paisa: number | null }[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void supabase.rpc('admin_activity_report').then(({ data, error }) => {
      if (!active) return;
      setFailed(Boolean(error));
      if (Array.isArray(data)) setRows(data);
    });
    return () => { active = false; };
  }, [refresh]);
  return <details className="rounded-2xl border bg-white p-4">
    <summary className="cursor-pointer font-bold">অ্যাডমিন কার্যকলাপ</summary>
    {failed ? <p role="alert" className="mt-3 text-sm text-rose-800">কার্যকলাপ লোড হয়নি।</p>
      : rows === null ? <p className="mt-3 text-sm">লোড হচ্ছে…</p>
      : rows.length === 0 ? <p className="mt-3 text-sm">কোনো কার্যকলাপ পাওয়া যায়নি।</p>
      : <ul className="mt-3 divide-y">{rows.map((row, index) => <li key={index} className="break-all py-3 text-sm">
        <p className="font-semibold">{activityLabels[row.event] ?? row.event} · {date.format(new Date(row.occurred_at))}</p>
        <p>লক্ষ্য {row.target} · অ্যাডমিন {row.actor}</p>
        {row.amount_paisa !== null && <p>{taka(row.amount_paisa)}</p>}
      </li>)}</ul>}
  </details>;
}

function AdminContent() {
  const { profile, signOut } = useAuth();
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const pathname = usePathname();
  const payments = pathname === '/admin/payments';
  const announcements = pathname.startsWith('/admin/announcements');
  const audience = pathname === '/admin/announcements/listeners' ? 'b' : pathname === '/admin/announcements/guests' ? 'a' : undefined;
  const groupMatch = pathname.match(/^\/admin\/groups\/(a|b)(?:\/(users|ledger))?$/);
  const group = groupMatch?.[1] === 'a' ? 'a' : groupMatch?.[1] === 'b' ? 'b' : undefined;
  const groupSection = groupMatch?.[2];
  const userProfile = pathname.match(/^\/admin\/users\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i)?.[1];
  const search = useSearchParams();
  const view = announcements ? 'announcements' : payments ? 'payouts' : group || userProfile ? 'users' : views.find(({ id }) => id !== 'payouts' && id !== 'announcements' && id === search.get('view'))?.id ?? 'dashboard';
  const cashKind = search.get('kind') === 'withdrawal' ? 'withdrawal' : 'deposit';
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(() => {
    const user = search.get('user');
    return search.get('view') === 'inbox' && user && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(user)
      ? { id: user, name: 'ইউজার' } : null;
  });
  const [refresh, setRefresh] = useState(0);

  function openView(next: View, kind?: CashQueueKind) {
    if (next === 'payouts') router.push(`/admin/payments${kind ? `?kind=${kind}` : ''}`);
    else if (next === 'announcements') router.push('/admin/announcements');
    else router.push(next === 'dashboard' ? '/admin' : `/admin?view=${next}`);
  }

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
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-500/25 text-indigo-200 ring-1 ring-inset ring-indigo-300/25"><Image src="/opurnota-logo.webp" alt="" width={40} height={40} className="rounded-xl" /></span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold sm:text-base">অপূর্নতা</p>
              <p className="text-xs text-slate-300">অ্যাডমিন প্যানেল</p>
              {view === 'dashboard' && <InstallApp />}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" title="রিফ্রেশ" aria-label="রিফ্রেশ" onClick={() => { setRefresh((value) => value + 1); router.refresh(); }} className="rounded-lg border border-white/20 p-2.5 hover:bg-white/10 active:scale-95"><RefreshCw size={17} /></button>
            <button type="button" title="লগআউট" aria-label="লগআউট" onClick={() => void logout()} className="rounded-lg border border-white/20 p-2.5 hover:bg-white/10"><LogOut size={17} /></button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[90rem] lg:grid lg:min-h-[calc(100vh-72px)] lg:grid-cols-[210px_minmax(0,1fr)]">
        <nav aria-label="অ্যাডমিন নেভিগেশন" className="grid grid-cols-3 gap-1 border-b border-slate-200 bg-white px-2 py-2 sm:grid-cols-6 lg:block lg:border-b-0 lg:border-r lg:p-4">
          {views.map((item) => (
            <button type="button" key={item.id} aria-current={view === item.id ? 'page' : undefined} onClick={() => openView(item.id)}
              className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-center text-[11px] font-semibold lg:mb-1 lg:w-full lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-sm ${view === item.id ? 'bg-indigo-100 text-indigo-950' : 'text-slate-700 hover:bg-slate-100'}`}>
              <item.icon size={17} className="shrink-0" />{item.label}
            </button>
          ))}
        </nav>
        <main className="min-w-0 p-4 sm:p-7">
          <div className="mb-4 sm:mb-6"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{group ? `গ্রুপ ${group.toUpperCase()}${groupSection === 'users' ? ' · ইউজার তালিকা' : groupSection === 'ledger' ? ' · লেনদেনের হিসাব' : ''}` : views.find((item) => item.id === view)?.label}</h1></div>
          {view === 'dashboard' && <AdminDashboard refresh={refresh} onOpen={openView} />}
          {view === 'announcements' && <div className="max-w-2xl space-y-4">
            <nav aria-label="ঘোষণার প্রাপক" className="grid grid-cols-2 gap-2">
              <Link aria-current={audience === 'a' ? 'page' : undefined} className="rounded-xl border bg-white p-3 font-bold aria-[current=page]:bg-indigo-100" href="/admin/announcements/guests">গ্রুপ A · অতিথি</Link>
              <Link aria-current={audience === 'b' ? 'page' : undefined} className="rounded-xl border bg-white p-3 font-bold aria-[current=page]:bg-indigo-100" href="/admin/announcements/listeners">গ্রুপ B · শ্রোতা</Link>
            </nav>
            {audience ? <Announcements key={audience} audience={audience} publish /> : <p>কাদের জন্য ঘোষণা প্রকাশ করবেন, সেই গ্রুপ বেছে নিন।</p>}
          </div>}
          {view === 'inbox' && <SupportInbox refresh={refresh} selected={selected} onSelect={setSelected} />}
          {view === 'users' && <>
            <nav aria-label="ইউজার গ্রুপ" className="mb-4 flex flex-wrap gap-2">
              <Link href="/admin?view=users" className="rounded-lg border bg-white px-3 py-2 text-sm">সব ইউজার</Link>
              {(['a', 'b'] as const).map((item) => <Link key={item} href={`/admin/groups/${item}`}
                aria-current={group === item ? 'location' : undefined}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${group === item ? 'bg-indigo-950 text-white' : 'bg-white'}`}>
                গ্রুপ {item.toUpperCase()}
              </Link>)}
            </nav>
            {group && <nav aria-label="গ্রুপের কাজ" className="mb-4 grid grid-cols-2 gap-3 sm:max-w-lg">
              <Link href={`/admin/groups/${group}/users`} aria-current={groupSection === 'users' ? 'page' : undefined} className="rounded-xl border bg-white p-4 text-sm font-bold aria-[current=page]:border-indigo-700">ইউজার তালিকা</Link>
              <Link href={`/admin/groups/${group}/ledger`} aria-current={groupSection === 'ledger' ? 'page' : undefined} className="rounded-xl border bg-white p-4 text-sm font-bold aria-[current=page]:border-indigo-700">লেনদেনের হিসাব</Link>
              {!groupSection && <Link href={`/admin/payments?kind=${group === 'a' ? 'deposit' : 'withdrawal'}`} className="rounded-xl border bg-white p-4 text-sm font-bold">{group === 'a' ? 'জমা রিকোয়েস্ট' : 'উত্তোলন রিকোয়েস্ট'}</Link>}
            </nav>}
            {group && groupSection === 'ledger' && <AdminGroupLedger key={group} group={group} refresh={refresh} />}
            {(!group || groupSection === 'users') && <AdminUserDirectory key={userProfile ?? group ?? 'all'} profileId={userProfile}
              fixedGroup={group ?? (userProfile && search.get('from') === 'a' ? 'a' : userProfile && search.get('from') === 'b' ? 'b' : undefined)} refresh={refresh} onChat={(id, name) => {
              if (group || userProfile) router.push(`/admin?view=inbox&user=${encodeURIComponent(id)}`);
              else { setSelected({ id, name }); openView('inbox'); }
            }} />}
          </>}
          {view === 'payouts' && <AdminCash refresh={refresh} kind={cashKind} onChange={(kind) => router.replace(`/admin/payments?kind=${kind}`, { scroll: false })} />}
          {view === 'reports' && <ReportsList refresh={refresh} />}
          {view === 'calls' && <CallReports refresh={refresh} />}
          {view === 'settings' && <div className="space-y-4">
            <AdminCashSettings refresh={refresh} />
            <AdminActivity refresh={refresh} />
            <AdminAgora />
            <AdminPasswordForm />
          </div>}
        </main>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return <RequireAuth><Suspense fallback={<div role="status" className="p-6">লোড হচ্ছে…</div>}><AdminContent /></Suspense></RequireAuth>;
}
