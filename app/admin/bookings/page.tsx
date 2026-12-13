'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3, ChevronDown, ChevronUp, History, Loader2, RotateCcw, ShieldCheck, SlidersHorizontal,
} from 'lucide-react';

import {
  BookingGate, MockBanner, ModeBadge, MoneyRow, PageHeader, SegmentedTabs, SkeletonList,
  StateBlock, StatusBadge, usePreviewMode,
} from '@/components/booking/booking-ui';
import { Switch } from '@/components/ui/switch';
import {
  ALL_STATUSES, END_REASON_LABEL, formatDate, formatDurationSeconds, formatMinutes, formatTaka, formatTimeRange,
  STATUS_LABEL, toBnDigits,
} from '@/lib/booking/format';
import { bookingActions, useBookingStore } from '@/lib/booking/store';
import { deriveLiveStatus, freeMinutesInSlot, isBlockingStatus, rangeLength, rangeOf } from '@/lib/booking/rules';
import type { Booking, BookingStatus, BookingStoreState, SessionMode } from '@/lib/booking/types';
import { supabase } from '@/lib/supabase';

type Tab = 'bookings' | 'slots';

/** Uses the existing read-only `is_admin` RPC; preview mode skips it in development. */
function AdminCheck({ children }: { children: React.ReactNode }) {
  const preview = usePreviewMode();
  const [state, setState] = useState<'checking' | 'ok' | 'denied'>('checking');
  useEffect(() => {
    if (preview) {
      setState('ok');
      return;
    }
    let alive = true;
    supabase.rpc('is_admin').then(({ data }) => {
      if (alive) setState(data === true ? 'ok' : 'denied');
    }, () => alive && setState('denied'));
    return () => { alive = false; };
  }, [preview]);
  if (state === 'checking') {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-orange-500" /></div>;
  }
  if (state === 'denied') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
        <ShieldCheck size={44} className="text-gray-300" aria-hidden />
        <p className="mt-4 font-bold">এই পেজের অনুমতি নেই</p>
        <p className="mt-1 text-sm text-gray-500">শুধু অ্যাডমিনরা প্রবেশ করতে পারেন।</p>
      </main>
    );
  }
  return <>{children}</>;
}

function AdminBookingsContent() {
  const store = useBookingStore();
  const { state, status, nowMinute } = store;
  const [tab, setTab] = useState<Tab>('bookings');

  return (
    <main className="min-h-screen bg-[#f7f7fb] pb-16 text-gray-900">
      <PageHeader
        title="বুকিং ম্যানেজমেন্ট"
        subtitle="আগাম সেশন: স্লট, বুকিং, রিফান্ড ও জরিমানা"
        backHref="/admin"
        right={
          <button
            type="button"
            onClick={() => bookingActions.reset()}
            className="rounded-xl bg-gray-50 p-2 text-gray-500"
            aria-label="ডেমো ডেটা রিসেট করুন"
            title="ডেমো ডেটা রিসেট"
          >
            <RotateCcw size={18} />
          </button>
        }
      />
      <div className="mx-auto max-w-2xl space-y-4 px-4 pt-4">
        <MockBanner />
        {status === 'loading' && <SkeletonList rows={4} />}
        {status === 'error' && (
          <StateBlock kind="error" title="বুকিং ডেটা লোড করা যায়নি" description={store.error ?? undefined} onRetry={store.retry} />
        )}
        {status === 'ready' && state && (
          <>
            <ControlPanel state={state} />
            <ReportTiles state={state} />
            <SegmentedTabs<Tab>
              value={tab}
              onChange={setTab}
              items={[
                { value: 'bookings', label: 'সব বুকিং', count: state.bookings.length },
                { value: 'slots', label: 'সব স্লট', count: state.slots.length },
              ]}
            />
            {tab === 'bookings' ? <BookingsTable state={state} nowMinute={nowMinute} /> : <SlotsTable state={state} nowMinute={nowMinute} />}
          </>
        )}
      </div>
    </main>
  );
}

