import { describe, expect, it } from 'vitest';
import {
  BOOKING_GAP_MINUTES,
  canGuestCancelBooking,
  canGuestModifyBooking,
  deriveLiveStatus,
  durationOptions,
  feePreview,
  findAvailableStarts,
  freeMinutesInSlot,
  getExtensionState,
  isValidDuration,
  lockRate,
  maxBookableDuration,
  MIN_BOOKING_MINUTES,
  nextWaitingScreenAt,
  rangesOverlap,
  recoverDueFromEarning,
  settleBooking,
  validateBookingRequest,
  validateSlot,
  violatesBookingGap,
  fromEpochMinute,
  listenerNoShowDeadline,
} from '../rules';
import { buildMockState } from '../mock-data';
import type { RateCard } from '../types';

// Minutes-of-day are used as the minute scale: 8:00 = 480.
const at = (h: number, m = 0) => h * 60 + m;
const RATE = { guestPerMinute: 5, listenerPerMinute: 2.5 };
const CARD: RateCard = { audioPerMinute: 5, videoPerMinute: 8, listenerSharePercent: 50, updatedAt: '' };

describe('slot overlap', () => {
  it('detects overlapping ranges', () => {
    expect(rangesOverlap({ start: at(8), end: at(9) }, { start: at(8, 30), end: at(9, 30) })).toBe(true);
    expect(rangesOverlap({ start: at(8), end: at(9) }, { start: at(8, 10), end: at(8, 20) })).toBe(true);
  });

  it('treats touching ranges as non-overlapping', () => {
    expect(rangesOverlap({ start: at(8), end: at(9) }, { start: at(9), end: at(10) })).toBe(false);
  });

  it('rejects an availability slot that overlaps another slot', () => {
    const r = validateSlot({
      candidate: { start: at(8, 30), end: at(9, 30) },
      otherSlots: [{ start: at(8), end: at(9) }],
      nowMinute: at(7),
    });
    expect(r).toEqual({ ok: false, code: 'overlap' });
  });

  it('accepts adjacent slots and multiple non-overlapping slots', () => {
    const r = validateSlot({
      candidate: { start: at(9), end: at(10) },
      otherSlots: [{ start: at(8), end: at(9) }, { start: at(11), end: at(12) }],
      nowMinute: at(7),
    });
    expect(r).toEqual({ ok: true });
  });

  it('rejects slots shorter than 10 minutes, inverted or in the past', () => {
    expect(validateSlot({ candidate: { start: at(8), end: at(8, 9) }, otherSlots: [], nowMinute: at(7) }))
      .toEqual({ ok: false, code: 'too_short' });
    expect(validateSlot({ candidate: { start: at(9), end: at(8) }, otherSlots: [], nowMinute: at(7) }))
      .toEqual({ ok: false, code: 'invalid_range' });
    expect(validateSlot({ candidate: { start: at(6), end: at(6, 30) }, otherSlots: [], nowMinute: at(7) }))
      .toEqual({ ok: false, code: 'in_past' });
  });

  it('does not allow editing a slot to exclude a confirmed booking', () => {
    const r = validateSlot({
      candidate: { start: at(8, 15), end: at(9) },
      otherSlots: [],
      nowMinute: at(7),
      containedBookings: [{ start: at(8), end: at(8, 10) }],
    });
    expect(r).toEqual({ ok: false, code: 'excludes_booking' });
  });
});

