/** Bangla display helpers for the booking UI. */

import type { BookingStatus, SessionMode, SlotModeOffer } from './types';

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBnDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

/** ৳50, ৳2.50 — two decimals only when needed. */
export function formatTaka(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `৳${toBnDigits(text)}`;
}

/** Seconds → "৪ মিনিট ১২ সেকেন্ড" (seconds part omitted when zero). */
export function formatDurationSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return `${toBnDigits(r)} সেকেন্ড`;
  return r === 0 ? `${toBnDigits(m)} মিনিট` : `${toBnDigits(m)} মিনিট ${toBnDigits(r)} সেকেন্ড`;
}

export function formatMinutes(minutes: number): string {
  return `${toBnDigits(minutes)} মিনিট`;
}

export const DHAKA_TZ = 'Asia/Dhaka';

export function formatTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: DHAKA_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(iso));
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '';
  const period = parts.find((p) => p.type === 'dayPeriod')?.value === 'PM' ? 'পিএম' : 'এএম';
  return `${toBnDigits(hour)}:${toBnDigits(minute)} ${period}`;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('bn-BD', {
    timeZone: DHAKA_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(new Date(iso));
}

export function formatTimeRange(startAt: string, endAt: string): string {
  return `${formatTime(startAt)} – ${formatTime(endAt)}`;
}

/** YYYY-MM-DD in Dhaka time — used to group slots by day. */
export function dhakaDateKey(value: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(typeof value === 'string' ? new Date(value) : value);
}

/** Countdown text like "২ ঘণ্টা ০৫ মিনিট" or "০৪:৩২". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => toBnDigits(String(n).padStart(2, '0'));
  if (days > 0) return `${toBnDigits(days)} দিন ${toBnDigits(hours)} ঘণ্টা`;
  if (hours > 0) return `${toBnDigits(hours)} ঘণ্টা ${pad(minutes)} মিনিট`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: 'অপেক্ষমাণ',
  confirmed: 'নিশ্চিত',
  waiting: 'ওয়েটিং রুম',
  running: 'চলমান',
  completed: 'সম্পন্ন',
  cancelled: 'বাতিল',
  refunded: 'রিফান্ড',
  no_show: 'নো-শো',
};

export const STATUS_CLASS: Record<BookingStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  confirmed: 'bg-sky-50 text-sky-700 ring-sky-200',
  waiting: 'bg-violet-50 text-violet-700 ring-violet-200',
  running: 'bg-green-50 text-green-700 ring-green-200',
  completed: 'bg-gray-100 text-gray-700 ring-gray-200',
  cancelled: 'bg-red-50 text-red-600 ring-red-200',
  refunded: 'bg-teal-50 text-teal-700 ring-teal-200',
  no_show: 'bg-rose-50 text-rose-700 ring-rose-200',
};

export const ALL_STATUSES: BookingStatus[] = [
  'pending', 'confirmed', 'waiting', 'running', 'completed', 'cancelled', 'refunded', 'no_show',
];

export const SESSION_MODE_LABEL: Record<SessionMode, string> = {
  audio: 'অডিও',
  video: 'অডিও + ভিডিও',
};

export const SLOT_OFFER_LABEL: Record<SlotModeOffer, string> = {
  audio: 'শুধু অডিও',
  audio_video: 'অডিও + ভিডিও',
};

export const END_REASON_LABEL = {
  time_up: 'নির্ধারিত সময় শেষ',
  guest_left_early: 'Guest আগে শেষ করেছেন',
  listener_left_early: 'Listener আগে শেষ করেছেন',
  technical_failure_verified: 'যাচাইকৃত কারিগরি ত্রুটি',
} as const;

/** HH:MM (24h, Dhaka) for <input type="time">. */
export function toTimeInputValue(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DHAKA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

/** Combines a Dhaka date key and HH:MM into an ISO timestamp (Dhaka is UTC+6, no DST). */
export function dhakaToIso(dateKey: string, time: string): string {
  return new Date(`${dateKey}T${time}:00+06:00`).toISOString();
}
