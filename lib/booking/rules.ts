/**
 * Booking Slots v1 — locked business rules as pure functions.
 *
 * Everything in this file is side-effect free and has unit tests in
 * `lib/booking/__tests__/rules.test.ts`. Money is computed in paisa (integer)
 * and returned in taka to avoid floating-point drift.
 *
 * MOCK ONLY: nothing here is connected to the live wallet, the existing
 * `request_call` / `finish_call` RPCs or the regular instant-call rules.
 */

import type {
  Booking,
  BookingStatus,
  LockedRate,
  MinuteRange,
  RateCard,
  SessionEndReason,
  SessionMode,
  SettlementResult,
  SlotModeOffer,
} from './types';

// ---------------------------------------------------------------------------
// Locked constants
// ---------------------------------------------------------------------------

/** Rule 1: minimum booking length. */
export const MIN_BOOKING_MINUTES = 10;
/** Rule 2: system gap between consecutive bookings. */
export const BOOKING_GAP_MINUTES = 1;
/** Rule 10: extension block length. */
export const EXTENSION_MINUTES = 10;
/** Rule 10: how long before the end the extension prompt appears. */
export const EXTENSION_PROMPT_BEFORE_END_MINUTES = 2;
/** Rule 13: Listener check-in grace after the start time. */
export const LISTENER_CHECKIN_GRACE_MINUTES = 5;
/** Rule 13: Listener no-show penalty, percent of the booking fee. */
export const LISTENER_NO_SHOW_PENALTY_PERCENT = 10;
/** Duration choices offered in the selector (all ≥ minimum). */
export const DURATION_STEP_MINUTES = 10;
/** Waiting screen opens this many minutes before a booking starts. */
export const WAITING_ROOM_OPENS_MINUTES = 5;

const MS_PER_MINUTE = 60_000;

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

/** Whole minutes since the Unix epoch for an ISO timestamp or Date. */
export function toEpochMinute(value: string | Date | number): number {
  const ms = typeof value === 'number' ? value : new Date(value).getTime();
  return Math.floor(ms / MS_PER_MINUTE);
}

export function fromEpochMinute(minute: number): string {
  return new Date(minute * MS_PER_MINUTE).toISOString();
}

export function rangeOf(item: { startAt: string; endAt: string }): MinuteRange {
  return { start: toEpochMinute(item.startAt), end: toEpochMinute(item.endAt) };
}

export function rangeLength(range: MinuteRange): number {
  return range.end - range.start;
}

