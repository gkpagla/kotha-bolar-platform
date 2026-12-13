'use client';

/**
 * Booking Slots v1 — typed client for the booking RPCs defined in
 * supabase/migrations/20261213120100_add_booking_slot_functions.sql.
 *
 * NOT wired into the UI yet: the pages use the mock store until the
 * migrations are applied to a staging project and reviewed. Every call goes
 * through a SECURITY DEFINER function; no table is written directly.
 */

import { supabase } from '@/lib/supabase';
import type { SessionMode, SlotModeOffer } from './types';

export const BOOKING_RPC_ERRORS: Record<string, string> = {
  AUTH_REQUIRED: 'আবার লগইন করুন।',
  BOOKING_DISABLED: 'আগাম বুকিং ফিচার এখন বন্ধ আছে।',
  LISTENER_ONLY: 'শুধু Listener স্লট তৈরি করতে পারেন।',
  GUEST_ONLY: 'শুধু Guest বুকিং করতে পারেন।',
  SLOT_INVALID_RANGE: 'শেষের সময় অবশ্যই শুরুর পরে হতে হবে।',
  SLOT_NOT_WHOLE_MINUTES: 'সময় পূর্ণ মিনিটে দিন।',
  SLOT_TOO_SHORT: 'স্লট কমপক্ষে ১০ মিনিটের হতে হবে।',
  SLOT_TOO_LONG: 'একটি স্লট সর্বোচ্চ ১২ ঘণ্টার হতে পারে।',
  SLOT_TOO_FAR: 'সর্বোচ্চ ৬০ দিন আগে স্লট দেওয়া যাবে।',
  SLOT_IN_PAST: 'অতীত সময়ে স্লট দেওয়া যাবে না।',
  SLOT_INVALID_MODE: 'সেশন মোড সঠিক নয়।',
  SLOT_OVERLAP: 'এই সময়ে আপনার আরেকটি স্লট আছে।',
  SLOT_NOT_FOUND: 'স্লট পাওয়া যায়নি।',
  SLOT_EXCLUDES_BOOKING: 'নিশ্চিত বুকিংয়ের সময় বাদ দিয়ে স্লট বদলানো যাবে না।',
  SLOT_HAS_VIDEO_BOOKING: 'ভিডিও বুকিং থাকায় স্লটটি শুধু অডিও করা যাবে না।',
  SLOT_DISABLED: 'এই স্লটটি বন্ধ আছে।',
  SELF_BOOKING: 'নিজের স্লট বুক করা যাবে না।',
  CLIENT_REQUEST_ID_REQUIRED: 'অনুরোধ আইডি পাওয়া যায়নি।',
  BOOKING_TOO_SHORT: 'কমপক্ষে ১০ মিনিট বুক করতে হবে।',
  BOOKING_TOO_LONG: 'একবারে সর্বোচ্চ ২৪০ মিনিট বুক করা যাবে।',
  BOOKING_INVALID_MODE: 'সেশন মোড সঠিক নয়।',
  BOOKING_NOT_WHOLE_MINUTES: 'সময় পূর্ণ মিনিটে দিন।',
  OUTSIDE_SLOT: 'নির্বাচিত সময় Listener-এর ফাঁকা সময়ের বাইরে।',
  BOOKING_IN_PAST: 'শুরুর সময় পেরিয়ে গেছে।',
  MODE_UNAVAILABLE: 'এই স্লটে ভিডিও সেশন নেই।',
  SLOT_TAKEN: 'এই সময়টি এইমাত্র অন্য কেউ বুক করেছেন (১ মিনিট বিরতিসহ)।',
  GUEST_ALREADY_BOOKED: 'এই সময়ে আপনার আরেকটি বুকিং আছে।',
  DUPLICATE_REQUEST: 'অনুরোধটি ইতিমধ্যে জমা হয়েছে।',
  INSUFFICIENT_BALANCE: 'পর্যাপ্ত কয়েন নেই — পুরো ফি রিজার্ভ করতে হবে।',
  BOOKING_NOT_FOUND: 'বুকিং পাওয়া যায়নি।',
  BOOKING_CLOSED: 'এই বুকিং আর সক্রিয় নেই।',
  CHECKIN_TOO_EARLY: 'শুরুর ৫ মিনিট আগে থেকে চেক-ইন করা যাবে।',
  CHECKIN_WINDOW_CLOSED: 'চেক-ইনের সময় শেষ — বুকিংটি নো-শো হিসেবে গণ্য হবে।',
  JOIN_TOO_EARLY: 'শুরুর ৫ মিনিট আগে থেকে যোগ দেওয়া যাবে।',
  PARTICIPANT_MISSING: 'দুই পক্ষ এখনো উপস্থিত নন।',
  SESSION_NOT_STARTED: 'নির্ধারিত সময় এখনো শুরু হয়নি।',
  EXTENSION_NOT_OPEN: 'শেষ হওয়ার ২ মিনিট আগে সময় বাড়ানো যাবে।',
  EXTENSION_OUTSIDE_AVAILABILITY: 'Listener-এর ফাঁকা সময় শেষ — সময় বাড়ানো যাবে না।',
  EXTENSION_NEXT_BOOKED: 'পরের সময়ে আরেকটি বুকিং আছে — সময় বাড়ানো যাবে না।',
  NOT_YET_SETTLEABLE: 'এখনো সেটেলমেন্টের সময় হয়নি।',
  BOOKING_NOT_SETTLEABLE: 'এই বুকিং সেটেল করা যাবে না।',
  BOOKING_NOT_CANCELLABLE: 'এই বুকিং বাতিল করা যাবে না।',
  TECHNICAL_REFUND_NOT_ALLOWED: 'এই বুকিংয়ে কারিগরি রিফান্ড প্রযোজ্য নয়।',
  NOTHING_TO_REFUND: 'ফেরত দেওয়ার মতো অব্যবহৃত সময় নেই।',
  ADMIN_ONLY: 'শুধু অ্যাডমিন এটি করতে পারেন।',
  RATE_NOT_CONFIGURED: 'আগাম বুকিংয়ের টাকা-রেট এখনো সেট করা হয়নি।',
  REVIEW_NOTE_REQUIRED: 'যাচাই-পর্যালোচনার নোট (কমপক্ষে ৫ অক্ষর) লিখুন।',
  SETTLEMENT_INVARIANT: 'হিসাব মেলেনি — অ্যাডমিনকে জানান।',
};

