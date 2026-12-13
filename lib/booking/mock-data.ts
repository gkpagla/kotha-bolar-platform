/**
 * Booking Slots v1 — deterministic mock seed, built relative to "now".
 * MOCK ONLY: no Supabase reads/writes, no live wallet.
 */

import {
  feePreview,
  fromEpochMinute,
  lockRate,
  recoverDueFromEarning,
  settleBooking,
  type SettlementInput,
} from './rules';
import type {
  AuditEntry,
  AvailabilitySlot,
  Booking,
  BookingStoreState,
  GuestSummary,
  ListenerDueLedger,
  ListenerSummary,
  RateCard,
  SessionMode,
  SlotModeOffer,
} from './types';

export const MOCK_GUEST_ID = 'guest-me';
export const MOCK_LISTENER_ID = 'listener-me';

/**
 * Mock of the regular Admin rate (taka/min). Example rule: ৳5 → Listener ৳2.50.
 * BOOKING-DECISION-008: audio and video use the current regular rate; the
 * instant-call system has one shared rate today, so video = audio.
 */
export const DEFAULT_RATE_CARD: RateCard = {
  audioPerMinute: 5,
  videoPerMinute: 5,
  listenerSharePercent: 50,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

export const MOCK_LISTENERS: ListenerSummary[] = [
  { id: MOCK_LISTENER_ID, name: 'নীলা রহমান', photoUrl: null, hobby: 'বই পড়া ও কবিতা', verified: true },
  { id: 'listener-arif', name: 'আরিফ হোসেন', photoUrl: null, hobby: 'গান ও গিটার', verified: true },
  { id: 'listener-sumaiya', name: 'সুমাইয়া আক্তার', photoUrl: null, hobby: 'রান্না ও ভ্রমণ', verified: false },
  { id: 'listener-tanvir', name: 'তানভীর আহমেদ', photoUrl: null, hobby: 'ক্রিকেট ও সিনেমা', verified: true },
  { id: 'listener-rubina', name: 'রুবিনা ইসলাম', photoUrl: null, hobby: 'মেডিটেশন ও বাগান', verified: true },
];

export const MOCK_GUESTS: GuestSummary[] = [
  { id: MOCK_GUEST_ID, name: 'আপনি (ডেমো Guest)' },
  { id: 'guest-rafi', name: 'রাফি' },
  { id: 'guest-mitu', name: 'মিতু' },
  { id: 'guest-sakib', name: 'সাকিব' },
];

let seq = 0;
export function mockId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function auditEntry(
  at: number,
  actor: AuditEntry['actor'],
  action: string,
  note?: string,
): AuditEntry {
  return { id: mockId('audit'), at: fromEpochMinute(at), actor, action, note };
}

export function buildMockState(nowMs: number = Date.now()): BookingStoreState {
  const n = Math.floor(nowMs / 60_000);
  const day = 24 * 60;
  const rate = DEFAULT_RATE_CARD;

  const slot = (
    id: string,
    listenerId: string,
    start: number,
    end: number,
    modeOffer: SlotModeOffer,
    enabled = true,
  ): AvailabilitySlot => ({
    id,
    listenerId,
    startAt: fromEpochMinute(start),
    endAt: fromEpochMinute(end),
    modeOffer,
    enabled,
    createdAt: fromEpochMinute(start - day),
  });

  const slots: AvailabilitySlot[] = [
    slot('slot-nila-today', MOCK_LISTENER_ID, n - 30, n + 150, 'audio_video'),
    slot('slot-nila-tomorrow', MOCK_LISTENER_ID, n + day, n + day + 120, 'audio'),
    slot('slot-nila-later', MOCK_LISTENER_ID, n + 2 * day, n + 2 * day + 90, 'audio_video', false),
    slot('slot-arif-today', 'listener-arif', n + 60, n + 240, 'audio_video'),
    slot('slot-arif-tomorrow', 'listener-arif', n + day + 120, n + day + 240, 'audio'),
    slot('slot-sumaiya-today', 'listener-sumaiya', n + 30, n + 120, 'audio'),
    slot('slot-tanvir-today', 'listener-tanvir', n + 180, n + 300, 'audio_video'),
  ];

  const ledgers: ListenerDueLedger[] = MOCK_LISTENERS.map((l) => ({
    listenerId: l.id,
    mockBalance: l.id === MOCK_LISTENER_ID ? 6 : 120,
    dueAmount: 0,
    recoveredAmount: 0,
  }));
  const ledgerOf = (id: string) => ledgers.find((l) => l.listenerId === id)!;

  const bookings: Booking[] = [];

  const make = (p: {
    id: string;
    slotId: string;
    listenerId: string;
    guestId: string;
    start: number;
    duration: number;
    mode: SessionMode;
    status?: Booking['status'];
    checkIn?: number | null;
    settle?: Omit<SettlementInput, 'durationMinutes' | 'rate' | 'listenerBalance'>;
  }) => {
    const locked = lockRate(rate, p.mode, fromEpochMinute(p.start - 120));
    const fee = feePreview(locked, p.duration).guestFee;
    const end = p.start + p.duration;
    const audit: AuditEntry[] = [
      auditEntry(p.start - 120, 'guest', 'বুকিং অনুরোধ তৈরি', `${p.duration} মিনিট`),
      auditEntry(p.start - 120, 'system', 'রেট লক করা হয়েছে', `৳${locked.guestPerMinute}/মিনিট`),
    ];
    let status: Booking['status'] = p.status ?? 'confirmed';
    if (status !== 'pending' && status !== 'cancelled') {
      audit.push(auditEntry(p.start - 119, 'system', 'বুকিং নিশ্চিত (মক পেমেন্ট হোল্ড)'));
    }
    if (status === 'cancelled') {
      audit.push(auditEntry(p.start - 100, 'guest', 'বুকিং বাতিল', 'পেমেন্টের আগে'));
    }
    if (p.checkIn !== undefined && p.checkIn !== null) {
      audit.push(auditEntry(p.start + p.checkIn, 'listener', 'Listener চেক-ইন', `${p.checkIn} মিনিট দেরি`));
    }
    let settlement: Booking['settlement'] = null;
    if (p.settle) {
      const ledger = ledgerOf(p.listenerId);
      settlement = settleBooking({
        ...p.settle,
        durationMinutes: p.duration,
        rate: locked,
        listenerBalance: ledger.mockBalance,
      });
      status = settlement.status;
      if (settlement.noShowParty === 'listener') {
        ledger.mockBalance -= settlement.penaltyDeducted;
        ledger.dueAmount += settlement.dueAmount;
      } else if (settlement.listenerEarning > 0) {
        const r = recoverDueFromEarning(settlement.listenerEarning, ledger.dueAmount);
        ledger.dueAmount = r.remainingDue;
        ledger.recoveredAmount += r.recovered;
        ledger.mockBalance += r.netEarning;
      }
      audit.push(auditEntry(end, 'system', 'সেটেলমেন্ট (মক)', `স্ট্যাটাস: ${settlement.status}`));
    }
    bookings.push({
      id: p.id,
      slotId: p.slotId,
      listenerId: p.listenerId,
      guestId: p.guestId,
      startAt: fromEpochMinute(p.start),
      endAt: fromEpochMinute(end),
      durationMinutes: p.duration,
      mode: p.mode,
      status,
      lockedRate: locked,
      guestFee: fee,
      createdAt: fromEpochMinute(p.start - 120),
      listenerCheckInDelaySeconds: p.checkIn === undefined || p.checkIn === null ? null : p.checkIn * 60,
      guestArrived: p.settle ? p.settle.guestArrived : null,
      connectedSeconds: p.settle ? settlement?.paidSeconds ?? 0 : null,
      endReason: p.settle ? p.settle.endReason : null,
      settlement,
      audit,
    });
  };

  // --- Past (settled) bookings, oldest first so the due ledger evolves correctly.
  make({
    id: 'bk-noshow-listener', slotId: 'slot-past', listenerId: MOCK_LISTENER_ID, guestId: 'guest-sakib',
    start: n - 3 * day, duration: 40, mode: 'video',
    settle: { listenerCheckInDelaySeconds: null, guestArrived: true, connectedSeconds: 0, endReason: 'time_up' },
  });
  make({
    id: 'bk-technical', slotId: 'slot-past', listenerId: 'listener-tanvir', guestId: MOCK_GUEST_ID,
    start: n - 3 * day + 60, duration: 20, mode: 'audio', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: true, connectedSeconds: 735, endReason: 'technical_failure_verified' },
  });
  make({
    id: 'bk-late-join', slotId: 'slot-past', listenerId: 'listener-sumaiya', guestId: MOCK_GUEST_ID,
    start: n - 2 * day, duration: 10, mode: 'audio', checkIn: 2,
    settle: { listenerCheckInDelaySeconds: 120, guestArrived: true, connectedSeconds: 480, endReason: 'time_up' },
  });
  make({
    id: 'bk-full', slotId: 'slot-past', listenerId: 'listener-arif', guestId: MOCK_GUEST_ID,
    start: n - day, duration: 10, mode: 'audio', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: true, connectedSeconds: 600, endReason: 'time_up' },
  });
  make({
    id: 'bk-guest-early', slotId: 'slot-past', listenerId: MOCK_LISTENER_ID, guestId: 'guest-mitu',
    start: n - day + 30, duration: 10, mode: 'audio', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: true, connectedSeconds: 240, endReason: 'guest_left_early' },
  });
  make({
    id: 'bk-noshow-guest', slotId: 'slot-past', listenerId: 'listener-tanvir', guestId: 'guest-rafi',
    start: n - day + 90, duration: 20, mode: 'video', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: false, connectedSeconds: 0, endReason: 'time_up' },
  });
  // BOOKING-DECISION-007: repeated Listener early endings are tracked for Admin review.
  make({
    id: 'bk-listener-early-1', slotId: 'slot-past', listenerId: 'listener-arif', guestId: 'guest-rafi',
    start: n - 2 * day + 120, duration: 10, mode: 'audio', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: true, connectedSeconds: 330, endReason: 'listener_left_early' },
  });
  make({
    id: 'bk-listener-early-2', slotId: 'slot-past', listenerId: 'listener-arif', guestId: 'guest-mitu',
    start: n - day + 150, duration: 10, mode: 'audio', checkIn: 0,
    settle: { listenerCheckInDelaySeconds: 0, guestArrived: true, connectedSeconds: 420, endReason: 'listener_left_early' },
  });
  make({
    id: 'bk-cancelled', slotId: 'slot-arif-today', listenerId: 'listener-arif', guestId: 'guest-mitu',
    start: n + 150, duration: 10, mode: 'audio', status: 'cancelled',
  });

  // --- Live / upcoming bookings.
  make({
    id: 'bk-running', slotId: 'slot-nila-today', listenerId: MOCK_LISTENER_ID, guestId: MOCK_GUEST_ID,
    start: n - 8, duration: 10, mode: 'video', checkIn: 0,
  });
  make({
    id: 'bk-next', slotId: 'slot-nila-today', listenerId: MOCK_LISTENER_ID, guestId: 'guest-rafi',
    start: n + 3, duration: 10, mode: 'audio',
  });
  make({
    id: 'bk-later-nila', slotId: 'slot-nila-today', listenerId: MOCK_LISTENER_ID, guestId: 'guest-mitu',
    start: n + 60, duration: 20, mode: 'audio',
  });
  make({
    id: 'bk-upcoming', slotId: 'slot-arif-today', listenerId: 'listener-arif', guestId: MOCK_GUEST_ID,
    start: n + 90, duration: 20, mode: 'audio',
  });
  make({
    id: 'bk-pending', slotId: 'slot-tanvir-today', listenerId: 'listener-tanvir', guestId: MOCK_GUEST_ID,
    start: n + 200, duration: 10, mode: 'video', status: 'pending',
  });

  return {
    version: 1,
    featureEnabled: true,
    rateCard: rate,
    listeners: MOCK_LISTENERS,
    guests: MOCK_GUESTS,
    slots,
    bookings,
    ledgers,
  };
}
