'use client';

import { useMemo, useState } from 'react';
import {
  AlarmClock, CalendarDays, CheckCircle2, Banknote, Hourglass, Loader2, Pencil, Plus,
  Scale, Trash2, UserCheck, UserX, Wallet,
} from 'lucide-react';

import {
  BookingGate, Countdown, MockBanner, ModeBadge, MoneyRow, PageHeader, PersonAvatar,
  RulesCard, SegmentedTabs, SkeletonList, StateBlock, StatusBadge,
} from '@/components/booking/booking-ui';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/lib/auth-context';
import {
  dhakaDateKey, dhakaToIso, formatDate, formatDurationSeconds, formatMinutes, formatTaka, formatTime, formatTimeRange,
  SLOT_OFFER_LABEL, toBnDigits, toTimeInputValue,
} from '@/lib/booking/format';
import { MOCK_LISTENER_ID } from '@/lib/booking/mock-data';
import { bookingActions, useBookingStore } from '@/lib/booking/store';
import { resolveDataSource } from '@/lib/booking/live-source';
import { BookingSession } from '@/components/booking/session';
import {
  deriveLiveStatus, feePreview, freeMinutesInSlot, isBlockingStatus, isTerminalStatus,
  LISTENER_CHECKIN_GRACE_MINUTES, nextWaitingScreenAt, rangeLength, rangeOf, SLOT_ERROR_TEXT,
  validateSlot, WAITING_ROOM_OPENS_MINUTES,
} from '@/lib/booking/rules';
import type { AvailabilitySlot, Booking, BookingStoreState, SlotModeOffer } from '@/lib/booking/types';

type Tab = 'slots' | 'bookings' | 'dues';

const localDateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function ListenerSlotsContent() {
  const { profile } = useAuth();
  const store = useBookingStore();
  const { state, status, nowMinute, now } = store;
  const [tab, setTab] = useState<Tab>('slots');
  const me = resolveDataSource() === 'supabase' ? (profile?.id ?? '') : MOCK_LISTENER_ID;

  const mySlots = useMemo(
    () => (state ? state.slots.filter((s) => s.listenerId === me).sort((a, b) => a.startAt.localeCompare(b.startAt)) : []),
    [state, me],
  );
  const myBookings = useMemo(
    () => (state ? state.bookings.filter((b) => b.listenerId === me) : []),
    [state, me],
  );
  const active = myBookings.filter((b) => isBlockingStatus(b.status)).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const ledger = state?.ledgers.find((l) => l.listenerId === me);
  const upcomingSlots = mySlots.filter((s) => s.enabled && rangeOf(s).end > nowMinute);
  const totalFree = upcomingSlots.reduce(
    (sum, s) => sum + freeMinutesInSlot(
      { start: Math.max(rangeOf(s).start, nowMinute), end: rangeOf(s).end },
      active.map(rangeOf),
    ),
    0,
  );
  const expectedIncome = active.reduce(
    (sum, b) => sum + feePreview(b.lockedRate, b.durationMinutes).listenerIncome,
    0,
  );

  return (
    <main className="min-h-screen bg-[#f7f7fb] pb-16 text-gray-900">
      <PageHeader
        title="আমার বুকিং স্লট"
        subtitle={`ফাঁকা সময় দিন, আগাম বুকিং নিন${profile?.nickname ? ` · ${profile.nickname}` : ''}`}
        backHref="/home/b"
        accent="violet"
      />
      <div className="mx-auto max-w-lg space-y-4 px-4 pt-4">
        <MockBanner />
        {status === 'loading' && <SkeletonList rows={3} />}
        {status === 'error' && (
          <StateBlock kind="error" title="স্লট তথ্য লোড করা যায়নি" description={store.error ?? undefined} onRetry={store.retry} />
        )}
        {status === 'ready' && state && (
          <>
            {!state.featureEnabled && (
              <StateBlock kind="off" title="আগাম বুকিং ফিচার এখন বন্ধ" description="নতুন স্লট ও বুকিং বন্ধ আছে; নিশ্চিত বুকিং বহাল থাকবে।" />
            )}

            <section className="grid grid-cols-2 gap-3" aria-label="সারসংক্ষেপ">
              <StatTile icon={<AlarmClock size={18} />} label="মোট ফাঁকা সময়" value={formatMinutes(totalFree)} />
              <StatTile icon={<CalendarDays size={18} />} label="আসন্ন বুকিং" value={`${toBnDigits(active.length)}টি`} />
              <StatTile icon={<Banknote size={18} />} label="প্রত্যাশিত আয়" value={formatTaka(expectedIncome)} />
              <StatTile icon={<Scale size={18} />} label="বকেয়া জরিমানা" value={formatTaka(ledger?.dueAmount ?? 0)} tone={ledger && ledger.dueAmount > 0 ? 'red' : undefined} />
            </section>

            <WaitingScreen bookings={active} state={state} now={now} nowMinute={nowMinute} />

            <SegmentedTabs<Tab>
              accent="violet"
              value={tab}
              onChange={setTab}
              items={[
                { value: 'slots', label: 'ফাঁকা সময়', count: upcomingSlots.length },
                { value: 'bookings', label: 'বুকিং', count: active.length },
                { value: 'dues', label: 'জরিমানা' },
              ]}
            />

            {tab === 'slots' && (
              <SlotManager slots={mySlots} state={state} listenerId={me} nowMinute={nowMinute} disabled={!state.featureEnabled} />
            )}
            {tab === 'bookings' && (
              <BookingList bookings={myBookings} state={state} now={now} nowMinute={nowMinute} />
            )}
            {tab === 'dues' && <DuesPanel bookings={myBookings} state={state} listenerId={me} />}

            <RulesCard audience="listener" />
          </>
        )}
      </div>
    </main>
  );
}