describe('1-minute buffer', () => {
  const x = { start: at(8), end: at(8, 10) };

  it('allows Guest Y at 8:11 after Guest X 8:00–8:10', () => {
    expect(violatesBookingGap(x, { start: at(8, 11), end: at(8, 21) })).toBe(false);
  });

  it('rejects a booking that starts exactly at the previous end (no gap)', () => {
    expect(violatesBookingGap(x, { start: at(8, 10), end: at(8, 20) })).toBe(true);
  });

  it('enforces the gap before a later booking too', () => {
    expect(violatesBookingGap({ start: at(7, 50), end: at(8) }, x)).toBe(true);
    expect(violatesBookingGap({ start: at(7, 49), end: at(7, 59) }, x)).toBe(false);
  });

  it('offers the 8:11 start in the available start list', () => {
    const starts = findAvailableStarts({
      slot: { start: at(8), end: at(9) },
      durationMinutes: 10,
      existingBookings: [x],
      nowMinute: at(7),
    });
    expect(starts).toContain(at(8, 11));
    expect(starts).not.toContain(at(8, 10));
    expect(starts).not.toContain(at(8, 5));
    expect(starts[0]).toBe(at(8, 11));
  });

  it('validateBookingRequest reports gap conflicts', () => {
    const base = {
      featureEnabled: true,
      slot: { start: at(8), end: at(9), enabled: true, modeOffer: 'audio_video' as const },
      mode: 'audio' as const,
      existingBookings: [x],
      nowMinute: at(7),
    };
    expect(validateBookingRequest({ ...base, request: { start: at(8, 10), end: at(8, 20) } }))
      .toEqual({ ok: false, code: 'gap_conflict' });
    expect(validateBookingRequest({ ...base, request: { start: at(8, 11), end: at(8, 21) } }))
      .toEqual({ ok: true });
  });

  it('counts the gap as used time in free minutes', () => {
    expect(freeMinutesInSlot({ start: at(8), end: at(9) }, [x])).toBe(60 - 10 - BOOKING_GAP_MINUTES);
  });

  it('opens the Listener next waiting screen after the gap', () => {
    expect(nextWaitingScreenAt(x)).toBe(at(8, 11));
  });
});

describe('minimum duration', () => {
  it('requires at least 10 whole minutes', () => {
    expect(MIN_BOOKING_MINUTES).toBe(10);
    expect(isValidDuration(9)).toBe(false);
    expect(isValidDuration(10)).toBe(true);
    expect(isValidDuration(10.5)).toBe(false);
    expect(isValidDuration(0)).toBe(false);
  });

  it('rejects a 5-minute booking request', () => {
    const r = validateBookingRequest({
      featureEnabled: true,
      slot: { start: at(8), end: at(9), enabled: true, modeOffer: 'audio' },
      request: { start: at(8), end: at(8, 5) },
      mode: 'audio',
      existingBookings: [],
      nowMinute: at(7),
    });
    expect(r).toEqual({ ok: false, code: 'too_short' });
  });

  it('never offers starts for durations below the minimum', () => {
    expect(findAvailableStarts({
      slot: { start: at(8), end: at(9) }, durationMinutes: 5, existingBookings: [], nowMinute: at(7),
    })).toEqual([]);
    expect(durationOptions(35)).toEqual([10, 20, 30]);
    expect(durationOptions(9)).toEqual([]);
  });

  it('computes the longest bookable duration around existing bookings', () => {
    expect(maxBookableDuration({
      slot: { start: at(8), end: at(9) },
      existingBookings: [{ start: at(8, 20), end: at(8, 30) }],
      nowMinute: at(7),
    })).toBe(20); // 8:31–8:59 holds 20 (28 free minutes)
  });

  it('rejects other request problems', () => {
    const base = {
      featureEnabled: true,
      slot: { start: at(8), end: at(9), enabled: true, modeOffer: 'audio' as const },
      request: { start: at(8), end: at(8, 10) },
      mode: 'audio' as const,
      existingBookings: [],
      nowMinute: at(7),
    };
    expect(validateBookingRequest({ ...base, featureEnabled: false })).toEqual({ ok: false, code: 'feature_off' });
    expect(validateBookingRequest({ ...base, slot: { ...base.slot, enabled: false } }))
      .toEqual({ ok: false, code: 'slot_disabled' });
    expect(validateBookingRequest({ ...base, mode: 'video' })).toEqual({ ok: false, code: 'mode_unavailable' });
    expect(validateBookingRequest({ ...base, request: { start: at(8, 55), end: at(9, 5) } }))
      .toEqual({ ok: false, code: 'outside_slot' });
    expect(validateBookingRequest({ ...base, nowMinute: at(8) })).toEqual({ ok: false, code: 'in_past' });
  });
});

