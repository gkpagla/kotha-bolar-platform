'use client';

/**
 * Booking Slots v1 — client-side mock store.
 *
 * State lives in memory and in this browser's localStorage only, so Guest,
 * Listener and Admin views share one demo dataset. It NEVER talks to Supabase,
 * the live wallet, or the existing call/settlement RPCs.
 */

import { useCallback, useEffect, useState } from 'react';
import { formatDurationSeconds } from './format';
import { auditEntry, buildMockState, mockId } from './mock-data';
import {
  BOOKING_ERROR_TEXT,
  canGuestCancelBooking,
  EXTENSION_MINUTES,
  feePreview,
  fromEpochMinute,
  getExtensionState,
  isBlockingStatus,
  LISTENER_CHECKIN_GRACE_MINUTES,
  lockRate,
  rangeOf,
  recoverDueFromEarning,
  settleBooking,
  SLOT_ERROR_TEXT,
  toEpochMinute,
  validateBookingRequest,
  validateSlot,
} from './rules';
import type {
  AvailabilitySlot,
  Booking,
  BookingStoreState,
  MinuteRange,
  SessionMode,
  SlotModeOffer,
} from './types';

const STORAGE_KEY = 'opurnota.booking-slots.mock.v1';

type Listener = () => void;

let state: BookingStoreState | null = null;
let loadError: string | null = null;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

function persist() {
  if (typeof window === 'undefined' || !state) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or disabled — the demo keeps working in memory.
  }
}

function isValidState(value: unknown): value is BookingStoreState {
  const v = value as BookingStoreState;
  return (
    !!v && v.version === 1 && Array.isArray(v.slots) && Array.isArray(v.bookings) &&
    Array.isArray(v.listeners) && Array.isArray(v.guests) && Array.isArray(v.ledgers) && !!v.rateCard
  );
}

function load(): void {
  if (state || typeof window === 'undefined') return;
  loadError = null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      state = buildMockState();
      persist();
      return;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isValidState(parsed)) throw new Error('invalid');
    state = parsed;
  } catch {
    loadError = 'সংরক্ষিত ডেমো বুকিং ডেটা পড়া যায়নি।';
  }
}

function mutate(fn: (draft: BookingStoreState) => void) {
  if (!state) return;
  const draft: BookingStoreState = JSON.parse(JSON.stringify(state));
  fn(draft);
  state = draft;
  persist();
  emit();
}

export type ActionResult = { ok: true; id?: string } | { ok: false; message: string };

function blockingRangesFor(s: BookingStoreState, listenerId: string, exceptId?: string): MinuteRange[] {
  return s.bookings
    .filter((b) => b.listenerId === listenerId && b.id !== exceptId && isBlockingStatus(b.status))
    .map(rangeOf);
}

/**
 * Auto-settles confirmed bookings whose clock has run out (mock lifecycle):
 * - no Listener check-in 5 minutes after start → Listener no-show (rule 13)
 * - checked in and the fixed end time passed → completed for the served time
 */
function autoSettle(s: BookingStoreState, nowMinute: number): boolean {
  let changed = false;
  for (const b of s.bookings) {
    if (b.status !== 'confirmed' && b.status !== 'waiting' && b.status !== 'running') continue;
    const r = rangeOf(b);
    const ledger = s.ledgers.find((l) => l.listenerId === b.listenerId);
    if (!ledger) continue;
    const noShow = b.listenerCheckInDelaySeconds === null && nowMinute >= r.start + LISTENER_CHECKIN_GRACE_MINUTES;
    const ended = nowMinute >= r.end;
    if (!noShow && !ended) continue;
    const delay = noShow ? null : b.listenerCheckInDelaySeconds;
    const connected = delay === null ? 0 : Math.max(0, b.durationMinutes * 60 - delay);
    const result = settleBooking({
      durationMinutes: b.durationMinutes,
      rate: b.lockedRate,
      listenerCheckInDelaySeconds: delay,
      guestArrived: true,
      connectedSeconds: connected,
      endReason: 'time_up',
      listenerBalance: ledger.mockBalance,
    });
    if (result.noShowParty === 'listener') {
      ledger.mockBalance -= result.penaltyDeducted;
      ledger.dueAmount = Math.round((ledger.dueAmount + result.dueAmount) * 100) / 100;
    } else {
      const rec = recoverDueFromEarning(result.listenerEarning, ledger.dueAmount);
      ledger.dueAmount = rec.remainingDue;
      ledger.recoveredAmount += rec.recovered;
      ledger.mockBalance += rec.netEarning;
    }
    b.status = result.status;
    b.settlement = result;
    b.guestArrived = true;
    b.connectedSeconds = result.paidSeconds;
    b.endReason = 'time_up';
    b.audit.push(
      auditEntry(
        nowMinute,
        'system',
        noShow ? 'Listener নো-শো চিহ্নিত' : 'সেটেলমেন্ট (মক)',
        noShow
          ? `৫ মিনিটে চেক-ইন হয়নি · জরিমানা ৳${result.penaltyAmount}`
          : `প্রদত্ত ${formatDurationSeconds(result.paidSeconds)}`,
      ),
    );
    changed = true;
  }
  return changed;
}

