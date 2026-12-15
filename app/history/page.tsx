'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDownLeft, ArrowLeft, Clock, Gift, Info, Loader2, Mic, Phone, ReceiptText,
  RefreshCw, ShieldCheck, Undo2, Video, Wallet,
} from 'lucide-react';

import { RequireAuth, TabBar } from '@/components/tab-bar';
import { useAuth } from '@/lib/auth-context';
import {
  PAGE_SIZE, dhakaBounds, fetchCalls, fetchDepositState, fetchLedgerPage, fetchLedgerTotals,
  formatCount, formatDateTime, formatDuration, formatMoney,
  type CallItem, type CallMediaFilter, type CallStatus, type CallStatusFilter, type DateRange,
  type DepositRequest, type LedgerEntry, type LedgerKind, type RequestStatus, type WalletFilter,
} from '@/lib/history';

const card = 'rounded-[26px] border border-teal-100/90 bg-white p-4 shadow-[0_10px_28px_-10px_rgba(13,148,136,0.08)]';
const emptyBox = 'flex items-center gap-2 rounded-2xl border border-teal-100/60 bg-[#F6FBFB] px-3.5 py-3 text-xs text-slate-500';
const noRange: DateRange = { from: '', to: '' };

/* ---------- small shared pieces ---------- */