describe('extension availability', () => {
  const booking = { start: at(8), end: at(8, 10) };
  const availability = [{ start: at(7), end: at(10) }];

  it('is hidden until 2 minutes before the end', () => {
    expect(getExtensionState({ booking, nowMinute: at(8, 7), otherBookings: [], availability }))
      .toEqual({ visible: false });
    expect(getExtensionState({ booking, nowMinute: at(8, 10), otherBookings: [], availability }))
      .toEqual({ visible: false });
  });

  it('is allowed when the next 10 minutes are completely free', () => {
    expect(getExtensionState({ booking, nowMinute: at(8, 8), otherBookings: [], availability }))
      .toEqual({ visible: true, allowed: true });
    // A booking at 8:21 leaves 8:10–8:20 + 1-minute gap free.
    expect(getExtensionState({
      booking, nowMinute: at(8, 9), otherBookings: [{ start: at(8, 21), end: at(8, 31) }], availability,
    })).toEqual({ visible: true, allowed: true });
  });

  it('is disabled when the next booking starts within the extension window', () => {
    expect(getExtensionState({
      booking, nowMinute: at(8, 8), otherBookings: [{ start: at(8, 11), end: at(8, 21) }], availability,
    })).toEqual({ visible: true, allowed: false, reason: 'next_booked' });
    expect(getExtensionState({
      booking, nowMinute: at(8, 8), otherBookings: [{ start: at(8, 20), end: at(8, 30) }], availability,
    })).toEqual({ visible: true, allowed: false, reason: 'next_booked' });
  });

  it('ignores bookings that ended earlier', () => {
    expect(getExtensionState({
      booking, nowMinute: at(8, 8), otherBookings: [{ start: at(7, 40), end: at(7, 50) }], availability,
    })).toEqual({ visible: true, allowed: true });
  });

  it('is disabled when the Listener is not available afterwards', () => {
    expect(getExtensionState({
      booking, nowMinute: at(8, 8), otherBookings: [], availability: [{ start: at(8), end: at(8, 15) }],
    })).toEqual({ visible: true, allowed: false, reason: 'outside_availability' });
  });
});

describe('fee preview and rate lock', () => {
  it('10-minute booking at ৳5/min: Guest pays ৳50, Listener earns ৳25', () => {
    expect(feePreview(RATE, 10)).toEqual({
      durationMinutes: 10, guestPerMinute: 5, listenerPerMinute: 2.5,
      guestFee: 50, listenerIncome: 25, platformShare: 25,
    });
  });

  it('uses the regular Admin audio/video rate and the listener share', () => {
    expect(lockRate(CARD, 'audio', 't')).toEqual({ mode: 'audio', guestPerMinute: 5, listenerPerMinute: 2.5, lockedAt: 't' });
    expect(lockRate(CARD, 'video', 't').guestPerMinute).toBe(8);
    expect(lockRate(CARD, 'video', 't').listenerPerMinute).toBe(4);
  });

  it('keeps the confirmed rate locked when the Admin changes the rate later', () => {
    const locked = lockRate(CARD, 'audio', 't');
    const changed: RateCard = { ...CARD, audioPerMinute: 7 };
    expect(lockRate(changed, 'audio', 't2').guestPerMinute).toBe(7);
    expect(feePreview(locked, 20).guestFee).toBe(100);
  });

  it('avoids floating point drift', () => {
    expect(feePreview({ guestPerMinute: 3.3, listenerPerMinute: 1.65 }, 30).guestFee).toBe(99);
  });
});

