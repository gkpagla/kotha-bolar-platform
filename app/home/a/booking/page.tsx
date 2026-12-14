'use client';

import { useMemo, useState } from 'react';
import {
  CalendarClock, CheckCircle2, ChevronDown, ChevronUp, Clock, Hourglass, Loader2,
  Lock, Plus, TimerReset, TriangleAlert, Users,
} from 'lucide-react';

import {
  BookingGate, Countdown, MockBanner, ModeBadge, MoneyRow, PageHeader, PersonAvatar,
  RulesCard, SegmentedTabs, SkeletonList, StateBlock, StatusBadge, VerifiedBadge,
} from '@/components/booking/booking-ui';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/lib/auth-context';
import {
  END_REASON_LABEL, formatDate, formatDurationSeconds, formatMinutes, formatTaka, formatTime, formatTimeRange,
  SESSION_MODE_LABEL, toBnDigits,
} from '@/lib/booking/format';
import { MOCK_GUEST_ID } from '@/lib/booking/mock-data';
import { bookingActions, useBookingStore } from '@/lib/booking/store';
import { resolveDataSource } from '@/lib/booking/live-source';
import { liveBookingActions } from '@/lib/booking/live-actions';
import { BookingSession } from '@/components/booking/session';
import {
  canGuestCancelBooking, deriveLiveStatus, durationOptions, EXTENSION_MINUTES, feePreview,
  findAvailableStarts, fromEpochMinute, getExtensionState, isBlockingStatus, isTerminalStatus,
  lockRate, maxBookableDuration, rangeOf,
} from '@/lib/booking/rules';
import type {
  AvailabilitySlot, Booking, BookingStoreState, ListenerSummary, SessionMode,
} from '@/lib/booking/types';

type Tab = 'find' | 'upcoming' | 'history';

