/**
 * Booking Slots v1 — typed interfaces.
 *
 * These types describe the *mock* booking domain used by the first UI
 * implementation. They are intentionally independent from the live Supabase
 * schema: nothing here reads or writes wallets, calls or settlement tables.
 */

/** What a Listener offers in an availability slot. */
export type SlotModeOffer = 'audio' | 'audio_video';

/** What a Guest actually books. */
export type SessionMode = 'audio' | 'video';

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'waiting'
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'refunded'
  | 'no_show';

export type NoShowParty = 'listener' | 'guest';

export type SessionEndReason =
  | 'time_up'
  | 'guest_left_early'
  | 'listener_left_early'
  | 'technical_failure_verified';

/** Regular Admin rate card (taka per minute). Mirrors the instant-call rate. */
export interface RateCard {
  audioPerMinute: number;
  videoPerMinute: number;
  /** Listener share of the guest fee, in percent (e.g. 50). */
  listenerSharePercent: number;
  updatedAt: string;
}

/** Rate frozen on a booking at confirmation time (rule 17). */
export interface LockedRate {
  mode: SessionMode;
  guestPerMinute: number;
  listenerPerMinute: number;
  lockedAt: string;
}

/** A half-open time range [start, end) expressed in whole minutes. */
export interface MinuteRange {
  start: number;
  end: number;
}

export interface ListenerSummary {
  id: string;
  name: string;
  photoUrl: string | null;
  hobby: string;
  verified: boolean;
}

export interface GuestSummary {
  id: string;
  name: string;
}

export interface AvailabilitySlot {
  id: string;
  listenerId: string;
  /** ISO timestamps. A slot is a window the Listener is free to be booked. */
  startAt: string;
  endAt: string;
  modeOffer: SlotModeOffer;
  enabled: boolean;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: 'guest' | 'listener' | 'admin' | 'system';
  action: string;
  note?: string;
}

export interface SettlementResult {
  status: BookingStatus;
  noShowParty: NoShowParty | null;
  guestFee: number;
  refundAmount: number;
  listenerEarning: number;
  platformRevenue: number;
  penaltyAmount: number;
  penaltyDeducted: number;
  dueAmount: number;
  /** Minutes of actual connected service time that were paid to the Listener. */
  paidMinutes: number;
  /** Minutes refunded to the Guest. */
  refundedMinutes: number;
}

export interface Booking {
  id: string;
  slotId: string;
  listenerId: string;
  guestId: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  mode: SessionMode;
  status: BookingStatus;
  lockedRate: LockedRate;
  guestFee: number;
  createdAt: string;
  /** Minutes after start the Listener checked in; null = not (yet) checked in. */
  listenerCheckInDelay: number | null;
  guestArrived: boolean | null;
  connectedMinutes: number | null;
  endReason: SessionEndReason | null;
  settlement: SettlementResult | null;
  audit: AuditEntry[];
}

export interface ListenerDueLedger {
  listenerId: string;
  /** Mock wallet balance (taka) — NOT the live wallet. */
  mockBalance: number;
  dueAmount: number;
  recoveredAmount: number;
}

export interface BookingStoreState {
  version: 1;
  featureEnabled: boolean;
  rateCard: RateCard;
  listeners: ListenerSummary[];
  guests: GuestSummary[];
  slots: AvailabilitySlot[];
  bookings: Booking[];
  ledgers: ListenerDueLedger[];
}