describe('settlement (mock)', () => {
  const base = {
    durationMinutes: 10, rate: RATE, listenerCheckInDelaySeconds: 0, guestArrived: true,
    connectedSeconds: 600, endReason: 'time_up' as const, listenerBalance: 100,
  };

  it('full connection: Listener receives ৳25', () => {
    const r = settleBooking(base);
    expect(r).toMatchObject({ status: 'completed', guestFee: 50, refundAmount: 0, listenerEarning: 25, platformRevenue: 25 });
  });

  it('Listener 2 minutes late: Guest refund ৳10, Listener paid 8 minutes', () => {
    const r = settleBooking({ ...base, listenerCheckInDelaySeconds: 120, connectedSeconds: 600 });
    expect(r).toMatchObject({ refundAmount: 10, listenerEarning: 20, paidSeconds: 480, refundedSeconds: 120, platformRevenue: 20 });
  });

  it('decision 009: Guest billed by started minute of connected time', () => {
    // 90 s late → 510 s connected → ceil(8.5) = 9 minutes billed (৳45), refund ৳5.
    // Listener: 510 s × ৳2.50/min = ৳21.25.
    const r = settleBooking({ ...base, listenerCheckInDelaySeconds: 90, connectedSeconds: 600 });
    expect(r).toMatchObject({ refundAmount: 5, listenerEarning: 21.25, paidSeconds: 510, refundedSeconds: 60, platformRevenue: 23.75 });
  });

  it('decision 009: Listener paid per second, final paisa half-up, totals balance', () => {
    // 1 s late → 599 s → 10 minutes billed; 599 × 250 / 60 = 2495.83 → 2496 paisa.
    const r = settleBooking({ ...base, listenerCheckInDelaySeconds: 1, connectedSeconds: 600 });
    expect(r).toMatchObject({ refundAmount: 0, listenerEarning: 24.96, paidSeconds: 599 });
    expect(Math.round((r.refundAmount + r.listenerEarning + r.platformRevenue) * 100)).toBe(5000);
    // 3 s × 250 / 60 = 12.5 paisa → 13 paisa (half-up); Guest billed 1 started minute.
    const t = settleBooking({ ...base, connectedSeconds: 3, endReason: 'technical_failure_verified' });
    expect(t).toMatchObject({ listenerEarning: 0.13, refundAmount: 45, platformRevenue: 4.87 });
  });

  it('connection setup time does not extend the session and is not billed or paid (decision 009)', () => {
    const r = settleBooking({ ...base, connectedSeconds: 540 });
    expect(r).toMatchObject({ refundAmount: 5, listenerEarning: 22.5, paidSeconds: 540, platformRevenue: 22.5 });
  });

  it('Guest ends a 10-minute session after 4 minutes: no refund, Listener paid 4 minutes', () => {
    const r = settleBooking({ ...base, connectedSeconds: 240, endReason: 'guest_left_early' });
    expect(r).toMatchObject({ refundAmount: 0, listenerEarning: 10, platformRevenue: 40, status: 'completed' });
  });

  it('Listener no-show: full refund and 10% penalty with partial due', () => {
    const r = settleBooking({ ...base, listenerCheckInDelaySeconds: null, connectedSeconds: 0, listenerBalance: 3 });
    expect(r).toMatchObject({
      status: 'no_show', noShowParty: 'listener', refundAmount: 50, listenerEarning: 0,
      penaltyAmount: 5, penaltyDeducted: 3, dueAmount: 2, platformRevenue: 5,
    });
    expect(listenerNoShowDeadline({ start: at(8), end: at(8, 10) })).toBe(at(8, 5));
  });

  it('check-in after 5 minutes counts as Listener no-show', () => {
    expect(settleBooking({ ...base, listenerCheckInDelaySeconds: 301 }).noShowParty).toBe('listener');
    expect(settleBooking({ ...base, listenerCheckInDelaySeconds: 300 }).noShowParty).toBeNull();
  });

  it('Guest absent while Listener ready: no Listener penalty', () => {
    const r = settleBooking({ ...base, guestArrived: false, connectedSeconds: 0 });
    // BOOKING-DECISION-003: no Guest refund, no Listener payment.
    expect(r).toMatchObject({ status: 'no_show', noShowParty: 'guest', penaltyAmount: 0, dueAmount: 0, refundAmount: 0, listenerEarning: 0, platformRevenue: 50 });
    // Even if the Listener checked in late, a Guest no-show is not refunded.
    expect(settleBooking({ ...base, listenerCheckInDelaySeconds: 120, guestArrived: false }).refundAmount).toBe(0);
  });

  it('verified technical failure refunds only unused time', () => {
    const r = settleBooking({ ...base, durationMinutes: 20, connectedSeconds: 720, endReason: 'technical_failure_verified' });
    expect(r).toMatchObject({ status: 'refunded', refundAmount: 40, listenerEarning: 30, platformRevenue: 30 });
  });

  it('decision 010: Guest late join → full booked fee, Listener paid connected seconds', () => {
    const r = settleBooking({ ...base, connectedSeconds: 330, guestJoinDelaySeconds: 200 });
    expect(r).toMatchObject({ refundAmount: 0, listenerEarning: 13.75, platformRevenue: 36.25 });
    // Without a Guest delay the same connected time is billed by started minute (decision 009).
    expect(settleBooking({ ...base, connectedSeconds: 330 }).refundAmount).toBe(20);
  });

  it('decision 012 interim: Listener late time stays refundable even when the Guest leaves early', () => {
    const r = settleBooking({ ...base, listenerCheckInDelaySeconds: 120, connectedSeconds: 200, endReason: 'guest_left_early' });
    expect(r).toMatchObject({ refundAmount: 10, listenerEarning: 8.33 });
  });

  it('decision 007: Listener ending early refunds unused time with no penalty', () => {
    const r = settleBooking({ ...base, connectedSeconds: 330, endReason: 'listener_left_early' });
    // 330 s → 6 started minutes billed (৳30), refund ৳20, Listener ৳13.75.
    expect(r).toMatchObject({ status: 'completed', refundAmount: 20, listenerEarning: 13.75, platformRevenue: 16.25, penaltyAmount: 0, dueAmount: 0 });
  });

  it('decision 008: no-show penalty rounds half-up to the paisa', () => {
    // 11 min × ৳5.05 = ৳55.55 → 10% = 555.5 paisa → 556 paisa.
    const r = settleBooking({
      ...base, durationMinutes: 11, rate: { ...RATE, guestPerMinute: 5.05 },
      listenerCheckInDelaySeconds: null, connectedSeconds: 0,
    });
    expect(r.penaltyAmount).toBe(5.56);
  });

  it('future earnings recover outstanding due', () => {
    expect(recoverDueFromEarning(10, 16)).toEqual({ recovered: 10, netEarning: 0, remainingDue: 6 });
    expect(recoverDueFromEarning(25, 4)).toEqual({ recovered: 4, netEarning: 21, remainingDue: 0 });
  });
});