export const bookingActions = {
  reset(): void {
    state = buildMockState();
    loadError = null;
    persist();
    emit();
  },

  tick(nowMinute: number = toEpochMinute(Date.now())): void {
    if (!state) return;
    const draft: BookingStoreState = JSON.parse(JSON.stringify(state));
    if (autoSettle(draft, nowMinute)) {
      state = draft;
      persist();
      emit();
    }
  },

  setFeatureEnabled(enabled: boolean): void {
    mutate((s) => {
      s.featureEnabled = enabled;
    });
  },

  /** Changes the mock Admin rate. Confirmed bookings keep their locked rate (rule 17). */
  setRateCard(audioPerMinute: number, videoPerMinute: number): ActionResult {
    if (!(audioPerMinute > 0) || !(videoPerMinute > 0)) {
      return { ok: false, message: 'রেট শূন্যের বেশি হতে হবে।' };
    }
    mutate((s) => {
      s.rateCard = { ...s.rateCard, audioPerMinute, videoPerMinute, updatedAt: new Date().toISOString() };
    });
    return { ok: true };
  },

  createBooking(p: {
    guestId: string;
    slotId: string;
    startMinute: number;
    durationMinutes: number;
    mode: SessionMode;
    nowMinute?: number;
  }): ActionResult {
    if (!state) return { ok: false, message: 'ডেটা লোড হয়নি।' };
    const slot = state.slots.find((x) => x.id === p.slotId);
    if (!slot) return { ok: false, message: 'স্লট পাওয়া যায়নি।' };
    const nowMinute = p.nowMinute ?? toEpochMinute(Date.now());
    const request = { start: p.startMinute, end: p.startMinute + p.durationMinutes };
    const check = validateBookingRequest({
      featureEnabled: state.featureEnabled,
      slot: { ...rangeOf(slot), enabled: slot.enabled, modeOffer: slot.modeOffer },
      request,
      mode: p.mode,
      existingBookings: blockingRangesFor(state, slot.listenerId),
      nowMinute,
    });
    if (!check.ok) return { ok: false, message: BOOKING_ERROR_TEXT[check.code] };
    const id = mockId('bk');
    mutate((s) => {
      const at = new Date(nowMinute * 60_000).toISOString();
      const locked = lockRate(s.rateCard, p.mode, at);
      const fee = feePreview(locked, p.durationMinutes).guestFee;
      const booking: Booking = {
        id,
        slotId: slot.id,
        listenerId: slot.listenerId,
        guestId: p.guestId,
        startAt: fromEpochMinute(request.start),
        endAt: fromEpochMinute(request.end),
        durationMinutes: p.durationMinutes,
        mode: p.mode,
        status: 'confirmed',
        lockedRate: locked,
        guestFee: fee,
        createdAt: at,
        listenerCheckInDelaySeconds: null,
        guestArrived: null,
        connectedSeconds: null,
        endReason: null,
        settlement: null,
        audit: [
          auditEntry(nowMinute, 'guest', 'বুকিং অনুরোধ তৈরি', `${p.durationMinutes} মিনিট`),
          auditEntry(nowMinute, 'system', 'রেট লক করা হয়েছে', `৳${locked.guestPerMinute}/মিনিট`),
          auditEntry(nowMinute, 'system', 'বুকিং নিশ্চিত (মক পেমেন্ট হোল্ড)', `৳${fee}`),
        ],
      };
      s.bookings.push(booking);
    });
    return { ok: true, id };
  },

  cancelBooking(bookingId: string, guestId: string, nowMinute = toEpochMinute(Date.now())): ActionResult {
    const b = state?.bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'বুকিং পাওয়া যায়নি।' };
    if (!canGuestCancelBooking(b, guestId, nowMinute)) {
      return { ok: false, message: 'এই বুকিং আপনি বাতিল করতে পারবেন না।' };
    }
    mutate((s) => {
      const t = s.bookings.find((x) => x.id === bookingId)!;
      t.status = 'cancelled';
      t.audit.push(auditEntry(nowMinute, 'guest', 'বুকিং বাতিল', 'পেমেন্ট নিশ্চিত হওয়ার আগে'));
    });
    return { ok: true };
  },

  /**
   * BOOKING-DECISION-001: Admin cancels a not-yet-started booking after a
   * verified review (note required). Full Guest refund, no penalty.
   */
  adminCancelBooking(bookingId: string, reviewNote: string, nowMinute = toEpochMinute(Date.now())): ActionResult {
    const b = state?.bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'বুকিং পাওয়া যায়নি।' };
    const note = reviewNote.trim();
    if (note.length < 5) return { ok: false, message: 'যাচাই-পর্যালোচনার নোট (কমপক্ষে ৫ অক্ষর) লিখুন।' };
    if (b.settlement || !['pending', 'confirmed', 'waiting'].includes(b.status) || nowMinute >= rangeOf(b).start) {
      return { ok: false, message: 'এই বুকিং বাতিল করা যাবে না।' };
    }
    mutate((s) => {
      const t = s.bookings.find((x) => x.id === bookingId)!;
      t.status = 'cancelled';
      t.audit.push(auditEntry(nowMinute, 'admin', 'অ্যাডমিন বাতিল করেছেন', `পূর্ণ রিফান্ড ৳${t.guestFee} · নোট: ${note}`));
    });
    return { ok: true };
  },

  extendBooking(bookingId: string, nowMinute = toEpochMinute(Date.now())): ActionResult {
    if (!state) return { ok: false, message: 'ডেটা লোড হয়নি।' };
    const b = state.bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'বুকিং পাওয়া যায়নি।' };
    const ext = getExtensionState({
      booking: rangeOf(b),
      nowMinute,
      otherBookings: blockingRangesFor(state, b.listenerId, b.id),
      availability: state.slots.filter((x) => x.listenerId === b.listenerId && x.enabled).map(rangeOf),
    });
    if (!ext.visible || !ext.allowed) return { ok: false, message: 'এই মুহূর্তে সময় বাড়ানো সম্ভব নয়।' };
    mutate((s) => {
      const t = s.bookings.find((x) => x.id === bookingId)!;
      const r = rangeOf(t);
      t.endAt = fromEpochMinute(r.end + EXTENSION_MINUTES);
      t.durationMinutes += EXTENSION_MINUTES;
      t.guestFee = feePreview(t.lockedRate, t.durationMinutes).guestFee;
      t.audit.push(auditEntry(nowMinute, 'guest', 'সময় বাড়ানো হয়েছে', `+${EXTENSION_MINUTES} মিনিট (লক করা রেটে)`));
    });
    return { ok: true };
  },

  listenerCheckIn(bookingId: string, nowMinute = toEpochMinute(Date.now())): ActionResult {
    const b = state?.bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'বুকিং পাওয়া যায়নি।' };
    const r = rangeOf(b);
    if (nowMinute < r.start - 5) return { ok: false, message: 'শুরুর ৫ মিনিট আগে থেকে চেক-ইন করা যাবে।' };
    if (nowMinute >= r.start + LISTENER_CHECKIN_GRACE_MINUTES) {
      return { ok: false, message: 'চেক-ইনের সময় শেষ — বুকিংটি নো-শো হিসেবে গণ্য হবে।' };
    }
    mutate((s) => {
      const t = s.bookings.find((x) => x.id === bookingId)!;
      const delay = Math.max(0, nowMinute - r.start) * 60;
      t.listenerCheckInDelaySeconds = delay;
      t.audit.push(
        auditEntry(nowMinute, 'listener', 'Listener চেক-ইন', delay > 0 ? `${formatDurationSeconds(delay)} দেরি` : 'সময়মতো'),
      );
    });
    return { ok: true };
  },

  createSlots(
    listenerId: string,
    drafts: { startAt: string; endAt: string; modeOffer: SlotModeOffer }[],
    nowMinute = toEpochMinute(Date.now()),
  ): ActionResult {
    if (!state) return { ok: false, message: 'ডেটা লোড হয়নি।' };
    if (drafts.length === 0) return { ok: false, message: 'কমপক্ষে একটি স্লট যোগ করুন।' };
    const accepted: MinuteRange[] = state.slots.filter((x) => x.listenerId === listenerId).map(rangeOf);
    for (const d of drafts) {
      const candidate = rangeOf(d);
      const check = validateSlot({ candidate, otherSlots: accepted, nowMinute });
      if (!check.ok) return { ok: false, message: SLOT_ERROR_TEXT[check.code] };
      accepted.push(candidate);
    }
    mutate((s) => {
      for (const d of drafts) {
        const created: AvailabilitySlot = {
          id: mockId('slot'),
          listenerId,
          startAt: d.startAt,
          endAt: d.endAt,
          modeOffer: d.modeOffer,
          enabled: true,
          createdAt: new Date().toISOString(),
        };
        s.slots.push(created);
      }
    });
    return { ok: true };
  },

  updateSlot(
    slotId: string,
    patch: { startAt: string; endAt: string; modeOffer: SlotModeOffer },
    nowMinute = toEpochMinute(Date.now()),
  ): ActionResult {
    if (!state) return { ok: false, message: 'ডেটা লোড হয়নি।' };
    const slot = state.slots.find((x) => x.id === slotId);
    if (!slot) return { ok: false, message: 'স্লট পাওয়া যায়নি।' };
    const contained = state.bookings.filter((b) => b.slotId === slotId && isBlockingStatus(b.status));
    if (patch.modeOffer === 'audio' && contained.some((b) => b.mode === 'video')) {
      return { ok: false, message: 'এই স্লটে ভিডিও বুকিং আছে — শুধু অডিও করা যাবে না।' };
    }
    const check = validateSlot({
      candidate: rangeOf(patch),
      otherSlots: state.slots.filter((x) => x.listenerId === slot.listenerId && x.id !== slotId).map(rangeOf),
      nowMinute,
      containedBookings: contained.map(rangeOf),
    });
    if (!check.ok) return { ok: false, message: SLOT_ERROR_TEXT[check.code] };
    mutate((s) => {
      const t = s.slots.find((x) => x.id === slotId)!;
      t.startAt = patch.startAt;
      t.endAt = patch.endAt;
      t.modeOffer = patch.modeOffer;
    });
    return { ok: true };
  },

  /** Disabling hides the slot from Guests; existing confirmed bookings stay fixed. */
  setSlotEnabled(slotId: string, enabled: boolean): void {
    mutate((s) => {
      const t = s.slots.find((x) => x.id === slotId);
      if (t) t.enabled = enabled;
    });
  },
};