function StatTile({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone?: 'red' }) {
  return (
    <div className="rounded-2xl border border-violet-100 bg-white p-4">
      <div className="flex items-center gap-2 text-violet-600" aria-hidden>{icon}</div>
      <p className="mt-2 text-[11px] text-gray-500">{label}</p>
      <p className={`text-lg font-extrabold ${tone === 'red' ? 'text-red-600' : 'text-gray-900'}`}>{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Waiting screen (rule 12)
// ---------------------------------------------------------------------------
function WaitingScreen({
  bookings, state, now, nowMinute,
}: { bookings: Booking[]; state: BookingStoreState; now: number; nowMinute: number }) {
  const remote = resolveDataSource() === 'supabase';
  const running = remote ? undefined : bookings.find((b) => deriveLiveStatus(b, nowMinute) === 'running');
  const next = bookings.find((b) => remote ? rangeOf(b).end > nowMinute : rangeOf(b).start > nowMinute);
  const guestName = (id: string) => state.guests.find((g) => g.id === id)?.name ?? 'Guest';
  const [msg, setMsg] = useState('');
  if (!running && !next) return null;

  if (running) {
    const opensAt = nextWaitingScreenAt(rangeOf(running));
    return (
      <section className="rounded-3xl bg-gradient-to-br from-green-600 to-emerald-700 p-5 text-white shadow-lg" aria-live="polite">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs text-white/80">চলমান সেশন</p>
            <p className="text-lg font-extrabold">{guestName(running.guestId)}</p>
            <p className="text-xs text-white/80">{formatTimeRange(running.startAt, running.endAt)}</p>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2 text-white">
            <Countdown targetMs={new Date(running.endAt).getTime()} now={now} label="শেষ হতে" />
          </div>
        </div>
        {next && (
          <p className="mt-3 rounded-xl bg-white/15 px-3 py-2 text-xs">
            এই সেশন শেষে {toBnDigits(1)} মিনিট বিরতির পর ({formatTime(new Date(opensAt * 60_000).toISOString())}) পরের বুকিংয়ের ওয়েটিং স্ক্রিন খুলবে: {guestName(next.guestId)}, {formatTime(next.startAt)}।
          </p>
        )}
      </section>
    );
  }

  const n = next!;
  const r = rangeOf(n);
  const prevEnd = state.bookings
    .filter((b) => b.listenerId === n.listenerId && b.id !== n.id && rangeOf(b).end <= r.start)
    .reduce((max, b) => Math.max(max, rangeOf(b).end), -Infinity);
  const waitingOpen =
    nowMinute >= r.start - WAITING_ROOM_OPENS_MINUTES ||
    (Number.isFinite(prevEnd) && nowMinute >= nextWaitingScreenAt({ start: prevEnd, end: prevEnd }));
  if (!waitingOpen) return null;
  const checkedIn = n.listenerCheckInDelaySeconds !== null;
  const canCheckIn = !checkedIn && nowMinute >= r.start - WAITING_ROOM_OPENS_MINUTES && nowMinute < r.start + LISTENER_CHECKIN_GRACE_MINUTES;

  return (
    <section className="rounded-3xl bg-gradient-to-br from-violet-600 to-indigo-700 p-5 text-white shadow-lg" aria-live="polite">
      <div className="flex items-start justify-between">
        <div>
          <p className="flex items-center gap-1 text-xs text-white/80"><Hourglass size={13} aria-hidden /> পরের বুকিংয়ের ওয়েটিং স্ক্রিন</p>
          <p className="text-lg font-extrabold">{guestName(n.guestId)}</p>
          <p className="text-xs text-white/80">{formatTimeRange(n.startAt, n.endAt)} · {formatMinutes(n.durationMinutes)}</p>
        </div>
        <div className="rounded-xl bg-white/15 px-3 py-2">
          <Countdown targetMs={new Date(n.startAt).getTime()} now={now} label="শুরু হতে" />
        </div>
      </div>
      {resolveDataSource() === 'supabase' && <BookingSession key={n.id} booking={n} now={now} />}
      {checkedIn ? (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2 text-sm font-bold">
          <CheckCircle2 size={16} aria-hidden /> আপনি চেক-ইন করেছেন — Guest-এর অপেক্ষায়
        </p>
      ) : (
        <button
          type="button"
          disabled={!canCheckIn}
          onClick={async () => {
            const res = await bookingActions.listenerCheckIn(n.id);
            setMsg(res.ok ? 'চেক-ইন সম্পন্ন।' : res.message);
          }}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-violet-700 disabled:opacity-60"
        >
          <UserCheck size={16} aria-hidden />
          {canCheckIn ? 'এখনই চেক-ইন করুন' : `শুরুর ${toBnDigits(WAITING_ROOM_OPENS_MINUTES)} মিনিট আগে চেক-ইন খুলবে`}
        </button>
      )}
      <p className="mt-2 text-[11px] text-white/80">
        শুরুর {toBnDigits(LISTENER_CHECKIN_GRACE_MINUTES)} মিনিটের মধ্যে চেক-ইন না করলে নো-শো ও ১০% জরিমানা হবে।
      </p>
      {msg && <p className="mt-1 text-xs" role="status">{msg}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Slot manager: calendar, multiple creation, edit, disable
// ---------------------------------------------------------------------------
interface Draft { key: string; startAt: string; endAt: string; modeOffer: SlotModeOffer }

function SlotManager({
  slots, state, listenerId, nowMinute, disabled,
}: {
  slots: AvailabilitySlot[]; state: BookingStoreState; listenerId: string; nowMinute: number; disabled: boolean;
}) {
  const [date, setDate] = useState<Date>(() => new Date());
  const [startTime, setStartTime] = useState('20:00');
  const [endTime, setEndTime] = useState('21:00');
  const [modeOffer, setModeOffer] = useState<SlotModeOffer>('audio');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [editing, setEditing] = useState<AvailabilitySlot | null>(null);

  const dateKey = localDateKey(date);
  const daySlots = slots.filter((s) => dhakaDateKey(s.startAt) === dateKey);
  const slotDays = Array.from(new Set(slots.filter((s) => rangeOf(s).end > nowMinute).map((s) => dhakaDateKey(s.startAt))))
    .map((k) => new Date(`${k}T00:00:00`));
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const addDraft = () => {
    setError('');
    setSaved('');
    const startAt = dhakaToIso(dateKey, startTime);
    const endAt = dhakaToIso(dateKey, endTime);
    const check = validateSlot({
      candidate: rangeOf({ startAt, endAt }),
      otherSlots: [...slots.map(rangeOf), ...drafts.map(rangeOf)],
      nowMinute,
    });
    if (!check.ok) {
      setError(SLOT_ERROR_TEXT[check.code]);
      return;
    }
    setDrafts((d) => [...d, { key: `${startAt}-${d.length}`, startAt, endAt, modeOffer }]);
  };

  const saveAll = async () => {
    setSaving(true);
    setError('');
    await new Promise((r) => window.setTimeout(r, 500));
    const res = await bookingActions.createSlots(listenerId, drafts);
    setSaving(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setSaved(`${toBnDigits(drafts.length)}টি স্লট সংরক্ষণ হয়েছে।`);
    setDrafts([]);
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-violet-100 bg-white p-4" aria-labelledby="new-slot-title">
        <h2 id="new-slot-title" className="text-sm font-bold">নতুন ফাঁকা সময় যোগ করুন</h2>
        <div className="mt-3 flex justify-center rounded-xl border border-gray-100">
          <Calendar
            mode="single"
            selected={date}
            onSelect={(d) => d && setDate(d)}
            disabled={{ before: today }}
            modifiers={{ hasSlot: slotDays }}
            modifiersClassNames={{ hasSlot: 'font-bold text-violet-700 underline decoration-violet-400 decoration-2 underline-offset-4' }}
          />
        </div>
        <p className="mt-2 text-center text-xs text-gray-500">নির্বাচিত দিন: {formatDate(dhakaToIso(dateKey, '12:00'))}</p>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="text-xs font-bold text-gray-700">
            শুরুর সময়
            <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-normal" />
          </label>
          <label className="text-xs font-bold text-gray-700">
            শেষের সময়
            <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-normal" />
          </label>
        </div>

        <fieldset className="mt-3">
          <legend className="mb-2 text-xs font-bold text-gray-700">সেশন মোড</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['audio', 'audio_video'] as SlotModeOffer[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={modeOffer === m}
                onClick={() => setModeOffer(m)}
                className={`rounded-xl border px-3 py-2 text-xs font-bold ${modeOffer === m ? 'border-violet-500 bg-violet-600 text-white' : 'border-gray-200 bg-white text-gray-700'}`}
              >
                {SLOT_OFFER_LABEL[m]}
              </button>
            ))}
          </div>
        </fieldset>

        <button
          type="button"
          onClick={addDraft}
          disabled={disabled}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-violet-300 py-2.5 text-sm font-bold text-violet-700 disabled:opacity-50"
        >
          <Plus size={16} aria-hidden /> তালিকায় যোগ করুন
        </button>
        {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600" role="alert">{error}</p>}
        {saved && <p className="mt-2 rounded-lg bg-green-50 px-3 py-2 text-xs text-green-700" role="status">{saved}</p>}

        {drafts.length > 0 && (
          <div className="mt-3 space-y-2">
            <p className="text-xs font-bold text-gray-700">সংরক্ষণের অপেক্ষায় ({toBnDigits(drafts.length)}টি)</p>
            {drafts.map((d) => (
              <div key={d.key} className="flex items-center justify-between rounded-xl bg-violet-50 px-3 py-2 text-xs">
                <span>
                  {formatDate(d.startAt)} · {formatTimeRange(d.startAt, d.endAt)} · {formatMinutes(rangeLength(rangeOf(d)))}
                </span>
                <span className="flex items-center gap-2">
                  <ModeBadge mode={d.modeOffer} />
                  <button type="button" aria-label="খসড়া মুছুন" onClick={() => setDrafts((x) => x.filter((y) => y.key !== d.key))} className="text-red-500">
                    <Trash2 size={14} />
                  </button>
                </span>
              </div>
            ))}
            <button
              type="button"
              onClick={() => void saveAll()}
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden />} সব স্লট সংরক্ষণ করুন
            </button>
          </div>
        )}
      </section>

      <section aria-labelledby="day-slots-title" className="space-y-2">
        <h2 id="day-slots-title" className="text-sm font-bold">{formatDate(dhakaToIso(dateKey, '12:00'))}-এর স্লট</h2>
        {daySlots.length === 0 ? (
          <StateBlock kind="empty" title="এই দিনে কোনো স্লট নেই" description="উপরে সময় দিয়ে স্লট যোগ করুন।" />
        ) : (
          daySlots.map((s) => <SlotRow key={s.id} slot={s} state={state} nowMinute={nowMinute} onEdit={() => setEditing(s)} />)
        )}
      </section>

      <section aria-labelledby="all-slots-title" className="space-y-2">
        <h2 id="all-slots-title" className="text-sm font-bold">সব আসন্ন স্লট</h2>
        {slots.filter((s) => rangeOf(s).end > nowMinute).length === 0 ? (
          <StateBlock kind="empty" title="কোনো আসন্ন স্লট নেই" />
        ) : (
          slots.filter((s) => rangeOf(s).end > nowMinute).map((s) => (
            <SlotRow key={s.id} slot={s} state={state} nowMinute={nowMinute} onEdit={() => setEditing(s)} showDate />
          ))
        )}
      </section>

      {editing && <EditSlotDialog slot={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SlotRow({
  slot, state, nowMinute, onEdit, showDate,
}: { slot: AvailabilitySlot; state: BookingStoreState; nowMinute: number; onEdit: () => void; showDate?: boolean }) {
  const bookings = state.bookings.filter((b) => b.slotId === slot.id && isBlockingStatus(b.status));
  const free = freeMinutesInSlot(rangeOf(slot), bookings.map(rangeOf));
  const past = rangeOf(slot).end <= nowMinute;
  return (
    <div className={`rounded-2xl border bg-white p-3 ${slot.enabled ? 'border-gray-100' : 'border-dashed border-gray-300 opacity-70'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {showDate && <p className="text-[11px] text-gray-500">{formatDate(slot.startAt)}</p>}
          <p className="text-sm font-bold">{formatTimeRange(slot.startAt, slot.endAt)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <ModeBadge mode={slot.modeOffer} />
            <span className="text-[11px] text-gray-500">
              মোট {formatMinutes(rangeLength(rangeOf(slot)))} · ফাঁকা {formatMinutes(free)} · বুকিং {toBnDigits(bookings.length)}টি
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={onEdit} disabled={past} aria-label="স্লট সম্পাদনা" className="rounded-lg bg-gray-50 p-2 text-gray-600 disabled:opacity-40">
            <Pencil size={15} />
          </button>
          <Switch
            checked={slot.enabled}
            disabled={past}
            onCheckedChange={(v) => bookingActions.setSlotEnabled(slot.id, v)}
            aria-label={slot.enabled ? 'স্লট বন্ধ করুন' : 'স্লট চালু করুন'}
          />
        </div>
      </div>
      {!slot.enabled && bookings.length > 0 && (
        <p className="mt-2 text-[11px] text-amber-700">স্লট বন্ধ — নতুন বুকিং নেওয়া হবে না, তবে {toBnDigits(bookings.length)}টি নিশ্চিত বুকিং বহাল আছে।</p>
      )}
    </div>
  );
}

function EditSlotDialog({ slot, onClose }: { slot: AvailabilitySlot; onClose: () => void }) {
  const dateKey = dhakaDateKey(slot.startAt);
  const [start, setStart] = useState(toTimeInputValue(slot.startAt));
  const [end, setEnd] = useState(toTimeInputValue(slot.endAt));
  const [modeOffer, setModeOffer] = useState<SlotModeOffer>(slot.modeOffer);
  const [error, setError] = useState('');
  const save = async () => {
    const res = await bookingActions.updateSlot(slot.id, {
      startAt: dhakaToIso(dateKey, start), endAt: dhakaToIso(dateKey, end), modeOffer,
    });
    if (!res.ok) setError(res.message);
    else onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm rounded-2xl">
        <DialogHeader>
          <DialogTitle>স্লট সম্পাদনা</DialogTitle>
          <DialogDescription>{formatDate(slot.startAt)} — নিশ্চিত বুকিংয়ের সময় বাদ দেওয়া যাবে না।</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-bold text-gray-700">
            শুরু
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-normal" />
          </label>
          <label className="text-xs font-bold text-gray-700">
            শেষ
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-normal" />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(['audio', 'audio_video'] as SlotModeOffer[]).map((m) => (
            <button key={m} type="button" aria-pressed={modeOffer === m} onClick={() => setModeOffer(m)}
              className={`rounded-xl border px-3 py-2 text-xs font-bold ${modeOffer === m ? 'border-violet-500 bg-violet-600 text-white' : 'border-gray-200'}`}>
              {SLOT_OFFER_LABEL[m]}
            </button>
          ))}
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600" role="alert">{error}</p>}
        <DialogFooter className="gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-gray-200 px-4 py-2 text-sm">বাতিল</button>
          <button type="button" onClick={save} className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-bold text-white">সংরক্ষণ</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------
function BookingList({
  bookings, state, now, nowMinute,
}: { bookings: Booking[]; state: BookingStoreState; now: number; nowMinute: number }) {
  const upcoming = bookings.filter((b) => !isTerminalStatus(b.status)).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = bookings.filter((b) => isTerminalStatus(b.status)).sort((a, b) => b.startAt.localeCompare(a.startAt));
  const guestName = (id: string) => state.guests.find((g) => g.id === id)?.name ?? 'Guest';

  const row = (b: Booking) => {
    const live = deriveLiveStatus(b, nowMinute);
    const r = rangeOf(b);
    const checkedIn = b.listenerCheckInDelaySeconds !== null;
    const noShowRisk = !checkedIn && !isTerminalStatus(b.status) && nowMinute >= r.start;
    const income = b.settlement ? b.settlement.listenerEarning : feePreview(b.lockedRate, b.durationMinutes).listenerIncome;
    return (
      <article key={b.id} className="rounded-2xl border border-gray-100 bg-white p-4">
        <div className="flex items-start gap-3">
          <PersonAvatar name={guestName(b.guestId)} size={40} tone="violet" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold">{guestName(b.guestId)}</h3>
              <StatusBadge status={live} />
            </div>
            <p className="mt-1 text-xs text-gray-600">{formatDate(b.startAt)} · {formatTimeRange(b.startAt, b.endAt)}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <ModeBadge mode={b.mode} />
              <span className="text-[11px] text-gray-500">{formatMinutes(b.durationMinutes)}</span>
            </div>
          </div>
          {!isTerminalStatus(b.status) && live !== 'running' && (
            <Countdown targetMs={new Date(b.startAt).getTime()} now={now} label="শুরু হতে" />
          )}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
          <div className="rounded-xl bg-gray-50 p-2">
            <p className="text-gray-500">{b.settlement ? 'প্রকৃত আয়' : 'প্রত্যাশিত আয়'}</p>
            <p className="font-bold text-gray-900">{formatTaka(income)}</p>
          </div>
          <div className="rounded-xl bg-gray-50 p-2">
            <p className="text-gray-500">চেক-ইন</p>
            <p className={`flex items-center justify-center gap-1 font-bold ${checkedIn ? 'text-green-700' : 'text-gray-600'}`}>
              {checkedIn ? <UserCheck size={12} aria-hidden /> : null}
              {checkedIn ? (b.listenerCheckInDelaySeconds ? `${formatDurationSeconds(b.listenerCheckInDelaySeconds)} দেরি` : 'সময়মতো') : 'হয়নি'}
            </p>
          </div>
          <div className="rounded-xl bg-gray-50 p-2">
            <p className="text-gray-500">নো-শো</p>
            <p className={`flex items-center justify-center gap-1 font-bold ${b.settlement?.noShowParty === 'listener' || noShowRisk ? 'text-red-600' : 'text-gray-600'}`}>
              {b.settlement?.noShowParty === 'listener' ? <><UserX size={12} aria-hidden /> আপনি</> :
                b.settlement?.noShowParty === 'guest' ? 'Guest' :
                noShowRisk ? 'ঝুঁকি' : 'না'}
            </p>
          </div>
        </div>
        {noShowRisk && (
          <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[11px] text-red-700" role="alert">
            এখনই চেক-ইন করুন — {formatTime(new Date((r.start + LISTENER_CHECKIN_GRACE_MINUTES) * 60_000).toISOString())}-এর পর নো-শো হবে।
          </p>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-labelledby="up-bookings">
        <h2 id="up-bookings" className="text-sm font-bold">আসন্ন বুকিং</h2>
        {upcoming.length === 0 ? <StateBlock kind="empty" title="কোনো আসন্ন বুকিং নেই" /> : upcoming.map(row)}
      </section>
      <section className="space-y-2" aria-labelledby="past-bookings">
        <h2 id="past-bookings" className="text-sm font-bold">পূর্বের বুকিং</h2>
        {past.length === 0 ? <StateBlock kind="empty" title="এখনো কোনো সম্পন্ন বুকিং নেই" /> : past.map(row)}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Penalty and due summary
// ---------------------------------------------------------------------------
function DuesPanel({ bookings, state, listenerId }: { bookings: Booking[]; state: BookingStoreState; listenerId: string }) {
  const ledger = state.ledgers.find((l) => l.listenerId === listenerId);
  const penalties = bookings.filter((b) => b.settlement?.noShowParty === 'listener');
  const totalPenalty = penalties.reduce((s, b) => s + (b.settlement?.penaltyAmount ?? 0), 0);
  const totalDeducted = penalties.reduce((s, b) => s + (b.settlement?.penaltyDeducted ?? 0), 0);
  const earned = bookings.reduce((s, b) => s + (b.settlement?.listenerEarning ?? 0), 0);
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-violet-100 bg-white p-4" aria-labelledby="due-title">
        <h2 id="due-title" className="flex items-center gap-2 text-sm font-bold">
          <Wallet size={16} className="text-violet-600" aria-hidden /> জরিমানা ও বকেয়া সারসংক্ষেপ (মক)
        </h2>
        <div className="mt-2">
          <MoneyRow label="মোট জরিমানা" value={formatTaka(totalPenalty)} />
          <MoneyRow label="ব্যালেন্স থেকে কাটা হয়েছে" value={formatTaka(totalDeducted)} />
          <MoneyRow label="আয় থেকে আদায় হয়েছে" value={formatTaka(ledger?.recoveredAmount ?? 0)} tone="green" />
          <div className="my-2 border-t border-dashed border-gray-200" />
          <MoneyRow label="বর্তমান বকেয়া" value={formatTaka(ledger?.dueAmount ?? 0)} strong tone={ledger && ledger.dueAmount > 0 ? 'red' : 'gray'} />
          <MoneyRow label="বুকিং থেকে মোট আয়" value={formatTaka(earned)} />
          <MoneyRow label="মক ব্যালেন্স" value={formatTaka(ledger?.mockBalance ?? 0)} />
        </div>
        <p className="mt-2 text-[11px] text-gray-500">বকেয়া থাকলে পরের বুকিং আয় থেকে আগে বকেয়া কেটে নেওয়া হবে।</p>
      </section>
      {penalties.length === 0 ? (
        <StateBlock kind="empty" title="কোনো জরিমানা নেই" description="চমৎকার! আপনি প্রতিটি বুকিংয়ে সময়মতো উপস্থিত ছিলেন।" />
      ) : (
        penalties.map((b) => (
          <article key={b.id} className="rounded-2xl border border-red-100 bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">{formatDate(b.startAt)} · {formatTime(b.startAt)}</p>
              <StatusBadge status={b.status} />
            </div>
            <MoneyRow label="বুকিং ফি" value={formatTaka(b.guestFee)} />
            <MoneyRow label="জরিমানা (১০%)" value={formatTaka(b.settlement!.penaltyAmount)} tone="red" />
            <MoneyRow label="কাটা হয়েছে" value={formatTaka(b.settlement!.penaltyDeducted)} />
            <MoneyRow label="বকেয়া হয়েছে" value={formatTaka(b.settlement!.dueAmount)} tone="red" />
          </article>
        ))
      )}
    </div>
  );
}

export default function ListenerBookingSlotsPage() {
  return (
    <BookingGate>
      <ListenerSlotsContent />
    </BookingGate>
  );
}