function GuestBookingContent() {
  const { profile } = useAuth();
  const store = useBookingStore();
  const { state, status, nowMinute, now } = store;
  const [tab, setTab] = useState<Tab>('find');
  const [flash, setFlash] = useState('');
  const me = resolveDataSource() === 'supabase' ? (profile?.id ?? '') : MOCK_GUEST_ID;

  const myBookings = useMemo(
    () => (state ? state.bookings.filter((b) => b.guestId === me) : []),
    [state, me],
  );
  const upcoming = myBookings
    .filter((b) => !isTerminalStatus(b.status))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const history = myBookings
    .filter((b) => isTerminalStatus(b.status))
    .sort((a, b) => b.startAt.localeCompare(a.startAt));

  return (
    <main className="min-h-screen bg-[#f7f7fb] pb-16 text-gray-900">
      <PageHeader
        title="আগাম সেশন বুকিং"
        subtitle={`নির্দিষ্ট সময়ে কথা বলুন${profile?.nickname ? ` · ${profile.nickname}` : ''}`}
        backHref="/home/a"
      />
      <div className="mx-auto max-w-lg space-y-4 px-4 pt-4">
        <MockBanner />
        {flash && (
          <p className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-medium text-green-700" role="status">
            <CheckCircle2 size={18} aria-hidden /> {flash}
          </p>
        )}

        {status === 'loading' && <SkeletonList rows={4} />}
        {status === 'error' && (
          <StateBlock kind="error" title="বুকিং তথ্য লোড করা যায়নি" description={store.error ?? undefined} onRetry={store.retry} />
        )}
        {status === 'ready' && state && !state.featureEnabled && (
          <StateBlock kind="off" title="আগাম বুকিং এখন বন্ধ আছে" description="Admin ফিচারটি চালু করলে এখানে বুকিং করা যাবে। আপনার নিশ্চিত বুকিং বহাল থাকবে।" />
        )}

        {status === 'ready' && state && (
          <>
            <SegmentedTabs<Tab>
              value={tab}
              onChange={setTab}
              items={[
                { value: 'find', label: 'Listener খুঁজুন' },
                { value: 'upcoming', label: 'আসন্ন', count: upcoming.length },
                { value: 'history', label: 'ইতিহাস', count: history.length },
              ]}
            />

            {tab === 'find' && state.featureEnabled && (
              <ListenerDirectory
                state={state}
                nowMinute={nowMinute}
                guestId={me}
                onBooked={(msg) => {
                  setFlash(msg);
                  setTab('upcoming');
                  window.setTimeout(() => setFlash(''), 5000);
                }}
              />
            )}

            {tab === 'upcoming' && (
              upcoming.length === 0 ? (
                <StateBlock kind="empty" title="কোনো আসন্ন বুকিং নেই" description="Listener খুঁজুন ট্যাব থেকে একটি সময় বুক করুন।" />
              ) : (
                <div className="space-y-3">
                  {upcoming.map((b) => (
                    <UpcomingCard key={b.id} booking={b} state={state} now={now} nowMinute={nowMinute} guestId={me} />
                  ))}
                </div>
              )
            )}

            {tab === 'history' && (
              history.length === 0 ? (
                <StateBlock kind="empty" title="বুকিং ইতিহাস খালি" />
              ) : (
                <div className="space-y-3">
                  {history.map((b) => <HistoryCard key={b.id} booking={b} state={state} />)}
                </div>
              )
            )}

            <RulesCard audience="guest" />
          </>
        )}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Listener directory + booking form
// ---------------------------------------------------------------------------

function ListenerDirectory({
  state, nowMinute, guestId, onBooked,
}: {
  state: BookingStoreState; nowMinute: number; guestId: string; onBooked: (msg: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const entries = state.listeners.map((l) => ({
    listener: l,
    slots: state.slots
      .filter((s) => s.listenerId === l.id && s.enabled && rangeOf(s).end > nowMinute)
      .sort((a, b) => a.startAt.localeCompare(b.startAt)),
  }));

  if (entries.length === 0) {
    return <StateBlock kind="empty" title="কোনো Listener পাওয়া যায়নি" />;
  }

  return (
    <section className="space-y-3" aria-label="Listener তালিকা">
      <p className="flex items-center gap-2 text-xs text-gray-500">
        <Users size={14} aria-hidden /> {toBnDigits(entries.length)} জন Listener · বর্তমান রেট: অডিও {formatTaka(state.rateCard.audioPerMinute)}/মিনিট · ভিডিও {formatTaka(state.rateCard.videoPerMinute)}/মিনিট
      </p>
      {entries.map(({ listener, slots }) => {
        const offers = new Set(slots.map((s) => s.modeOffer));
        const open = openId === listener.id;
        return (
          <article key={listener.id} className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
            <div className="flex items-start gap-3 p-4">
              <PersonAvatar name={listener.name} photoUrl={listener.photoUrl} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold">{listener.name}</h3>
                  <VerifiedBadge verified={listener.verified} />
                </div>
                <p className="mt-0.5 text-xs text-gray-500">শখ: {listener.hobby}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {offers.size === 0 ? (
                    <span className="text-[11px] text-gray-400">এখন কোনো ফাঁকা সময় নেই</span>
                  ) : (
                    Array.from(offers).map((o) => <ModeBadge key={o} mode={o} />)
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={slots.length === 0}
                onClick={() => setOpenId(open ? null : listener.id)}
                aria-expanded={open}
                aria-controls={`slots-${listener.id}`}
                className="flex shrink-0 items-center gap-1 rounded-xl bg-orange-500 px-3 py-2 text-xs font-bold text-white disabled:bg-gray-200 disabled:text-gray-500"
              >
                {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                {slots.length > 0 ? `${toBnDigits(slots.length)}টি সময়` : 'ফাঁকা নেই'}
              </button>
            </div>
            {open && (
              <div id={`slots-${listener.id}`} className="border-t border-gray-100 bg-orange-50/30 p-4">
                <SlotPicker
                  listener={listener}
                  slots={slots}
                  state={state}
                  nowMinute={nowMinute}
                  guestId={guestId}
                  onBooked={(msg) => {
                    setOpenId(null);
                    onBooked(msg);
                  }}
                />
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

function SlotPicker({
  listener, slots, state, nowMinute, guestId, onBooked,
}: {
  listener: ListenerSummary;
  slots: AvailabilitySlot[];
  state: BookingStoreState;
  nowMinute: number;
  guestId: string;
  onBooked: (msg: string) => void;
}) {
  const [slotId, setSlotId] = useState<string>(slots[0]?.id ?? '');
  const slot = slots.find((s) => s.id === slotId) ?? slots[0];
  const existing = state.bookings
    .filter((b) => b.listenerId === listener.id && isBlockingStatus(b.status))
    .map(rangeOf);

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-xs font-bold text-gray-700">ফাঁকা সময় বেছে নিন</legend>
        <div className="grid gap-2">
          {slots.map((s) => {
            const max = maxBookableDuration({ slot: rangeOf(s), existingBookings: existing, nowMinute });
            const selected = s.id === slot?.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSlotId(s.id)}
                aria-pressed={selected}
                disabled={max === 0}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-colors disabled:opacity-50 ${selected ? 'border-orange-400 bg-white ring-2 ring-orange-200' : 'border-gray-200 bg-white'}`}
              >
                <span>
                  <span className="block font-bold text-gray-800">{formatDate(s.startAt)}</span>
                  <span className="text-gray-500">{formatTimeRange(s.startAt, s.endAt)}</span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <ModeBadge mode={s.modeOffer} />
                  <span className="text-[10px] text-gray-500">{max > 0 ? `সর্বোচ্চ ${formatMinutes(max)}` : 'পূর্ণ'}</span>
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
      {slot && (
        <BookingForm
          key={slot.id}
          listener={listener}
          slot={slot}
          state={state}
          existing={existing}
          nowMinute={nowMinute}
          guestId={guestId}
          onBooked={onBooked}
        />
      )}
    </div>
  );
}

function BookingForm({
  listener, slot, state, existing, nowMinute, guestId, onBooked,
}: {
  listener: ListenerSummary;
  slot: AvailabilitySlot;
  state: BookingStoreState;
  existing: { start: number; end: number }[];
  nowMinute: number;
  guestId: string;
  onBooked: (msg: string) => void;
}) {
  const range = rangeOf(slot);
  const max = maxBookableDuration({ slot: range, existingBookings: existing, nowMinute });
  const options = durationOptions(max);
  const [mode, setMode] = useState<SessionMode>('audio');
  const [duration, setDuration] = useState<number>(options[0] ?? 10);
  const starts = findAvailableStarts({ slot: range, durationMinutes: duration, existingBookings: existing, nowMinute });
  const [start, setStart] = useState<number | null>(null);
  const chosenStart = start !== null && starts.includes(start) ? start : starts[0] ?? null;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [agree, setAgree] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const rate = lockRate(state.rateCard, mode, new Date().toISOString());
  const fee = feePreview(rate, duration);

  if (options.length === 0) {
    return <StateBlock kind="empty" title="এই স্লটে আর বুক করার মতো সময় নেই" description="অন্য কোনো সময় বেছে নিন।" />;
  }

  const confirm = async () => {
    if (chosenStart === null) return;
    setSubmitting(true);
    setError('');
    await new Promise((r) => window.setTimeout(r, 600));
    const result = await bookingActions.createBooking({
      guestId, slotId: slot.id, startMinute: chosenStart, durationMinutes: duration, mode,
    });
    setSubmitting(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setConfirmOpen(false);
    onBooked(`${listener.name}-এর সাথে ${formatTime(fromEpochMinute(chosenStart))}-এ বুকিং নিশ্চিত হয়েছে।`);
  };

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-xs font-bold text-gray-700">সেশন মোড</legend>
        <div className="grid grid-cols-2 gap-2">
          {(['audio', 'video'] as SessionMode[]).map((m) => {
            const disabled = m === 'video' && slot.modeOffer !== 'audio_video';
            return (
              <button
                key={m}
                type="button"
                disabled={disabled}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-xl border px-3 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 ${mode === m ? 'border-orange-400 bg-orange-500 text-white' : 'border-gray-200 bg-white text-gray-700'}`}
              >
                {m === 'audio' ? 'শুধু অডিও' : 'অডিও + ভিডিও'}
                <span className="block text-[10px] font-normal opacity-80">
                  {formatTaka(m === 'audio' ? state.rateCard.audioPerMinute : state.rateCard.videoPerMinute)}/মিনিট
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div>
        <label htmlFor={`duration-${slot.id}`} className="mb-2 block text-xs font-bold text-gray-700">
          সময়কাল (কমপক্ষে ১০ মিনিট)
        </label>
        <select
          id={`duration-${slot.id}`}
          value={duration}
          onChange={(e) => setDuration(Number(e.target.value))}
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300"
        >
          {options.map((d) => <option key={d} value={d}>{formatMinutes(d)}</option>)}
        </select>
      </div>

      <fieldset>
        <legend className="mb-2 text-xs font-bold text-gray-700">শুরুর সময়</legend>
        {starts.length === 0 ? (
          <p className="text-xs text-red-600">এই সময়কালের জন্য কোনো শুরুর সময় ফাঁকা নেই।</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {starts.slice(0, 18).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={chosenStart === m}
                onClick={() => setStart(m)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${chosenStart === m ? 'border-orange-500 bg-orange-500 text-white' : 'border-gray-200 bg-white text-gray-700'}`}
              >
                {formatTime(fromEpochMinute(m))}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <div className="rounded-2xl border border-orange-100 bg-white p-4">
        <p className="mb-1 flex items-center gap-1.5 text-xs font-bold text-gray-700">
          <Lock size={13} aria-hidden /> বুকিং ফি
        </p>
        <MoneyRow label="বর্তমান রেগুলার রেট" value={`${formatTaka(fee.guestPerMinute)}/মিনিট`} />
        <MoneyRow label="সময়কাল" value={formatMinutes(duration)} />
        {chosenStart !== null && (
          <MoneyRow label="নির্দিষ্ট সময়" value={formatTimeRange(fromEpochMinute(chosenStart), fromEpochMinute(chosenStart + duration))} />
        )}
        <div className="my-2 border-t border-dashed border-gray-200" />
        <MoneyRow label="মোট ফি (পুরোটা রিজার্ভ হবে)" value={formatTaka(fee.guestFee)} strong />
        <p className="mt-2 text-[11px] text-gray-500">বুকিং নিশ্চিত হলে এই রেট লক হয়ে যাবে।</p>
      </div>

      <button
        type="button"
        disabled={chosenStart === null}
        onClick={() => { setAgree(false); setError(''); setConfirmOpen(true); }}
        className="w-full rounded-2xl bg-gradient-to-r from-orange-500 to-rose-500 py-3 text-sm font-bold text-white shadow disabled:opacity-50"
      >
        বুকিং নিশ্চিত করুন · {formatTaka(fee.guestFee)}
      </button>

      <Dialog open={confirmOpen} onOpenChange={(o) => !submitting && setConfirmOpen(o)}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>বুকিং নিশ্চিত করবেন?</DialogTitle>
            <DialogDescription>নিচের তথ্য মিলিয়ে নিন। সময় নির্দিষ্ট — পরে বদলানো যাবে না।</DialogDescription>
          </DialogHeader>
          {chosenStart !== null && (
            <div className="space-y-1 rounded-xl bg-gray-50 p-3">
              <MoneyRow label="Listener" value={listener.name} />
              <MoneyRow label="তারিখ" value={formatDate(fromEpochMinute(chosenStart))} />
              <MoneyRow label="সময়" value={formatTimeRange(fromEpochMinute(chosenStart), fromEpochMinute(chosenStart + duration))} />
              <MoneyRow label="মোড" value={SESSION_MODE_LABEL[mode]} />
              <MoneyRow label="রেট (লক হবে)" value={`${formatTaka(fee.guestPerMinute)}/মিনিট`} />
              <MoneyRow label="মোট ফি" value={formatTaka(fee.guestFee)} strong />
            </div>
          )}
          <label className="flex items-start gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 accent-orange-500" />
            আমি রিফান্ড ও নো-শো নিয়ম পড়েছি — নিজে আগে শেষ করলে টাকা ফেরত হবে না।
          </label>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600" role="alert">{error}</p>}
          <DialogFooter className="gap-2">
            <button type="button" disabled={submitting} onClick={() => setConfirmOpen(false)} className="rounded-xl border border-gray-200 px-4 py-2 text-sm">
              ফিরে যান
            </button>
            <button
              type="button"
              disabled={!agree || submitting}
              onClick={() => void confirm()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {submitting && <Loader2 size={16} className="animate-spin" aria-hidden />}
              নিশ্চিত করুন
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Upcoming + history
// ---------------------------------------------------------------------------

function UpcomingCard({
  booking, state, now, nowMinute, guestId,
}: {
  booking: Booking; state: BookingStoreState; now: number; nowMinute: number; guestId: string;
}) {
  const listener = state.listeners.find((l) => l.id === booking.listenerId);
  const useLiveData = resolveDataSource() === 'supabase';
  const displayedStatus = deriveLiveStatus(booking, nowMinute);
  const live = useLiveData && displayedStatus === 'running' && booking.status !== 'running'
    ? 'waiting' : displayedStatus;
  const r = rangeOf(booking);
  const [msg, setMsg] = useState('');
  const [joining, setJoining] = useState(false);
  const startMs = new Date(booking.startAt).getTime();
  const endMs = new Date(booking.endAt).getTime();
  const ext = getExtensionState({
    booking: r,
    nowMinute,
    otherBookings: state.bookings
      .filter((b) => b.listenerId === booking.listenerId && b.id !== booking.id && isBlockingStatus(b.status))
      .map(rangeOf),
    availability: state.slots.filter((s) => s.listenerId === booking.listenerId && s.enabled).map(rangeOf),
  });
  const progress = Math.min(100, Math.max(0, ((now - startMs) / (endMs - startMs)) * 100));

  return (
    <article className="rounded-2xl border border-gray-100 bg-white p-4" aria-label={`${listener?.name ?? 'Listener'}-এর সাথে বুকিং`}>
      <div className="flex items-start gap-3">
        <PersonAvatar name={listener?.name ?? 'L'} photoUrl={listener?.photoUrl} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold">{listener?.name}</h3>
            <StatusBadge status={live} />
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-gray-600">
            <CalendarClock size={13} aria-hidden /> {formatDate(booking.startAt)} · {formatTimeRange(booking.startAt, booking.endAt)}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <ModeBadge mode={booking.mode} />
            <span className="text-[11px] text-gray-500">{formatMinutes(booking.durationMinutes)} · {formatTaka(booking.guestFee)}</span>
          </div>
        </div>
        {live === 'running' ? (
          <Countdown targetMs={endMs} now={now} label="শেষ হবে" />
        ) : (
          <Countdown targetMs={startMs} now={now} label="শুরু হতে" />
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-[11px] text-gray-600">
        <Lock size={12} aria-hidden />
        লক করা রেট {formatTaka(booking.lockedRate.guestPerMinute)}/মিনিট · শুরু ও শেষ নির্দিষ্ট
      </div>

      {live === 'waiting' && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-700">
          <Hourglass size={14} aria-hidden /> ওয়েটিং রুম খোলা — নির্দিষ্ট সময়ে সেশন শুরু হবে।
          {booking.listenerCheckInDelaySeconds !== null ? ' Listener প্রস্তুত।' : ' Listener এখনো চেক-ইন করেননি।'}
        </p>
      )}
      {useLiveData && live === 'waiting' && !booking.guestArrived && now < endMs && (
        <button type="button" disabled={joining} className="mt-3 w-full rounded-xl bg-violet-600 py-2 text-sm font-bold text-white disabled:opacity-60"
          onClick={async () => {
            setJoining(true);
            try {
              const result = await liveBookingActions.guestJoin(booking.id);
              setMsg(result.ok ? 'আপনি ওয়েটিং রুমে যোগ দিয়েছেন।' : result.message);
              if (result.ok) window.dispatchEvent(new Event('booking:changed'));
            } catch {
              setMsg('যোগ দেওয়া যায়নি। আবার চেষ্টা করুন।');
            } finally {
              setJoining(false);
            }
          }}>
          ওয়েটিং রুমে যোগ দিন
        </button>
      )}

      {useLiveData && <BookingSession key={booking.id} booking={booking} now={now} peerName={listener?.name} />}
      {live === 'running' && (
        <div className="mt-3 space-y-2">
          <div className="h-2 overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="সেশনের অগ্রগতি">
            <div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          {ext.visible && ext.allowed && (
            <button
              type="button"
              onClick={async () => {
                const res = await bookingActions.extendBooking(booking.id);
                setMsg(res.ok ? `${toBnDigits(EXTENSION_MINUTES)} মিনিট বাড়ানো হয়েছে।` : res.message);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 py-2.5 text-sm font-bold text-white"
            >
              <Plus size={16} aria-hidden /> আরও {toBnDigits(EXTENSION_MINUTES)} মিনিট নিন · {formatTaka(booking.lockedRate.guestPerMinute * EXTENSION_MINUTES)}
            </button>
          )}
          {ext.visible && !ext.allowed && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="alert">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
              {ext.reason === 'next_booked'
                ? 'পরের সময়ে আরেকটি বুকিং আছে — সময় বাড়ানো যাবে না। সেশন নির্দিষ্ট সময়ে শেষ হবে।'
                : 'Listener-এর ফাঁকা সময় শেষ — সময় বাড়ানো যাবে না। সেশন নির্দিষ্ট সময়ে শেষ হবে।'}
            </p>
          )}
        </div>
      )}

      {canGuestCancelBooking(booking, guestId, nowMinute) && (
        <button
          type="button"
          onClick={() => {
            const res = bookingActions.cancelBooking(booking.id, guestId);
            setMsg(res.ok ? 'বুকিং বাতিল হয়েছে।' : res.message);
          }}
          className="mt-3 w-full rounded-xl border border-red-200 py-2 text-xs font-bold text-red-600"
        >
          অপেক্ষমাণ বুকিং বাতিল করুন
        </button>
      )}
      {msg && <p className="mt-2 text-xs text-gray-600" role="status">{msg}</p>}
    </article>
  );
}

function HistoryCard({ booking, state }: { booking: Booking; state: BookingStoreState }) {
  const listener = state.listeners.find((l) => l.id === booking.listenerId);
  const s = booking.settlement;
  return (
    <article className="rounded-2xl border border-gray-100 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold">{listener?.name}</h3>
            <StatusBadge status={booking.status} />
          </div>
          <p className="mt-1 text-xs text-gray-500">
            {formatDate(booking.startAt)} · {formatTimeRange(booking.startAt, booking.endAt)}
          </p>
        </div>
        <ModeBadge mode={booking.mode} />
      </div>
      {s ? (
        <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2">
          <MoneyRow label="বুকিং ফি" value={formatTaka(s.guestFee)} />
          <MoneyRow label="রিফান্ড" value={formatTaka(s.refundAmount)} tone={s.refundAmount > 0 ? 'green' : 'gray'} />
          <MoneyRow label="প্রকৃত সংযোগ" value={formatDurationSeconds(s.paidSeconds)} />
          <p className="mt-1 flex items-center gap-1 text-[11px] text-gray-500">
            <TimerReset size={12} aria-hidden />
            {s.noShowParty === 'listener'
              ? 'Listener উপস্থিত হননি — পুরো টাকা ফেরত।'
              : s.noShowParty === 'guest'
                ? 'আপনি যোগ দেননি — টাকা ফেরত হয়নি।'
                : booking.endReason ? END_REASON_LABEL[booking.endReason] : ''}
          </p>
        </div>
      ) : (
        <p className="mt-3 flex items-center gap-1 text-xs text-gray-500">
          <Clock size={12} aria-hidden /> {booking.status === 'cancelled' ? 'পেমেন্টের আগে বাতিল হয়েছে।' : 'সেটেলমেন্ট অপেক্ষমাণ।'}
        </p>
      )}
    </article>
  );
}

export default function GuestBookingPage() {
  return (
    <BookingGate>
      <GuestBookingContent />
    </BookingGate>
  );
}