export type StoreStatus = 'loading' | 'ready' | 'error';

/** React hook: subscribes to the mock store and ticks the clock every second. */
export function useBookingStore(options: { simulateLatencyMs?: number; disabled?: boolean } = {}) {
  const { simulateLatencyMs = 450, disabled = false } = options;
  const [, force] = useState(0);
  const [status, setStatus] = useState<StoreStatus>('loading');
  const [now, setNow] = useState<number>(0);

  useEffect(() => {
    if (disabled) return;
    const listener = () => force((x) => x + 1);
    listeners.add(listener);
    const timer = window.setTimeout(() => {
      load();
      setNow(Date.now());
      if (loadError) {
        setStatus('error');
      } else {
        bookingActions.tick();
        setStatus('ready');
      }
    }, simulateLatencyMs);
    return () => {
      listeners.delete(listener);
      window.clearTimeout(timer);
    };
  }, [simulateLatencyMs, disabled]);

  useEffect(() => {
    if (disabled || status !== 'ready') return;
    let lastMinute = toEpochMinute(Date.now());
    const interval = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      const minute = toEpochMinute(t);
      if (minute !== lastMinute) {
        lastMinute = minute;
        bookingActions.tick(minute);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status, disabled]);

  const retry = useCallback(() => {
    bookingActions.reset();
    setStatus('ready');
    setNow(Date.now());
  }, []);

  return {
    status,
    error: loadError,
    state: status === 'ready' ? state : null,
    now,
    nowMinute: toEpochMinute(now),
    retry,
    actions: bookingActions,
  };
}