function Chips<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: [T, string][];
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([key, label]) => (
        <button key={key} type="button" onClick={() => onChange(key)} aria-pressed={value === key}
          className={`min-h-9 rounded-full px-3 text-xs font-bold transition-colors ${value === key
            ? 'bg-gradient-to-tr from-teal-500 to-emerald-400 text-teal-950 shadow-sm shadow-teal-500/25'
            : 'border border-teal-100 bg-teal-50 text-teal-900'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

function DateFilter({ range, onChange }: { range: DateRange; onChange: (r: DateRange) => void }) {
  const input = 'min-h-10 w-full rounded-xl border border-teal-100 bg-teal-50/50 px-2.5 text-xs';
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-[11px] font-bold text-slate-600">শুরুর তারিখ
        <input type="date" className={input} value={range.from} max={range.to || undefined}
          onChange={(e) => onChange({ ...range, from: e.target.value })} />
      </label>
      <label className="grid gap-1 text-[11px] font-bold text-slate-600">শেষ তারিখ
        <input type="date" className={input} value={range.to} min={range.from || undefined}
          onChange={(e) => onChange({ ...range, to: e.target.value })} />
      </label>
    </div>
  );
}

function ErrorLine({ onRetry }: { onRetry: () => void }) {
  return (
    <p role="alert" className="text-sm text-rose-800">
      তথ্য লোড করা যায়নি। <button type="button" className="underline" onClick={onRetry}>আবার চেষ্টা করুন</button>
    </p>
  );
}

function LoadMore({ visible, busy, onClick }: { visible: boolean; busy: boolean; onClick: () => void }) {
  if (!visible) return null;
  return (
    <button type="button" onClick={onClick} disabled={busy}
      className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-teal-100 bg-teal-50 text-sm font-bold text-teal-900 disabled:opacity-60">
      {busy && <Loader2 size={16} className="animate-spin" />} আরও দেখুন
    </button>
  );
}

/* ---------- calls ---------- */

const callStatus: Record<CallStatus, { label: string; cls: string }> = {
  completed: { label: 'সংযুক্ত হয়ে শেষ', cls: 'bg-emerald-50 text-emerald-800' },
  not_connected: { label: 'সংযুক্ত হয়নি', cls: 'bg-slate-100 text-slate-700' },
  ringing: { label: 'রিং হচ্ছে', cls: 'bg-amber-50 text-amber-800' },
  live: { label: 'কল চলছে', cls: 'bg-sky-50 text-sky-800' },
};

function CallCard({ call }: { call: CallItem }) {
  const video = call.media === 'video';
  const Icon = video ? Video : call.media === 'audio' ? Mic : Phone;
  const st = callStatus[call.status];
  const settled = call.chargePaisa !== null;
  return (
    <li className="py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700"><Icon size={16} /></span>
          <div className="min-w-0">
            <p className="font-semibold text-teal-950">{video ? 'ভিডিও কল' : call.media === 'audio' ? 'ভয়েস কল' : 'কল'}</p>
            <p className="mt-0.5 text-xs text-slate-600">{formatDateTime(call.at)}</p>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <strong className={call.chargePaisa ? 'text-rose-700' : 'text-slate-700'}>
            {settled ? (call.chargePaisa ? `−${formatMoney(call.chargePaisa)}` : formatMoney(0)) : '—'}
          </strong>
          <p className="text-[10px] text-slate-500">{settled ? 'কাটা হয়েছে' : 'নিষ্পত্তি হয়নি'}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-12 text-xs text-slate-600">
        <span className={`rounded-full px-2 py-0.5 font-bold ${st.cls}`}>{st.label}</span>
        {call.connectedSeconds !== null && <span>সংযুক্ত: {formatDuration(call.connectedSeconds)}</span>}
        {call.freeUsed !== null && (
          <span>ফ্রি: {formatDuration(call.freeUsed)}{call.freeAllocated > 0 && ` / বরাদ্দ ${formatDuration(call.freeAllocated)}`}</span>
        )}
        {call.paidSeconds !== null && call.paidSeconds > 0 && <span>পেইড: {formatDuration(call.paidSeconds)}</span>}
      </div>
    </li>
  );
}

function CallsTab({ userId }: { userId: string }) {
  const [media, setMedia] = useState<CallMediaFilter>('all');
  const [status, setStatus] = useState<CallStatusFilter>('all');
  const [range, setRange] = useState<DateRange>(noRange);
  const [items, setItems] = useState<CallItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const cursor = useRef<string | undefined>(undefined);
  const ticket = useRef(0);

  const load = useCallback(async (append: boolean) => {
    const mine = ++ticket.current;
    append ? setMore(true) : setLoading(true);
    setError(false);
    try {
      const res = await fetchCalls(userId, { media, status, range }, append ? cursor.current : undefined);
      if (mine !== ticket.current) return;
      cursor.current = res.nextCursor;
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setHasMore(res.hasMore);
    } catch {
      if (mine === ticket.current) setError(true);
    } finally {
      if (mine === ticket.current) { setLoading(false); setMore(false); }
    }
  }, [userId, media, status, range]);

  useEffect(() => { void load(false); }, [load]);

  return (
    <div className="space-y-4">
      <section className={`${card} space-y-3`}>
        <Chips value={media} onChange={setMedia} options={[['all', 'সব ধরন'], ['audio', 'ভয়েস'], ['video', 'ভিডিও']]} />
        <Chips value={status} onChange={setStatus}
          options={[['all', 'সব অবস্থা'], ['completed', 'সংযুক্ত'], ['not_connected', 'সংযুক্ত হয়নি'], ['pending', 'চলমান']]} />
        <DateFilter range={range} onChange={setRange} />
      </section>
      <section className={card}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-teal-950">
            <span className="grid size-7 place-items-center rounded-lg bg-teal-50 text-teal-700"><Phone size={14} /></span> কলের ইতিহাস
          </h2>
          <button type="button" onClick={() => void load(false)} aria-label="রিফ্রেশ" className="grid size-9 place-items-center rounded-full bg-teal-50 text-teal-700">
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          </button>
        </div>
        {error && <ErrorLine onRetry={() => void load(false)} />}
        {!error && loading && <p className="py-3 text-sm text-slate-600">কলের ইতিহাস লোড হচ্ছে…</p>}
        {!error && !loading && items.length === 0 && <p role="status" className={emptyBox}><Info size={14} className="shrink-0 text-teal-500" /> {(media !== 'all' || status !== 'all' || range.from || range.to) ? 'এই ফিল্টারে কোনো কল পাওয়া যায়নি। ফিল্টার বদলে দেখুন।' : 'এখনও কোনো কলের রেকর্ড নেই।'}</p>}
        {!loading && items.length > 0 && <ul className="divide-y">{items.map((c) => <CallCard key={c.id} call={c} />)}</ul>}
        {!loading && <LoadMore visible={hasMore} busy={more} onClick={() => void load(true)} />}
      </section>
      <p className="px-1 text-[11px] leading-relaxed text-slate-500">
        কাটা টাকা আপনার ওয়ালেট লেজারের আসল অঙ্ক। ফ্রি সময় = সংযুক্ত সময় ও বরাদ্দ ফ্রি সময়ের মধ্যে যেটি কম। সময় বাংলাদেশ সময়ে দেখানো হয়েছে।
      </p>
    </div>
  );
}

/* ---------- wallet ---------- */

const reqStatus: Record<RequestStatus, { label: string; cls: string }> = {
  pending: { label: 'অপেক্ষমাণ', cls: 'bg-amber-50 text-amber-800' },
  approved: { label: 'অনুমোদিত', cls: 'bg-teal-50 text-teal-800' },
  paid: { label: 'পরিশোধিত', cls: 'bg-emerald-50 text-emerald-800' },
  rejected: { label: 'বাতিল', cls: 'bg-rose-50 text-rose-800' },
};

const kindMeta: Record<LedgerKind, { label: string; Icon: typeof Phone; tint: string }> = {
  deposit: { label: 'টাকা জমা', Icon: ArrowDownLeft, tint: 'bg-emerald-50 text-emerald-700' },
  charge: { label: 'কল চার্জ', Icon: Phone, tint: 'bg-teal-50 text-teal-700' },
  refund: { label: 'টাকা ফেরত', Icon: Undo2, tint: 'bg-sky-50 text-sky-700' },
  adjustment: { label: 'অ্যাডমিন সমন্বয়', Icon: ShieldCheck, tint: 'bg-violet-50 text-violet-700' },
  bonus: { label: 'মাসিক উপহার', Icon: Gift, tint: 'bg-amber-50 text-amber-700' },
};

type WalletItem =
  | { key: string; at: string; type: 'ledger'; entry: LedgerEntry; request?: DepositRequest }
  | { key: string; at: string; type: 'request'; request: DepositRequest };

const StatusPill = ({ status }: { status: RequestStatus }) => (
  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${reqStatus[status]?.cls ?? 'bg-slate-100 text-slate-700'}`}>
    {reqStatus[status]?.label ?? status}
  </span>
);