/** True when two half-open ranges share at least one minute. */
export function rangesOverlap(a: MinuteRange, b: MinuteRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Rule 2: two bookings conflict unless at least `BOOKING_GAP_MINUTES`
 * separate them. 8:00–8:10 and 8:11–8:21 are fine; 8:10–8:20 is not.
 */
export function violatesBookingGap(
  a: MinuteRange,
  b: MinuteRange,
  gap: number = BOOKING_GAP_MINUTES,
): boolean {
  return a.start < b.end + gap && b.start < a.end + gap;
}

/** Rule 1. */
export function isValidDuration(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= MIN_BOOKING_MINUTES;
}

// ---------------------------------------------------------------------------
// Validation results
// ---------------------------------------------------------------------------

export type SlotErrorCode =
  | 'invalid_range'
  | 'too_short'
  | 'in_past'
  | 'overlap'
  | 'excludes_booking';

export type BookingErrorCode =
  | 'feature_off'
  | 'slot_disabled'
  | 'too_short'
  | 'outside_slot'
  | 'in_past'
  | 'gap_conflict'
  | 'mode_unavailable';

export type ValidationResult<C extends string> = { ok: true } | { ok: false; code: C };

export const SLOT_ERROR_TEXT: Record<SlotErrorCode, string> = {
  invalid_range: 'শেষের সময় অবশ্যই শুরুর সময়ের পরে হতে হবে।',
  too_short: `প্রতিটি স্লট কমপক্ষে ${MIN_BOOKING_MINUTES} মিনিটের হতে হবে।`,
  in_past: 'অতীত সময়ে স্লট তৈরি করা যাবে না।',
  overlap: 'এই সময়ে আপনার আরেকটি স্লট আছে। স্লট একটির উপর আরেকটি পড়তে পারবে না।',
  excludes_booking: 'এই স্লটে নিশ্চিত বুকিং আছে — বুকিংয়ের সময় বাদ দিয়ে স্লট ছোট করা যাবে না।',
};

export const BOOKING_ERROR_TEXT: Record<BookingErrorCode, string> = {
  feature_off: 'আগাম বুকিং ফিচার এই মুহূর্তে বন্ধ আছে।',
  slot_disabled: 'এই স্লটটি Listener বন্ধ রেখেছেন।',
  too_short: `কমপক্ষে ${MIN_BOOKING_MINUTES} মিনিট বুক করতে হবে।`,
  outside_slot: 'নির্বাচিত সময় Listener-এর ফাঁকা সময়ের বাইরে।',
  in_past: 'শুরুর সময় পেরিয়ে গেছে। পরের কোনো সময় বেছে নিন।',
  gap_conflict: `এই সময়ে আরেকটি বুকিং আছে (বুকিংয়ের মাঝে ${BOOKING_GAP_MINUTES} মিনিট বিরতি বাধ্যতামূলক)।`,
  mode_unavailable: 'এই স্লটে ভিডিও সেশন পাওয়া যায় না — শুধু অডিও।',
};

/**
 * Validates a Listener availability slot against the Listener's other slots.
 * Slots of the same Listener may touch (8:00–9:00 and 9:00–10:00) but never overlap.
 */
export function validateSlot(params: {
  candidate: MinuteRange;
  otherSlots: MinuteRange[];
  nowMinute: number;
  /** Bookings that already live inside this slot (when editing). */
  containedBookings?: MinuteRange[];
}): ValidationResult<SlotErrorCode> {
  const { candidate, otherSlots, nowMinute, containedBookings = [] } = params;
  if (!(candidate.end > candidate.start)) return { ok: false, code: 'invalid_range' };
  if (rangeLength(candidate) < MIN_BOOKING_MINUTES) return { ok: false, code: 'too_short' };
  if (candidate.end <= nowMinute) return { ok: false, code: 'in_past' };
  if (containedBookings.length === 0 && candidate.start < nowMinute) {
    return { ok: false, code: 'in_past' };
  }
  if (otherSlots.some((s) => rangesOverlap(candidate, s))) return { ok: false, code: 'overlap' };
  if (containedBookings.some((b) => b.start < candidate.start || b.end > candidate.end)) {
    return { ok: false, code: 'excludes_booking' };
  }
  return { ok: true };
}

/** Bookings that still occupy the Listener's time. */
export function isBlockingStatus(status: BookingStatus): boolean {
  return status === 'pending' || status === 'confirmed' || status === 'waiting' || status === 'running';
}

export function modeAllowed(offer: SlotModeOffer, mode: SessionMode): boolean {
  return mode === 'audio' || offer === 'audio_video';
}

/** Validates a Guest booking request against the slot and existing bookings. */
export function validateBookingRequest(params: {
  featureEnabled: boolean;
  slot: MinuteRange & { enabled: boolean; modeOffer: SlotModeOffer };
  request: MinuteRange;
  mode: SessionMode;
  /** Every blocking booking of the same Listener (any slot). */
  existingBookings: MinuteRange[];
  nowMinute: number;
}): ValidationResult<BookingErrorCode> {
  const { featureEnabled, slot, request, mode, existingBookings, nowMinute } = params;
  if (!featureEnabled) return { ok: false, code: 'feature_off' };
  if (!slot.enabled) return { ok: false, code: 'slot_disabled' };
  if (!isValidDuration(rangeLength(request))) return { ok: false, code: 'too_short' };
  if (request.start < slot.start || request.end > slot.end) return { ok: false, code: 'outside_slot' };
  if (request.start <= nowMinute) return { ok: false, code: 'in_past' };
  if (!modeAllowed(slot.modeOffer, mode)) return { ok: false, code: 'mode_unavailable' };
  if (existingBookings.some((b) => violatesBookingGap(request, b))) {
    return { ok: false, code: 'gap_conflict' };
  }
  return { ok: true };
}

/**
 * Candidate start minutes for a given duration inside a slot. Includes the slot
 * start, every "previous booking end + gap" point and a 5-minute grid, keeping
 * only starts that pass every rule.
 */
export function findAvailableStarts(params: {
  slot: MinuteRange;
  durationMinutes: number;
  existingBookings: MinuteRange[];
  nowMinute: number;
  gridMinutes?: number;
}): number[] {
  const { slot, durationMinutes, existingBookings, nowMinute, gridMinutes = 5 } = params;
  if (!isValidDuration(durationMinutes)) return [];
  const candidates = new Set<number>([slot.start]);
  for (let m = slot.start; m < slot.end; m += gridMinutes) candidates.add(m);
  for (const b of existingBookings) candidates.add(b.end + BOOKING_GAP_MINUTES);
  return Array.from(candidates)
    .filter((start) => {
      const req = { start, end: start + durationMinutes };
      return (
        start > nowMinute &&
        req.start >= slot.start &&
        req.end <= slot.end &&
        !existingBookings.some((b) => violatesBookingGap(req, b))
      );
    })
    .sort((a, b) => a - b);
}

/** Longest bookable duration (multiple of the step) anywhere in the slot. */
export function maxBookableDuration(params: {
  slot: MinuteRange;
  existingBookings: MinuteRange[];
  nowMinute: number;
}): number {
  let best = 0;
  for (let d = MIN_BOOKING_MINUTES; d <= rangeLength(params.slot); d += DURATION_STEP_MINUTES) {
    if (findAvailableStarts({ ...params, durationMinutes: d }).length > 0) best = d;
  }
  return best;
}

/** Free minutes left in a slot after blocking bookings and their gaps. */
export function freeMinutesInSlot(slot: MinuteRange, bookings: MinuteRange[]): number {
  let used = 0;
  for (const b of bookings) {
    const start = Math.max(slot.start, b.start);
    const end = Math.min(slot.end, b.end + BOOKING_GAP_MINUTES);
    if (end > start) used += end - start;
  }
  return Math.max(0, rangeLength(slot) - used);
}

// ---------------------------------------------------------------------------
// Extension (rule 10)
// ---------------------------------------------------------------------------

export type ExtensionState =
  | { visible: false }
  | { visible: true; allowed: true }
  | { visible: true; allowed: false; reason: 'next_booked' | 'outside_availability' };

/**
 * Two minutes before the end, offer a 10-minute extension only if the next
 * 10 minutes (plus the mandatory gap before any later booking) are completely
 * free and still inside the Listener's availability.
 */
export function getExtensionState(params: {
  booking: MinuteRange;
  nowMinute: number;
  /** Other blocking bookings of the same Listener. */
  otherBookings: MinuteRange[];
  /** Enabled availability slots of the same Listener. */
  availability: MinuteRange[];
}): ExtensionState {
  const { booking, nowMinute, otherBookings, availability } = params;
  const promptFrom = booking.end - EXTENSION_PROMPT_BEFORE_END_MINUTES;
  if (nowMinute < promptFrom || nowMinute >= booking.end) return { visible: false };
  const extension = { start: booking.end, end: booking.end + EXTENSION_MINUTES };
  const clash = otherBookings.some(
    (b) => b.start >= booking.end && violatesBookingGap(extension, b),
  );
  if (clash) return { visible: true, allowed: false, reason: 'next_booked' };
  const inside = availability.some((s) => s.start <= extension.start && s.end >= extension.end);
  if (!inside) return { visible: true, allowed: false, reason: 'outside_availability' };
  return { visible: true, allowed: true };
}

// ---------------------------------------------------------------------------
// Money (rules 6–9, 13–17)
// ---------------------------------------------------------------------------

const toPaisa = (taka: number) => Math.round(taka * 100);
const toTaka = (paisa: number) => paisa / 100;

/** Rule 16/17: freeze the current regular Admin rate on the booking. */
export function lockRate(card: RateCard, mode: SessionMode, at: string): LockedRate {
  const guestPerMinute = mode === 'video' ? card.videoPerMinute : card.audioPerMinute;
  const listenerPerMinute = toTaka(Math.round((toPaisa(guestPerMinute) * card.listenerSharePercent) / 100));
  return { mode, guestPerMinute, listenerPerMinute, lockedAt: at };
}

export interface FeePreview {
  durationMinutes: number;
  guestPerMinute: number;
  listenerPerMinute: number;
  guestFee: number;
  listenerIncome: number;
  platformShare: number;
}

export function feePreview(rate: Pick<LockedRate, 'guestPerMinute' | 'listenerPerMinute'>, durationMinutes: number): FeePreview {
  const guestFee = toPaisa(rate.guestPerMinute) * durationMinutes;
  const listenerIncome = toPaisa(rate.listenerPerMinute) * durationMinutes;
  return {
    durationMinutes,
    guestPerMinute: rate.guestPerMinute,
    listenerPerMinute: rate.listenerPerMinute,
    guestFee: toTaka(guestFee),
    listenerIncome: toTaka(listenerIncome),
    platformShare: toTaka(guestFee - listenerIncome),
  };
}

export interface SettlementInput {
  durationMinutes: number;
  rate: Pick<LockedRate, 'guestPerMinute' | 'listenerPerMinute'>;
  /** Seconds after the fixed start the Listener checked in; null = never. */
  listenerCheckInDelaySeconds: number | null;
  /** False when the Guest never joined although the Listener was ready. */
  guestArrived: boolean;
  /** Actual connected service seconds (connection setup time excluded). */
  connectedSeconds: number;
  /** Seconds the Guest joined after the Listener was ready (0/undefined = on time). */
  guestJoinDelaySeconds?: number;
  endReason: SessionEndReason;
  /** Listener's mock balance available for a no-show penalty. */
  listenerBalance: number;
}

/**
 * Money in integer paisa (BOOKING-DECISION-009: taka/paisa only).
 * Listener earning = Listener minute rate × connected seconds / 60, final
 * fractional paisa rounded half-up.
 */
const halfUpDiv = (numerator: number, denominator: number) =>
  Math.floor((numerator * 2 + denominator) / (denominator * 2));

/**
 * Settles one booking according to the locked rules and approved decisions.
 * The end time is fixed: connected time never exceeds the booked window minus
 * the late-join delay.
 *
 * BOOKING-DECISION-009: the Guest is billed ceil(connected seconds / 60) ×
 * Guest minute rate; the reserved remainder is refunded. Waiting time, buffer,
 * late unused time and disconnected time are not paid to the Listener.
 * BOOKING-DECISION-010: Guest late join, no-show or early leave → full booked
 * fee, no refund. Listener/system/verified technical problems → billed by
 * actual connected time. BOOKING-DECISION-012 (WAITING_FOR_OWNER) interim: if
 * the Listener was also late, the Listener's late minutes stay refunded.
 */
export function settleBooking(input: SettlementInput): SettlementResult {
  const duration = input.durationMinutes;
  const durationSeconds = duration * 60;
  const guestPaisa = toPaisa(input.rate.guestPerMinute);
  const listenerPaisa = toPaisa(input.rate.listenerPerMinute);
  const fee = guestPaisa * duration;

  const base: SettlementResult = {
    status: 'completed',
    noShowParty: null,
    guestFee: toTaka(fee),
    refundAmount: 0,
    listenerEarning: 0,
    platformRevenue: 0,
    penaltyAmount: 0,
    penaltyDeducted: 0,
    dueAmount: 0,
    paidSeconds: 0,
    refundedSeconds: 0,
  };

  // Rule 13: Listener did not check in within the 5-minute grace window.
  const delay = input.listenerCheckInDelaySeconds;
  if (delay === null || delay > LISTENER_CHECKIN_GRACE_MINUTES * 60) {
    // BOOKING-DECISION-008: 10% penalty rounded half-up.
    const penalty = Math.floor((fee * LISTENER_NO_SHOW_PENALTY_PERCENT + 50) / 100);
    const balance = Math.max(0, toPaisa(input.listenerBalance));
    const deducted = Math.min(balance, penalty);
    return {
      ...base,
      status: 'no_show',
      noShowParty: 'listener',
      refundAmount: toTaka(fee),
      refundedSeconds: durationSeconds,
      penaltyAmount: toTaka(penalty),
      penaltyDeducted: toTaka(deducted),
      dueAmount: toTaka(penalty - deducted),
      // The penalty goes to the platform; the booking fee itself is refunded.
      platformRevenue: toTaka(penalty),
    };
  }

  // BOOKING-DECISION-003: Guest absent while Listener ready → no refund, no pay, no penalty.
  if (!input.guestArrived) {
    return { ...base, status: 'no_show', noShowParty: 'guest', platformRevenue: toTaka(fee) };
  }

  const lateSeconds = Math.max(0, Math.min(durationSeconds, Math.floor(delay)));
  const serviceable = durationSeconds - lateSeconds;
  const connected = Math.max(0, Math.min(serviceable, Math.floor(input.connectedSeconds)));

  // Rules 8–9 / BOOKING-DECISION-010: Guest-caused loss → full booked fee
  // (only the Listener's own late time stays refundable, decision 012 interim).
  const guestCaused = input.endReason === 'guest_left_early' || (input.guestJoinDelaySeconds ?? 0) > 0;
  const billedMinutes = Math.min(duration, Math.ceil((guestCaused ? serviceable : connected) / 60));
  const charge = billedMinutes * guestPaisa;
  const refund = fee - charge;
  const refundedSeconds = durationSeconds - billedMinutes * 60;
  // BOOKING-DECISION-005/009: Listener paid per actual connected second.
  const earning = Math.min(charge, halfUpDiv(listenerPaisa * connected, 60));
  const status: BookingStatus =
    input.endReason === 'technical_failure_verified' && refund > 0 ? 'refunded' : 'completed';

  return {
    ...base,
    status,
    refundAmount: toTaka(refund),
    refundedSeconds,
    listenerEarning: toTaka(earning),
    paidSeconds: connected,
    platformRevenue: toTaka(charge - earning),
  };
}

/**
 * Rule 13 + BOOKING-DECISION-002: any future Listener earning (booking or
 * regular instant call) recovers outstanding due first.
 */
export function recoverDueFromEarning(earning: number, due: number): {
  recovered: number;
  netEarning: number;
  remainingDue: number;
} {
  const e = toPaisa(Math.max(0, earning));
  const d = toPaisa(Math.max(0, due));
  const recovered = Math.min(e, d);
  return { recovered: toTaka(recovered), netEarning: toTaka(e - recovered), remainingDue: toTaka(d - recovered) };
}

// ---------------------------------------------------------------------------
// Lifecycle helpers
// ---------------------------------------------------------------------------

const TERMINAL: BookingStatus[] = ['completed', 'cancelled', 'refunded', 'no_show'];

export function isTerminalStatus(status: BookingStatus): boolean {
  return TERMINAL.includes(status);
}

/**
 * Display status derived from the clock for a confirmed booking:
 * confirmed → waiting (5 min before) → running → completed (awaiting settlement).
 */
export function deriveLiveStatus(
  booking: Pick<Booking, 'status' | 'startAt' | 'endAt'>,
  nowMinute: number,
): BookingStatus {
  if (isTerminalStatus(booking.status) || booking.status === 'pending') return booking.status;
  const { start, end } = rangeOf(booking);
  if (nowMinute >= end) return 'completed';
  if (nowMinute >= start) return 'running';
  if (nowMinute >= start - WAITING_ROOM_OPENS_MINUTES) return 'waiting';
  return 'confirmed';
}

/** Rule 11: a Guest may only act on their own, not-yet-started booking. */
export function canGuestModifyBooking(
  booking: Pick<Booking, 'guestId' | 'status' | 'startAt'>,
  guestId: string,
  nowMinute: number,
): boolean {
  if (booking.guestId !== guestId) return false;
  if (!(booking.status === 'pending' || booking.status === 'confirmed')) return false;
  return nowMinute < toEpochMinute(booking.startAt);
}

/**
 * Rule 12: after a session ends, the Listener's waiting screen for the next
 * booking opens once the 1-minute gap has passed.
 */
export function nextWaitingScreenAt(endedAt: MinuteRange): number {
  return endedAt.end + BOOKING_GAP_MINUTES;
}

/** Rule 13: Listener becomes no-show once this minute passes without check-in. */
export function listenerNoShowDeadline(booking: MinuteRange): number {
  return booking.start + LISTENER_CHECKIN_GRACE_MINUTES;
}

export function durationOptions(maxMinutes: number): number[] {
  const out: number[] = [];
  for (let d = MIN_BOOKING_MINUTES; d <= maxMinutes; d += DURATION_STEP_MINUTES) out.push(d);
  return out;
}

/**
 * Cancellation in v1 is limited to the Guest's own *pending* booking (no
 * payment captured yet). Cancelling a confirmed booking needs a backend policy.
 */
export function canGuestCancelBooking(
  booking: Pick<Booking, 'guestId' | 'status' | 'startAt'>,
  guestId: string,
  nowMinute: number,
): boolean {
  return canGuestModifyBooking(booking, guestId, nowMinute) && booking.status === 'pending';
}
