/**
 * Booking Slots v1 — pure mappers from Supabase rows (integer paisa,
 * BOOKING-DECISION-009: no coins) to the UI domain (taka)
 * types. Used by `live-source.ts` when NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase.
 */

import type {
  AuditEntry, AvailabilitySlot, Booking, BookingStatus, BookingStoreState, GuestSummary,
  ListenerDueLedger, ListenerSummary, RateCard, SessionEndReason, SessionMode, SlotModeOffer,
} from './types';

export interface SettingsRow {
  feature_enabled: boolean;
  audio_rate_paisa: number | null;
  video_rate_paisa: number | null;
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
  guest_rate_paisa: number;
  /** numeric(12,2) — PostgREST may return it as a string. */
  listener_rate_paisa: number | string;
  fee_paisa: number;
  reserved_paisa: number;
  listener_checked_in_at: string | null;
  guest_joined_at: string | null;
  connected_seconds: number | null;
  end_reason: SessionEndReason | 'admin_cancelled' | null;
  no_show_party: 'listener' | 'guest' | null;
  billed_minutes: number;
  paid_seconds: number;
  refunded_minutes: number;
  refund_paisa: number;
  listener_earning_paisa: number;
  platform_revenue_paisa: number;
  penalty_paisa: number;
  penalty_deducted_paisa: number;
  penalty_due_paisa: number;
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
  due_paisa: number;
  total_recovered_paisa: number;
}

export interface ProfileRow {
  id: string;
  nickname: string | null;
  avatar_url: string | null;
  is_verified?: boolean | null;
  hobby?: string | null;
}

/** Integer paisa (number or numeric string) → taka. */
export const paisaToTaka = (paisa: number | string) => Number(paisa) / 100;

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
      // 0 = not configured yet (no default rate, decision 011 interim).
      audioPerMinute: row?.audio_rate_paisa == null ? 0 : paisaToTaka(row.audio_rate_paisa),
      videoPerMinute: row?.video_rate_paisa == null ? 0 : paisaToTaka(row.video_rate_paisa),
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
      guestPerMinute: paisaToTaka(row.guest_rate_paisa),
      listenerPerMinute: paisaToTaka(row.listener_rate_paisa),
      lockedAt: row.created_at,
    },
    guestFee: paisaToTaka(row.fee_paisa),
    createdAt: row.created_at,
    listenerCheckInDelaySeconds: row.listener_checked_in_at ? secondsBetween(row.starts_at, row.listener_checked_in_at) : null,
    guestArrived: row.guest_joined_at ? true : row.settled_at ? false : null,
    connectedSeconds: row.connected_seconds,
    endReason,
    settlement: row.settled_at && row.status !== 'cancelled'
      ? {
          status: row.status,
          noShowParty: row.no_show_party,
          guestFee: paisaToTaka(row.fee_paisa),
          refundAmount: paisaToTaka(row.refund_paisa),
          listenerEarning: paisaToTaka(row.listener_earning_paisa),
          platformRevenue: paisaToTaka(row.platform_revenue_paisa + row.penalty_deducted_paisa),
          penaltyAmount: paisaToTaka(row.penalty_paisa),
          penaltyDeducted: paisaToTaka(row.penalty_deducted_paisa),
          dueAmount: paisaToTaka(row.penalty_due_paisa),
          paidSeconds: row.paid_seconds,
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
    dueAmount: paisaToTaka(row.due_paisa),
    recoveredAmount: paisaToTaka(row.total_recovered_paisa),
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