function WalletRow({ item }: { item: WalletItem }) {
  if (item.type === 'request') {
    const r = item.request;
    return (
      <li className="py-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700"><Clock size={16} /></span>
            <div>
              <p className="font-semibold text-teal-950">টাকা যোগের রিকোয়েস্ট</p>
              <p className="mt-0.5 text-xs text-slate-600">{formatDateTime(r.created_at)}</p>
            </div>
          </div>
          <div className="text-right"><strong className="text-slate-700">{formatMoney(r.paisa)}</strong></div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-12 text-xs text-slate-600">
          <StatusPill status={r.status} /> <span>ব্যালেন্সে যোগ হয়নি</span>
        </div>
      </li>
    );
  }
  const { entry, request } = item;
  const meta = kindMeta[entry.kind];
  const positive = entry.paisa > 0;
  return (
    <li className="py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${meta.tint}`}><meta.Icon size={16} /></span>
          <div className="min-w-0">
            <p className="font-semibold text-teal-950">{meta.label}</p>
            <p className="mt-0.5 text-xs text-slate-600">{formatDateTime(entry.created_at)}</p>
          </div>
        </div>
        <strong className={`whitespace-nowrap ${positive ? 'text-emerald-700' : 'text-rose-700'}`}>
          {positive ? '+' : '−'}{formatMoney(entry.paisa)}
        </strong>
      </div>
      {request && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-12 text-xs text-slate-600">
          <StatusPill status={request.status} /> <span>রিকোয়েস্ট: {formatDateTime(request.created_at)}</span>
        </div>
      )}
      {entry.note && (entry.kind === 'adjustment' || entry.kind === 'refund') && (
        <p className="mt-1.5 line-clamp-2 pl-12 text-xs text-slate-500">{entry.note}</p>
      )}
    </li>
  );
}