function ControlPanel({ state }: { state: BookingStoreState }) {
  const [audio, setAudio] = useState(String(state.rateCard.audioPerMinute));
  const [video, setVideo] = useState(String(state.rateCard.videoPerMinute));
  const [msg, setMsg] = useState('');
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5" aria-labelledby="control-title">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="control-title" className="flex items-center gap-2 font-bold">
            <SlidersHorizontal size={18} className="text-orange-600" aria-hidden /> বুকিং ফিচার
          </h2>
          <p className="mt-1 text-xs text-gray-500">
            {state.featureEnabled ? 'চালু — Guest বুক করতে পারছেন' : 'বন্ধ — নতুন স্লট/বুকিং বন্ধ; নিশ্চিত বুকিং বহাল'}
          </p>
        </div>
        <Switch
          checked={state.featureEnabled}
          onCheckedChange={(v) => bookingActions.setFeatureEnabled(v)}
          aria-label="বুকিং ফিচার চালু/বন্ধ (মক)"
        />
      </div>
      <div className="mt-4 rounded-xl bg-gray-50 p-3">
        <p className="text-xs font-bold text-gray-700">রেগুলার রেট (মক) — instant call রেটের প্রতিফলন</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-[11px] text-gray-600">
            অডিও ৳/মিনিট
            <input inputMode="decimal" value={audio} onChange={(e) => setAudio(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm" />
          </label>
          <label className="text-[11px] text-gray-600">
            ভিডিও ৳/মিনিট
            <input inputMode="decimal" value={video} onChange={(e) => setVideo(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm" />
          </label>
        </div>
        <button
          type="button"
          onClick={async () => {
            const res = await bookingActions.setRateCard(Number(audio), Number(video));
            setMsg(res.ok ? 'রেট আপডেট হয়েছে — নিশ্চিত বুকিংয়ের রেট লক থাকবে।' : res.message);
          }}
          className="mt-2 w-full rounded-lg bg-orange-500 py-2 text-xs font-bold text-white"
        >
          রেট সংরক্ষণ (মক)
        </button>
        <p className="mt-1 text-[11px] text-gray-500">Listener অংশ: {toBnDigits(state.rateCard.listenerSharePercent)}%</p>
        {msg && <p className="mt-1 text-[11px] text-gray-700" role="status">{msg}</p>}
      </div>
    </section>
  );
}

function ReportTiles({ state }: { state: BookingStoreState }) {
  const settled = state.bookings.filter((b) => b.settlement);
  const sum = (f: (b: Booking) => number) => settled.reduce((s, b) => s + f(b), 0);
  const tiles = [
    { label: 'Guest ফি (সেটেলড)', value: formatTaka(sum((b) => b.settlement!.guestFee)) },
    { label: 'Listener আয়', value: formatTaka(sum((b) => b.settlement!.listenerEarning)) },
    { label: 'রিফান্ড', value: formatTaka(sum((b) => b.settlement!.refundAmount)) },
    { label: 'প্ল্যাটফর্ম আয়', value: formatTaka(sum((b) => b.settlement!.platformRevenue)) },
    { label: 'জরিমানা', value: formatTaka(sum((b) => b.settlement!.penaltyAmount)) },
    { label: 'বকেয়া (বর্তমান)', value: formatTaka(state.ledgers.reduce((s, l) => s + l.dueAmount, 0)) },
  ];
  // BOOKING-DECISION-007: Listener early endings, flagged for review when repeated.
  const earlyEnds = state.listeners
    .map((l) => ({ l, count: state.bookings.filter((b) => b.listenerId === l.id && b.endReason === 'listener_left_early').length }))
    .filter((x) => x.count > 0)
    .sort((a, z) => z.count - a.count);
  return (
    <section aria-labelledby="report-title">
      <h2 id="report-title" className="mb-2 flex items-center gap-2 text-sm font-bold">
        <BarChart3 size={16} className="text-orange-600" aria-hidden /> রিপোর্ট
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-gray-100 bg-white p-3">
            <p className="text-[11px] text-gray-500">{t.label}</p>
            <p className="text-lg font-extrabold">{t.value}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 rounded-2xl border border-gray-100 bg-white p-3">
        <p className="text-xs font-bold text-gray-700">Listener আগে শেষ করেছেন (পর্যালোচনার জন্য)</p>
        {earlyEnds.length === 0 ? (
          <p className="mt-1 text-[11px] text-gray-500">কোনো ঘটনা নেই।</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {earlyEnds.map(({ l, count }) => (
              <li key={l.id} className="flex items-center justify-between text-xs">
                <span>{l.name}</span>
                <span className={count >= 2 ? 'font-bold text-rose-600' : 'text-gray-600'}>
                  {toBnDigits(count)} বার{count >= 2 ? ' · বারবার — পর্যালোচনা করুন' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-[11px] text-gray-500">স্বয়ংক্রিয় জরিমানা নেই; Listener সংযুক্ত সময়ের টাকা পান।</p>
      </div>
    </section>
  );
}

/** BOOKING-DECISION-001: Admin cancel only after a verified review, with a note. */
function AdminCancel({ bookingId, fee }: { bookingId: string; fee: number }) {
  const [openForm, setOpenForm] = useState(false);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  if (!openForm) {
    return (
      <button type="button" onClick={() => setOpenForm(true)}
        className="mt-2 rounded-lg bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-700">
        যাচাই করে বাতিল (পূর্ণ রিফান্ড)
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-rose-100 bg-rose-50/50 p-3">
      <label className="block text-[11px] font-bold text-gray-700">
        যাচাই-পর্যালোচনার নোট
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm font-normal"
          placeholder="কী যাচাই করা হয়েছে লিখুন" />
      </label>
      <p className="text-[11px] text-gray-600">Guest পুরো {formatTaka(fee)} ফেরত পাবেন। Listener-এর কোনো জরিমানা নেই।</p>
      {msg && <p role="alert" className="text-[11px] font-bold text-rose-600">{msg}</p>}
      <div className="flex gap-2">
        <button type="button"
          onClick={async () => {
            const r = await bookingActions.adminCancelBooking(bookingId, note);
            if (!r.ok) setMsg(r.message ?? '');
          }}
          className="rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white">
          বাতিল নিশ্চিত করুন
        </button>
        <button type="button" onClick={() => { setOpenForm(false); setMsg(''); }}
          className="rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-gray-600 ring-1 ring-gray-200">
          ফিরে যান
        </button>
      </div>
    </div>
  );
}

function BookingsTable({ state, nowMinute }: { state: BookingStoreState; nowMinute: number }) {
  const [guest, setGuest] = useState('all');
  const [listener, setListener] = useState('all');
  const [mode, setMode] = useState<'all' | SessionMode>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | BookingStatus>('all');
  const [open, setOpen] = useState<string | null>(null);

  const rows = useMemo(() => state.bookings
    .map((b) => ({ b, live: deriveLiveStatus(b, nowMinute) }))
    .filter(({ b }) => guest === 'all' || b.guestId === guest)
    .filter(({ b }) => listener === 'all' || b.listenerId === listener)
    .filter(({ b }) => mode === 'all' || b.mode === mode)
    .sort((a, z) => z.b.startAt.localeCompare(a.b.startAt)), [state, guest, listener, mode, nowMinute]);
  const counts = ALL_STATUSES.reduce<Record<string, number>>((acc, s) => {
    acc[s] = rows.filter((r) => r.live === s).length;
    return acc;
  }, {});
  const visible = rows.filter((r) => statusFilter === 'all' || r.live === statusFilter);
  const nameOf = (id: string) =>
    state.guests.find((g) => g.id === id)?.name ?? state.listeners.find((l) => l.id === id)?.name ?? id;

  return (
    <section className="space-y-3" aria-label="সব বুকিং">
      <div className="grid grid-cols-1 gap-2 rounded-2xl border border-gray-100 bg-white p-3 sm:grid-cols-3">
        <label className="text-[11px] font-bold text-gray-600">
          Guest
          <select value={guest} onChange={(e) => setGuest(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm font-normal">
            <option value="all">সব Guest</option>
            {state.guests.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-bold text-gray-600">
          Listener
          <select value={listener} onChange={(e) => setListener(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm font-normal">
            <option value="all">সব Listener</option>
            {state.listeners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-bold text-gray-600">
          অডিও/ভিডিও
          <select value={mode} onChange={(e) => setMode(e.target.value as 'all' | SessionMode)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm font-normal">
            <option value="all">সব মোড</option>
            <option value="audio">অডিও</option>
            <option value="video">অডিও + ভিডিও</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="স্ট্যাটাস ফিল্টার">
        <button type="button" aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')}
          className={`rounded-full px-3 py-1 text-xs font-bold ${statusFilter === 'all' ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 ring-1 ring-gray-200'}`}>
          সব ({toBnDigits(rows.length)})
        </button>
        {ALL_STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)}
            className={`rounded-full px-3 py-1 text-xs font-bold ${statusFilter === s ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 ring-1 ring-gray-200'}`}>
            {STATUS_LABEL[s]} ({toBnDigits(counts[s])})
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <StateBlock kind="empty" title="এই ফিল্টারে কোনো বুকিং নেই" />
      ) : (
        visible.map(({ b, live }) => {
          const s = b.settlement;
          const isOpen = open === b.id;
          return (
            <article key={b.id} className="rounded-2xl border border-gray-100 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold">{nameOf(b.guestId)} → {nameOf(b.listenerId)}</p>
                  <p className="mt-0.5 text-xs text-gray-500">{formatDate(b.startAt)} · {formatTimeRange(b.startAt, b.endAt)} · {formatMinutes(b.durationMinutes)}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <StatusBadge status={live} />
                    <ModeBadge mode={b.mode} />
                    {s?.noShowParty && <span className="text-[11px] font-bold text-rose-600">নো-শো: {s.noShowParty === 'listener' ? 'Listener' : 'Guest'}</span>}
                  </div>
                </div>
                <button type="button" onClick={() => setOpen(isOpen ? null : b.id)} aria-expanded={isOpen}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-gray-50 px-2 py-1.5 text-[11px] font-bold text-gray-600">
                  <History size={13} aria-hidden /> অডিট {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4 rounded-xl bg-gray-50 px-3 py-2 sm:grid-cols-3">
                <MoneyRow label="প্রকৃত সংযোগ" value={s ? formatDurationSeconds(s.paidSeconds) : b.connectedSeconds !== null ? formatDurationSeconds(b.connectedSeconds) : '—'} />
                <MoneyRow label="Guest ফি" value={formatTaka(b.guestFee)} />
                <MoneyRow label="Listener আয়" value={s ? formatTaka(s.listenerEarning) : '—'} />
                <MoneyRow label="রিফান্ড" value={s ? formatTaka(s.refundAmount) : '—'} tone={s && s.refundAmount > 0 ? 'green' : undefined} />
                <MoneyRow label="জরিমানা" value={s ? formatTaka(s.penaltyAmount) : '—'} tone={s && s.penaltyAmount > 0 ? 'red' : undefined} />
                <MoneyRow label="বকেয়া" value={s ? formatTaka(s.dueAmount) : '—'} tone={s && s.dueAmount > 0 ? 'red' : undefined} />
              </div>
              <p className="mt-2 text-[11px] text-gray-500">
                লক করা রেট {formatTaka(b.lockedRate.guestPerMinute)}/মিনিট (Listener {formatTaka(b.lockedRate.listenerPerMinute)})
                {b.endReason ? ` · ${END_REASON_LABEL[b.endReason]}` : ''}
              </p>
              {!s && ['pending', 'confirmed', 'waiting'].includes(live) && nowMinute < rangeOf(b).start && (
                <AdminCancel bookingId={b.id} fee={b.guestFee} />
              )}
              {isOpen && (
                <ol className="mt-3 space-y-2 border-l-2 border-orange-200 pl-4" aria-label="অডিট ইতিহাস">
                  {b.audit.map((a) => (
                    <li key={a.id} className="relative text-xs">
                      <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-orange-400" aria-hidden />
                      <p className="font-bold text-gray-800">{a.action}</p>
                      <p className="text-gray-500">
                        {new Date(a.at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })} · {a.actor}
                        {a.note ? ` · ${a.note}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}

function SlotsTable({ state, nowMinute }: { state: BookingStoreState; nowMinute: number }) {
  const [listener, setListener] = useState('all');
  const slots = state.slots
    .filter((s) => listener === 'all' || s.listenerId === listener)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  return (
    <section className="space-y-2" aria-label="সব স্লট">
      <label className="block rounded-2xl border border-gray-100 bg-white p-3 text-[11px] font-bold text-gray-600">
        Listener
        <select value={listener} onChange={(e) => setListener(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm font-normal">
          <option value="all">সব Listener</option>
          {state.listeners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      {slots.length === 0 ? <StateBlock kind="empty" title="কোনো স্লট নেই" /> : slots.map((s) => {
        const bookings = state.bookings.filter((b) => b.slotId === s.id && isBlockingStatus(b.status));
        const past = rangeOf(s).end <= nowMinute;
        return (
          <div key={s.id} className="flex items-center justify-between gap-2 rounded-2xl border border-gray-100 bg-white p-3">
            <div className="min-w-0">
              <p className="text-sm font-bold">{state.listeners.find((l) => l.id === s.listenerId)?.name}</p>
              <p className="text-xs text-gray-500">{formatDate(s.startAt)} · {formatTimeRange(s.startAt, s.endAt)}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <ModeBadge mode={s.modeOffer} />
                <span className="text-[11px] text-gray-500">
                  {formatMinutes(rangeLength(rangeOf(s)))} · ফাঁকা {formatMinutes(freeMinutesInSlot(rangeOf(s), bookings.map(rangeOf)))} · বুকিং {toBnDigits(bookings.length)}
                  {past ? ' · শেষ' : ''}
                </span>
              </div>
            </div>
            <Switch checked={s.enabled} disabled={past} onCheckedChange={(v) => bookingActions.setSlotEnabled(s.id, v)} aria-label="স্লট চালু/বন্ধ" />
          </div>
        );
      })}
    </section>
  );
}

export default function AdminBookingsPage() {
  return (
    <BookingGate>
      <AdminCheck>
        <AdminBookingsContent />
      </AdminCheck>
    </BookingGate>
  );
}