/** Maps a Postgres error message (machine code) to Bangla text. */
export function bookingErrorText(message: string | undefined | null): string {
  if (!message) return 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।';
  const code = Object.keys(BOOKING_RPC_ERRORS).find((k) => message.includes(k));
  return code ? BOOKING_RPC_ERRORS[code] : 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।';
}

export type RpcResult<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(fn: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, message: bookingErrorText(error.message) };
  return { ok: true, data: data as T };
}

export const bookingApi = {
  createSlot: (startsAt: string, endsAt: string, modeOffer: SlotModeOffer) =>
    call<string>('create_booking_slot', { p_starts_at: startsAt, p_ends_at: endsAt, p_mode_offer: modeOffer }),
  updateSlot: (slotId: string, startsAt: string, endsAt: string, modeOffer: SlotModeOffer) =>
    call<void>('update_booking_slot', { p_slot_id: slotId, p_starts_at: startsAt, p_ends_at: endsAt, p_mode_offer: modeOffer }),
  setSlotEnabled: (slotId: string, enabled: boolean) =>
    call<void>('set_booking_slot_enabled', { p_slot_id: slotId, p_enabled: enabled }),
  /** clientRequestId makes retries idempotent — generate once per submit. */
  createBooking: (p: { slotId: string; startsAt: string; durationMinutes: number; mode: SessionMode; clientRequestId: string }) =>
    call<string>('create_booking', {
      p_slot_id: p.slotId, p_starts_at: p.startsAt, p_duration_minutes: p.durationMinutes,
      p_mode: p.mode, p_client_request_id: p.clientRequestId,
    }),
  listenerCheckIn: (bookingId: string) => call<void>('booking_listener_check_in', { p_booking_id: bookingId }),
  guestJoin: (bookingId: string) => call<void>('booking_guest_join', { p_booking_id: bookingId }),
  markConnected: (bookingId: string) => call<void>('booking_mark_connected', { p_booking_id: bookingId }),
  endSession: (bookingId: string) => call<unknown>('booking_end_session', { p_booking_id: bookingId }),
  extend: (bookingId: string) => call<unknown>('booking_extend', { p_booking_id: bookingId }),
  settle: (bookingId: string) => call<unknown>('settle_booking', { p_booking_id: bookingId }),
  bookedRanges: (listenerId: string, from?: string, to?: string) =>
    call<{ starts_at: string; ends_at: string; buffer_ends_at: string }[]>('get_listener_booked_ranges', {
      p_listener_id: listenerId, ...(from ? { p_from: from } : {}), ...(to ? { p_to: to } : {}),
    }),
  admin: {
    /** Rates are integer paisa per minute (BOOKING-DECISION-009). */
    updateSettings: (p: { featureEnabled?: boolean; audioRatePaisa?: number; videoRatePaisa?: number; listenerShare?: number }) =>
      call<unknown>('admin_update_booking_settings', {
        p_feature_enabled: p.featureEnabled ?? null, p_audio_rate_paisa: p.audioRatePaisa ?? null,
        p_video_rate_paisa: p.videoRatePaisa ?? null, p_listener_share_percent: p.listenerShare ?? null,
      }),
    /** BOOKING-DECISION-001: a verified-review note is required. */
    cancel: (bookingId: string, reviewNote: string) =>
      call<unknown>('admin_cancel_booking', { p_booking_id: bookingId, p_note: reviewNote }),
    technicalRefund: (bookingId: string, note?: string) =>
      call<unknown>('admin_apply_booking_technical_refund', { p_booking_id: bookingId, p_note: note ?? null }),
    processDue: (limit = 200) => call<number>('process_due_bookings', { p_limit: limit }),
    /** BOOKING-DECISION-002: recover dues from later instant-call earnings. */
    recoverDues: (limit = 500) => call<number>('recover_booking_dues', { p_limit: limit }),
    report: (from?: string, to?: string) =>
      call<Record<string, unknown>>('admin_booking_report', { ...(from ? { p_from: from } : {}), ...(to ? { p_to: to } : {}) }),
  },
};