describe('lifecycle and permissions', () => {
  const b = (start: number, status = 'confirmed' as const) => ({
    status, startAt: fromEpochMinute(start), endAt: fromEpochMinute(start + 10), guestId: 'g1',
  });

  it('derives waiting/running/completed from the fixed times', () => {
    expect(deriveLiveStatus(b(1000), 990)).toBe('confirmed');
    expect(deriveLiveStatus(b(1000), 996)).toBe('waiting');
    expect(deriveLiveStatus(b(1000), 1000)).toBe('running');
    expect(deriveLiveStatus(b(1000), 1010)).toBe('completed');
  });

  it('a Guest cannot modify another Guest booking', () => {
    expect(canGuestModifyBooking(b(1000), 'g2', 900)).toBe(false);
    expect(canGuestModifyBooking(b(1000), 'g1', 900)).toBe(true);
    expect(canGuestModifyBooking(b(1000), 'g1', 1000)).toBe(false);
    expect(canGuestCancelBooking(b(1000), 'g1', 900)).toBe(false); // confirmed
    expect(canGuestCancelBooking({ ...b(1000), status: 'pending' }, 'g1', 900)).toBe(true);
    expect(canGuestCancelBooking({ ...b(1000), status: 'pending' }, 'g2', 900)).toBe(false);
  });
});

describe('mock seed', () => {
  it('produces bookings that respect the 1-minute gap per Listener', () => {
    const s = buildMockState(Date.UTC(2026, 11, 13, 6, 0));
    const blocking = s.bookings.filter((x) => ['pending', 'confirmed', 'waiting', 'running'].includes(x.status));
    for (const a of blocking) {
      for (const c of blocking) {
        if (a.id === c.id || a.listenerId !== c.listenerId) continue;
        const ra = { start: Date.parse(a.startAt) / 60000, end: Date.parse(a.endAt) / 60000 };
        const rc = { start: Date.parse(c.startAt) / 60000, end: Date.parse(c.endAt) / 60000 };
        expect(violatesBookingGap(ra, rc)).toBe(false);
      }
    }
    expect(s.bookings.every((x) => x.durationMinutes >= MIN_BOOKING_MINUTES)).toBe(true);
    const ledger = s.ledgers.find((l) => l.listenerId === 'listener-me')!;
    expect(ledger.dueAmount).toBe(4); // ৳20 penalty (40 min × ৳5, decision 008) − ৳6 balance − ৳10 recovered
  });
});