function WalletTab({ userId }: { userId: string }) {
  const [filter, setFilter] = useState<WalletFilter>('all');
  const [range, setRange] = useState<DateRange>(noRange);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [requests, setRequests] = useState<DepositRequest[]>([]);
  const [credited, setCredited] = useState<Set<string>>(new Set());
  const [totals, setTotals] = useState<Record<LedgerKind, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const ticket = useRef(0);

  // Requests + totals do not depend on the filters; only a manual refresh reloads them.
  useEffect(() => {
    let alive = true;
    Promise.all([fetchDepositState(userId), fetchLedgerTotals(userId)])
      .then(([state, t]) => { if (alive) { setRequests(state.requests); setCredited(state.credited); setTotals(t); } })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [userId, reload]);

  const load = useCallback(async (append: boolean) => {
    const mine = ++ticket.current;
    append ? setMore(true) : setLoading(true);
    setError(false);
    try {
      const before = append ? entries[entries.length - 1]?.id : undefined;
      const res = await fetchLedgerPage(userId, filter, range, before);
      if (mine !== ticket.current) return;
      setEntries((prev) => (append ? [...prev, ...res.entries] : res.entries));
      setHasMore(res.hasMore);
    } catch {
      if (mine === ticket.current) setError(true);
    } finally {
      if (mine === ticket.current) { setLoading(false); setMore(false); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, filter, range, entries]);

  // Reload from the first page when filters or refresh change (not when entries change).
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => { void loadRef.current(false); }, [userId, filter, range, reload]);

  const items = useMemo<WalletItem[]>(() => {
    const byId = new Map(requests.map((r) => [r.id, r]));
    const list: WalletItem[] = entries.map((entry) => ({
      key: `l${entry.id}`, at: entry.created_at, type: 'ledger',
      entry, request: entry.kind === 'deposit' ? byId.get(entry.source) : undefined,
    }));
    // Requests that already produced a ledger deposit are shown merged above, never as a second row.
    if (filter === 'all' || filter === 'deposit') {
      const { start, end } = dhakaBounds(range);
      const oldest = entries[entries.length - 1]?.created_at;
      for (const r of requests) {
        if (credited.has(r.id)) continue;
        if ((start && r.created_at < start) || (end && r.created_at >= end)) continue;
        if (hasMore && oldest && r.created_at < oldest) continue; // appears once older ledger pages load
        list.push({ key: `r${r.id}`, at: r.created_at, type: 'request', request: r });
      }
    }
    return list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [entries, requests, credited, filter, range, hasMore]);

  const pending = requests.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-4">
      {totals && (
        <section className={card}>
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-bold text-teal-950">
            <span className="grid size-7 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><ReceiptText size={14} /></span> মোট হিসাব
          </h2>
          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            {([
              ['মোট জমা', formatMoney(totals.deposit), 'text-emerald-700'],
              ['মোট কল চার্জ', formatMoney(totals.charge), 'text-rose-700'],
              ['মোট ফেরত', formatMoney(totals.refund), 'text-sky-700'],
              ['সমন্বয় ও উপহার', `${totals.adjustment + totals.bonus < 0 ? '−' : ''}${formatMoney(totals.adjustment + totals.bonus)}`, 'text-violet-700'],
            ] as const).map(([label, value, cls]) => (
              <div key={label} className="rounded-2xl border border-teal-100/70 bg-[#F6FBFB] p-3">
                <dt className="text-slate-500">{label}</dt>
                <dd className={`mt-1 text-base font-extrabold ${cls}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
            মোট হিসাব শুধু ওয়ালেট লেজার থেকে। রিকোয়েস্ট এখানে যোগ হয় না{pending > 0 && ` (অপেক্ষমাণ রিকোয়েস্ট: ${formatCount(pending)}টি)`}।
          </p>
        </section>
      )}
      <section className={`${card} space-y-3`}>
        <Chips value={filter} onChange={setFilter}
          options={[['all', 'সব'], ['deposit', 'জমা'], ['charge', 'কল চার্জ'], ['refund', 'ফেরত'], ['adjustment', 'সমন্বয়']]} />
        <DateFilter range={range} onChange={setRange} />
      </section>
      <section className={card}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-teal-950">
            <span className="grid size-7 place-items-center rounded-lg bg-teal-50 text-teal-700"><Wallet size={14} /></span> ওয়ালেটের ইতিহাস
          </h2>
          <button type="button" onClick={() => setReload((n) => n + 1)} aria-label="রিফ্রেশ" className="grid size-9 place-items-center rounded-full bg-teal-50 text-teal-700">
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          </button>
        </div>
        {error && <ErrorLine onRetry={() => setReload((n) => n + 1)} />}
        {!error && loading && <p className="py-3 text-sm text-slate-600">ওয়ালেটের ইতিহাস লোড হচ্ছে…</p>}
        {!error && !loading && items.length === 0 && <p role="status" className={emptyBox}><Info size={14} className="shrink-0 text-teal-500" /> {(filter !== 'all' || range.from || range.to) ? 'এই ফিল্টারে কোনো লেনদেন বা রিকোয়েস্ট পাওয়া যায়নি। ফিল্টার বদলে দেখুন।' : 'এখনও কোনো লেনদেন বা রিকোয়েস্টের রেকর্ড নেই।'}</p>}
        {!loading && items.length > 0 && <ul className="divide-y">{items.map((it) => <WalletRow key={it.key} item={it} />)}</ul>}
        {!loading && <LoadMore visible={hasMore} busy={more} onClick={() => void load(true)} />}
      </section>
      <p className="px-1 text-[11px] text-slate-500">প্রতি পাতায় {formatCount(PAGE_SIZE)}টি। অনুমোদিত রিকোয়েস্ট ও তার জমা একটি সারিতে দেখানো হয়।</p>
    </div>
  );
}

/* ---------- page ---------- */

function HistoryContent() {
  const { profile } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<'calls' | 'wallet'>('calls');

  useEffect(() => { if (window.location.hash === '#wallet') setTab('wallet'); }, []);
  useEffect(() => {
    if (profile && profile.role !== 'a') router.replace(profile.role === 'b' ? '/home/b' : '/home/a');
  }, [profile, router]);

  if (!profile || profile.role !== 'a') {
    return <div className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  const choose = (next: 'calls' | 'wallet') => {
    setTab(next);
    window.history.replaceState(null, '', next === 'wallet' ? '#wallet' : window.location.pathname);
  };

  return (
    <main className="mx-auto min-h-screen max-w-md bg-gradient-to-b from-[#F2FAFA] via-[#F7FCFC] to-[#EDF7F6] px-4 pb-28 pt-5 text-slate-800 shadow-[0_0_60px_rgba(13,148,136,0.14)]">
      <div className="space-y-4">
        <header className="relative overflow-hidden rounded-[30px] border border-teal-400/20 bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-6 text-white shadow-[0_20px_40px_-12px_rgba(6,44,48,0.35)]">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-emerald-400/15 blur-2xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -left-10 size-36 rounded-full bg-cyan-400/10 blur-2xl" />
          <div className="relative flex items-center gap-3">
            <Link href="/home/a" aria-label="হোমে ফিরুন" className="grid size-10 place-items-center rounded-full bg-white/10"><ArrowLeft size={18} /></Link>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight">বিস্তারিত ইতিহাস</h1>
              <p className="mt-0.5 text-xs text-teal-100/80">আপনার কল ও ওয়ালেটের সব তথ্য</p>
            </div>
          </div>
          <div role="tablist" className="relative mt-5 grid grid-cols-2 gap-1.5 rounded-2xl bg-white/10 p-1">
            {([['calls', 'কলের ইতিহাস', Phone], ['wallet', 'ওয়ালেটের ইতিহাস', Wallet]] as const).map(([key, label, Icon]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => choose(key)}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-all ${tab === key
                  ? 'bg-gradient-to-tr from-teal-500 to-emerald-400 text-teal-950 shadow-md shadow-teal-500/25' : 'text-teal-100/80'}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        </header>
        {tab === 'calls' ? <CallsTab userId={profile.id} /> : <WalletTab userId={profile.id} />}
      </div>
      <TabBar active="wallet" />
    </main>
  );
}

export default function HistoryPage() {
  return <RequireAuth><HistoryContent /></RequireAuth>;
}
