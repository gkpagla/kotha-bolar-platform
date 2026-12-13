/**
 * Booking Slots v1 — pure mappers from Supabase rows (coins) to the UI domain
 * types. Used by `live-source.ts` when NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase.
 */

import type {
  AuditEntry, AvailabilitySlot, Booking, BookingStatus, BookingStoreState, GuestSummary,
  ListenerDueLedger, ListenerSummary, RateCard, SessionEndReason, SessionMode, SlotModeOffer,
} from './types';

export interface SettingsRow {
  feature_enabled: boolean;
  audio_rate_coins: number;
  video_rate_coins: number;
  listener_share_percent: number;
  updated_at: string;
}

export interface SlotRow {
  id: string;
  listener_id: string;
  starts_at: string;
  ends_at: string;
  mode_offer: SlotModeOffer;
  is_enabled: boolean;
  created_at: string;
}

export interface BookingRow {
  id: string;
  slot_id: string;
  guest_id: string;
  listener_id: string;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  mode: SessionMode;
  status: BookingStatus;
  guest_rate_coins: number;
  listener_rate_coins: number;
  fee_coins: number;
  reserved_coins: number;
  listener_checked_in_at: string | null;
  guest_joined_at: string | null;
  connected_seconds: number | null;
  end_reason: SessionEndReason | 'admin_cancelled' | null;
  no_show_party: 'listener' | 'guest' | null;
  paid_minutes: number;
  refunded_minutes: number;
  refund_coins: number;
  listener_earning_coins: number;
  platform_revenue_coins: number;
  penalty_coins: number;
  penalty_deducted_coins: number;
  penalty_due_coins: number;
  settled_at: string | null;
  created_at: string;
}

export interface AuditRow {
  id: number | string;
  booking_id: string | null;
  actor_role: AuditEntry['actor'];
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface DueRow {
  listener_id: string;
  due_coins: number;
  total_recovered_coins: number;
}

export interface ProfileRow {
  id: string;
  nickname: string | null;
  avatar_url: string | null;
  is_verified?: boolean | null;
  hobby?: string | null;
}

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  booking_confirmed: 'বুকিং নিশ্চিত (ফি রিজার্ভ)',
  listener_checked_in: 'Listener চেক-ইন',
  guest_joined: 'Guest যোগ দিয়েছেন',
  session_connected: 'সেশন সংযুক্ত',
  session_ended: 'সেশন শেষ',
  extended: 'সময় বাড়ানো হয়েছে',
  settled: 'সেটেলমেন্ট',
  listener_no_show: 'Listener নো-শো',
  admin_cancelled: 'অ্যাডমিন বাতিল করেছেন',
  technical_refund: 'কারিগরি ত্রুটির রিফান্ড',
  due_recovered: 'বকেয়া জরিমানা আদায় (আয় থেকে)',
};

export function mapSettings(row: SettingsRow | null): { featureEnabled: boolean; rateCard: RateCard } {
  return {
    featureEnabled: !!row?.feature_enabled,
    rateCard: {
      audioPerMinute: row?.audio_rate_coins ?? 10,
      videoPerMinute: row?.video_rate_coins ?? 10,
      listenerSharePercent: row?.listener_share_percent ?? 50,
      updatedAt: row?.updated_at ?? new Date(0).toISOString(),
    },
  };
}

export function mapSlot(row: SlotRow): AvailabilitySlot {
  return {
    id: row.id,
    listenerId: row.listener_id,
    startAt: row.starts_at,
    endAt: row.ends_at,
    modeOffer: row.mode_offer,
    enabled: row.is_enabled,
    createdAt: row.created_at,
  };
}

const secondsBetween = (a: string, b: string) =>
  Math.max(0, Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 1000));

export function mapAudit(row: AuditRow): AuditEntry {
  const note = row.details && Object.keys(row.details).length > 0
    ? Object.entries(row.details)
        .filter(([, v]) => v !== null && typeof v !== 'object')
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join(' · ') || undefined
    : undefined;
  return {
    id: String(row.id),
    at: row.created_at,
    actor: row.actor_role,
    action: AUDIT_ACTION_LABEL[row.action] ?? row.action,
    note,
  };
}

export function mapBooking(row: BookingRow, audit: AuditRow[] = []): Booking {
  const endReason = row.end_reason === 'admin_cancelled' ? null : row.end_reason;
  return {
    id: row.id,
    slotId: row.slot_id,
    listenerId: row.listener_id,
    guestId: row.guest_id,
    startAt: row.starts_at,
    endAt: row.ends_at,
    durationMinutes: row.duration_minutes,
    mode: row.mode,
    status: row.status,
    lockedRate: {
      mode: row.mode,
      guestPerMinute: row.guest_rate_coins,
      listenerPerMinute: row.listener_rate_coins,
      lockedAt: row.created_at,
    },
    guestFee: row.fee_coins,
    createdAt: row.created_at,
    listenerCheckInDelaySeconds: row.listener_checked_in_at ? secondsBetween(row.starts_at, row.listener_checked_in_at) : null,
    guestArrived: row.guest_joined_at ? true : row.settled_at ? false : null,
    connectedSeconds: row.connected_seconds,
    endReason,
    settlement: row.settled_at && row.status !== 'cancelled'
      ? {
          status: row.status,
          noShowParty: row.no_show_party,
          guestFee: row.fee_coins,
          refundAmount: row.refund_coins,
          listenerEarning: row.listener_earning_coins,
          platformRevenue: row.platform_revenue_coins + row.penalty_deducted_coins,
          penaltyAmount: row.penalty_coins,
          penaltyDeducted: row.penalty_deducted_coins,
          dueAmount: row.penalty_due_coins,
          // DB settles in whole minutes until BOOKING-DECISION-009 is answered.
          paidSeconds: row.paid_minutes * 60,
          refundedSeconds: row.refunded_minutes * 60,
        }
      : null,
    audit: audit.filter((a) => a.booking_id === row.id).map(mapAudit),
  };
}

export function mapListener(row: ProfileRow): ListenerSummary {
  return {
    id: row.id,
    name: row.nickname || 'Listener',
    photoUrl: row.avatar_url,
    hobby: row.hobby || '—',
    verified: !!row.is_verified,
  };
}

export function mapGuest(row: ProfileRow): GuestSummary {
  return { id: row.id, name: row.nickname || 'Guest' };
}

export function mapDue(row: DueRow, balance = 0): ListenerDueLedger {
  return {
    listenerId: row.listener_id,
    mockBalance: balance,
    dueAmount: row.due_coins,
    recoveredAmount: row.total_recovered_coins,
  };
}

export function buildLiveState(input: {
  settings: SettingsRow | null;
  slots: SlotRow[];
  bookings: BookingRow[];
  audit: AuditRow[];
  listeners: ProfileRow[];
  guests: ProfileRow[];
  dues: DueRow[];
}): BookingStoreState {
  const { featureEnabled, rateCard } = mapSettings(input.settings);
  return {
    version: 1,
    featureEnabled,
    rateCard,
    listeners: input.listeners.map(mapListener),
    guests: input.guests.map(mapGuest),
    slots: input.slots.map(mapSlot),
    bookings: input.bookings.map((b) => mapBooking(b, input.audit)),
    ledgers: input.dues.map((d) => mapDue(d)),
  };
}
