'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle, ArrowLeft, BadgeCheck, CalendarX2, Info, Loader2, Mic, PowerOff,
  RefreshCw, ShieldAlert, Video,
} from 'lucide-react';

import { RequireAuth } from '@/components/tab-bar';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  formatCountdown, toBnDigits, SESSION_MODE_LABEL, SLOT_OFFER_LABEL, STATUS_CLASS, STATUS_LABEL,
} from '@/lib/booking/format';
import {
  BOOKING_GAP_MINUTES, EXTENSION_MINUTES, EXTENSION_PROMPT_BEFORE_END_MINUTES,
  LISTENER_CHECKIN_GRACE_MINUTES, LISTENER_NO_SHOW_PENALTY_PERCENT, MIN_BOOKING_MINUTES,
} from '@/lib/booking/rules';
import type { BookingStatus, SessionMode, SlotModeOffer } from '@/lib/booking/types';

/**
 * Auth gate for booking pages. In development builds `?preview=1` skips the
 * login so the mock UI can be reviewed locally; production always requires auth.
 */
export function BookingGate({ children }: { children: React.ReactNode }) {
  const [preview, setPreview] = useState<boolean | null>(null);
  useEffect(() => {
    const allowed = process.env.NODE_ENV !== 'production';
    setPreview(allowed && new URLSearchParams(window.location.search).get('preview') === '1');
  }, []);
  if (preview === null) return <FullPageLoader />;
  if (preview) return <>{children}</>;
  return <RequireAuth>{children}</RequireAuth>;
}

export function usePreviewMode(): boolean {
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    setPreview(
      process.env.NODE_ENV !== 'production' &&
        new URLSearchParams(window.location.search).get('preview') === '1',
    );
  }, []);
  return preview;
}

export function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-white" role="status" aria-label="লোড হচ্ছে">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}

export function PageHeader({
  title, subtitle, accent = 'orange', backHref, right,
}: {
  title: string;
  subtitle?: string;
  accent?: 'orange' | 'violet';
  backHref: string;
  right?: React.ReactNode;
}) {
  const router = useRouter();
  const color = accent === 'violet' ? 'text-violet-600' : 'text-orange-600';
  return (
    <header className="sticky top-0 z-30 border-b border-gray-100 bg-white/95 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex max-w-lg items-center gap-3">
        <button
          type="button"
          onClick={() => router.push(backHref)}
          className="rounded-xl p-2 text-gray-600 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          aria-label="পেছনে যান"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className={`truncate text-lg font-extrabold ${color}`}>{title}</h1>
          {subtitle && <p className="truncate text-xs text-gray-500">{subtitle}</p>}
        </div>
        {right}
      </div>
    </header>
  );
}

export function MockBanner() {
  if (process.env.NEXT_PUBLIC_BOOKING_DATA_SOURCE === 'supabase') return null;
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-dashed border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800" role="note">
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
      <p>
        ডেমো মোড: এই পাতার সব হিসাব মক ডেটা — আপনার আসল Wallet, কয়েন বা কলে কোনো পরিবর্তন হবে না।
      </p>
    </div>
  );
}

