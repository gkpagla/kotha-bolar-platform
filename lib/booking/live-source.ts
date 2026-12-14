'use client';

/**
 * Booking Slots v1 — data-source switch and live loader.
 *
 * NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase → read from the booking tables
 * (requires the booking migrations on that project). Anything else → mock.
 * The variable is documented only; .env files are not edited by this branch.
 */

import { supabase } from '@/lib/supabase';
import {
  buildLiveState, type AuditRow, type BookingRow, type DueRow, type ProfileRow,
  type SettingsRow, type SlotRow,
} from './live-mappers';
import type { BookingStoreState } from './types';

export type BookingDataSource = 'mock' | 'supabase';

export function resolveDataSource(value: string | undefined = process.env.NEXT_PUBLIC_BOOKING_DATA_SOURCE): BookingDataSource {
  return value?.trim().toLowerCase() === 'supabase' ? 'supabase' : 'mock';
}

export type LiveLoadResult = { ok: true; state: BookingStoreState } | { ok: false; message: string };

/** Loads everything the current user may see (RLS decides the rows). */
export async function loadLiveBookingState(): Promise<LiveLoadResult> {
  const [settings, slots, bookings, audit, dues, listeners, rates, online] = await Promise.all([
    supabase.from('booking_settings').select('feature_enabled, audio_rate_paisa, video_rate_paisa, listener_share_percent, updated_at').maybeSingle(),
    supabase.from('booking_slots').select('id, listener_id, starts_at, ends_at, mode_offer, is_enabled, created_at').order('starts_at'),
    supabase.from('bookings').select('*').order('starts_at', { ascending: false }).limit(500),
    supabase.from('booking_audit_log').select('id, booking_id, actor_role, action, details, created_at').order('created_at').limit(2000),
    supabase.from('booking_dues').select('listener_id, due_paisa, total_recovered_paisa'),
    supabase.from('public_listener_profiles').select('id, nickname, avatar_url'),
    supabase.from('cash_rates').select('media,customer_paisa,listener_paisa'),
    supabase.rpc('online_listeners_by_media'),
  ]);
  const failed = [settings, slots, bookings, audit, dues, listeners, rates, online].find((r) => r.error);
  const audio = rates.data?.find(row => row.media === 'audio');
  const video = rates.data?.find(row => row.media === 'video');
  if (!audio || !video) return {ok:false, message:'সেশনের রেট লোড করা যায়নি।'};
  if (failed?.error) return { ok: false, message: 'বুকিং তথ্য লোড করা যায়নি।' };

  const bookingRows = (bookings.data ?? []) as BookingRow[];
  const guestIds = Array.from(new Set(bookingRows.map((b) => b.guest_id)));
  let guests: ProfileRow[] = [];
  if (guestIds.length > 0) {
    const { data } = await supabase.from('profiles').select('id, nickname, avatar_url').in('id', guestIds);
    guests = (data ?? []) as ProfileRow[];
  }

  const onlineIds = new Set((online.data ?? []).map((row: {id:string}) => row.id));
  const orderedListeners = [...(listeners.data ?? [])].sort((a,b) => Number(onlineIds.has(b.id)) - Number(onlineIds.has(a.id)));
  return {
    ok: true,
    state: buildLiveState({
      settings: settings.data ? { ...settings.data, audio_rate_paisa: audio.customer_paisa,
        video_rate_paisa: video.customer_paisa } as SettingsRow : null,
      slots: (slots.data ?? []) as SlotRow[],
      bookings: bookingRows,
      audit: (audit.data ?? []) as AuditRow[],
      listeners: orderedListeners as ProfileRow[],
      guests,
      dues: (dues.data ?? []) as DueRow[],
    }),
  };
}