export function StatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${STATUS_CLASS[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function ModeBadge({ mode }: { mode: SessionMode | SlotModeOffer }) {
  const video = mode === 'video' || mode === 'audio_video';
  const label = mode === 'video' ? SESSION_MODE_LABEL.video : mode === 'audio' ? 'অডিও' : SLOT_OFFER_LABEL[mode];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${video ? 'bg-indigo-50 text-indigo-700' : 'bg-orange-50 text-orange-700'}`}>
      {video ? <Video size={12} aria-hidden /> : <Mic size={12} aria-hidden />}
      {label}
    </span>
  );
}

export function VerifiedBadge({ verified }: { verified: boolean }) {
  return verified ? (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-green-700">
      <BadgeCheck size={13} aria-hidden /> ভেরিফায়েড
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-500">
      <ShieldAlert size={13} aria-hidden /> যাচাই অপেক্ষমাণ
    </span>
  );
}

export function PersonAvatar({ name, photoUrl, size = 48, tone = 'orange' }: {
  name: string; photoUrl?: string | null; size?: number; tone?: 'orange' | 'violet';
}) {
  return (
    <Avatar style={{ width: size, height: size }}>
      {photoUrl && <AvatarImage src={photoUrl} alt={`${name}-এর প্রোফাইল ছবি`} />}
      <AvatarFallback
        aria-label={`${name}-এর প্রোফাইল ছবি`}
        className={`font-bold ${tone === 'violet' ? 'bg-gradient-to-br from-violet-100 to-indigo-100 text-violet-700' : 'bg-gradient-to-br from-orange-100 to-rose-100 text-orange-700'}`}
      >
        {name.charAt(0)}
      </AvatarFallback>
    </Avatar>
  );
}

export function Countdown({ targetMs, now, label }: { targetMs: number; now: number; label: string }) {
  const remaining = targetMs - now;
  return (
    <div className="text-right" aria-live="polite">
      <p className="text-[10px] text-gray-500">{label}</p>
      <p className="font-mono text-base font-extrabold tabular-nums text-gray-900">{formatCountdown(remaining)}</p>
    </div>
  );
}

export function StateBlock({
  kind, title, description, onRetry,
}: {
  kind: 'loading' | 'empty' | 'error' | 'off';
  title: string;
  description?: string;
  onRetry?: () => void;
}) {
  const icon = {
    loading: <Loader2 className="h-8 w-8 animate-spin text-orange-500" aria-hidden />,
    empty: <CalendarX2 className="h-8 w-8 text-gray-300" aria-hidden />,
    error: <AlertTriangle className="h-8 w-8 text-red-400" aria-hidden />,
    off: <PowerOff className="h-8 w-8 text-gray-400" aria-hidden />,
  }[kind];
  return (
    <div
      className="flex flex-col items-center rounded-2xl border border-gray-100 bg-white px-6 py-8 text-center"
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {icon}
      <p className="mt-3 text-sm font-bold text-gray-700">{title}</p>
      {description && <p className="mt-1 text-xs text-gray-500">{description}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-orange-50 px-4 py-2 text-xs font-bold text-orange-700"
        >
          <RefreshCw size={14} aria-hidden /> আবার চেষ্টা করুন
        </button>
      )}
    </div>
  );
}

export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="লোড হচ্ছে">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4">
          <div className="h-12 w-12 rounded-full bg-gray-100" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-1/2 rounded bg-gray-100" />
            <div className="h-3 w-3/4 rounded bg-gray-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SegmentedTabs<T extends string>({
  value, onChange, items, accent = 'orange',
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string; count?: number }[];
  accent?: 'orange' | 'violet';
}) {
  const active = accent === 'violet' ? 'bg-violet-600 text-white' : 'bg-orange-500 text-white';
  return (
    <div className="grid gap-1 rounded-2xl bg-gray-100 p-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }} role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={value === item.value}
          onClick={() => onChange(item.value)}
          className={`rounded-xl px-2 py-2 text-xs font-bold transition-colors ${value === item.value ? active : 'text-gray-600 hover:bg-white'}`}
        >
          {item.label}
          {typeof item.count === 'number' && <span className="ml-1 opacity-80">({item.count})</span>}
        </button>
      ))}
    </div>
  );
}

export function MoneyRow({ label, value, strong, tone }: {
  label: string; value: string; strong?: boolean; tone?: 'green' | 'red' | 'gray';
}) {
  const color = tone === 'green' ? 'text-green-700' : tone === 'red' ? 'text-red-600' : 'text-gray-900';
  return (
    <div className="flex items-center justify-between py-1 text-sm">
      <span className="text-gray-600">{label}</span>
      <span className={`${strong ? 'text-base font-extrabold' : 'font-semibold'} ${color}`}>{value}</span>
    </div>
  );
}

export function RulesCard({ audience }: { audience: 'guest' | 'listener' }) {
  const guestRules = [
    `কমপক্ষে ${toBnDigits(MIN_BOOKING_MINUTES)} মিনিট বুক করতে হবে; বুকিং নিশ্চিত হলে পুরো ফি সংরক্ষিত (রিজার্ভ) থাকে।`,
    'শুরু ও শেষের সময় নির্দিষ্ট — সংযোগ নিতে সময় লাগলেও শেষের সময় পিছাবে না।',
    'Listener দেরিতে যোগ দিলে দেরির মিনিটের টাকা আনুপাতিক হারে ফেরত পাবেন।',
    `Listener শুরুর ${toBnDigits(LISTENER_CHECKIN_GRACE_MINUTES)} মিনিটের মধ্যে না এলে পুরো টাকা ফেরত পাবেন।`,
    'আপনি নিজে আগে সেশন শেষ করলে কোনো টাকা ফেরত হবে না।',
    'যাচাইকৃত কারিগরি ত্রুটিতে শুধু অব্যবহৃত সময়ের টাকা ফেরত হবে।',
    `শেষ হওয়ার ${toBnDigits(EXTENSION_PROMPT_BEFORE_END_MINUTES)} মিনিট আগে পরের ${toBnDigits(EXTENSION_MINUTES)} মিনিট ফাঁকা থাকলে সময় বাড়ানো যাবে।`,
    'বুকিং নিশ্চিত হওয়ার পর Admin রেট বদলালেও আপনার রেট একই থাকবে।',
  ];
  const listenerRules = [
    `প্রতিটি বুকিংয়ের মাঝে ${toBnDigits(BOOKING_GAP_MINUTES)} মিনিট বিরতি স্বয়ংক্রিয়ভাবে থাকে।`,
    'আয় হবে শুধু প্রকৃত সংযুক্ত সময়ের জন্য।',
    `শুরুর ${toBnDigits(LISTENER_CHECKIN_GRACE_MINUTES)} মিনিটের মধ্যে চেক-ইন না করলে নো-শো হবে এবং বুকিং ফি-র ${toBnDigits(LISTENER_NO_SHOW_PENALTY_PERCENT)}% জরিমানা হবে।`,
    'ব্যালেন্সে কম থাকলে যতটুকু আছে কাটা হবে, বাকিটা বকেয়া থাকবে এবং পরের আয় থেকে কেটে নেওয়া হবে।',
    'Guest না এলে আপনার কোনো জরিমানা হবে না।',
    'স্লট বন্ধ করলে নতুন বুকিং বন্ধ হবে, কিন্তু নিশ্চিত বুকিং বহাল থাকবে।',
  ];
  const rules = audience === 'guest' ? guestRules : listenerRules;
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5" aria-labelledby={`rules-${audience}`}>
      <h2 id={`rules-${audience}`} className="flex items-center gap-2 text-sm font-bold">
        <ShieldAlert size={18} className={audience === 'guest' ? 'text-orange-500' : 'text-violet-600'} aria-hidden />
        {audience === 'guest' ? 'রিফান্ড ও নো-শো নিয়ম' : 'স্লট, নো-শো ও জরিমানা নিয়ম'}
      </h2>
      <ul className="mt-3 space-y-2">
        {rules.map((r) => (
          <li key={r} className="flex gap-2 text-xs leading-relaxed text-gray-600">
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${audience === 'guest' ? 'bg-orange-400' : 'bg-violet-400'}`} aria-hidden />
            {r}
          </li>
        ))}
      </ul>
    </section>
  );
}
