# Project memory

## Product intent & audience

- "Kotha Bolar Platform" (কথা বলার প্ল্যাটফর্ম): mobile-first PWA, two-sided real-time voice/video call marketplace.
- Group A (দল এ) pays coins to talk; Group B (দল বি) are verified listeners earning coins; Admin manages users, payouts, reports.
- Coin economy: 10 coins/min, 50/50 listener/platform split; 1 free minute/day per A account.
- Bengali-speaking audience; all UI text in Unicode Bangla (not transliteration).
- Project estimated ~50% complete (feature-based estimate, not full code audit); currently in Core Feature Development & Testing phase.

## Brand personality & voice

- Warm, friendly, trustworthy marketplace tone; fully Bengali-facing UI (labels, buttons, validation/error messages in Bengali).
- Native-app feel for PWA installed on phones.

## Visual design & UX direction

- Mobile-first layout; white background with warm orange (#F97316) primary.
- shadcn/ui components (Button, Input, Card, Dialog, Toast) with lucide-react icons.
- Bottom tab bar (Home, Wallet, Profile) on A/B dashboards.
- Register uses visual Group A / Group B role selector; PIN fields include show/hide toggle; inline Bengali error messages; spinner loading states.
- Bengali web font; PWA theming (orange theme color, manifest, service worker, Add to Home Screen).

## Decisions, constraints & rationale

- Stack: Next.js 14 App Router, TypeScript, Tailwind, shadcn/ui, @supabase/supabase-js.
- Auth without OTP: phone-as-email trick — `${phone}@kothabolar.app`; phone + 6-digit PIN login. Phone+PIN hashed client-side into strong password before sending to Supabase (same transform at login). Breaking: pre-fix accounts (raw PIN stored) cannot log in; must re-register.
- DB trigger auto-creates profile, wallet, presence rows at signup.
- Validation: phone = 11 digits starting 01; PIN = 6 digits.
- Full schema in Supabase (profiles, wallets, transactions, coin_packages, call_requests, calls, payout_requests, reports, presence) with RLS; 4 seeded coin packages; app queries tables, never recreates them.
- Calling infrastructure now applied to Supabase (was written in scripts but had never been run, causing immediate failures): `call_signals` table; `request_call`, `respond_call`, `finish_call` RPCs with validation; daily free-minutes table (fixed prior 404 on free-minute lookup); Busy status blocking new call requests to occupied listeners; real-time WebRTC signaling via Supabase; phone numbers hidden from other users. Code fix: call connection sometimes failing even after accept — resolved.
- Protected routes redirect unauthenticated users to /login; post-auth redirect is role-based (/home/a vs /home/b).
- Wallet payments manual for now (bKash number + transaction form) until gateway integration.

## Open questions & assumptions

- User supplies NEXT_PUBLIC_SUPABASE_URL / ANON_KEY; schema assumed compatible.
- Real call testing not yet done — two separate browsers (one A, one B) needed; actual voice/video connection unverified in production.
- Agreed next order of work after calling is solid: Coin system (purchase/spend/earn) → Automatic billing (per-minute deduction + daily free minutes) → Payment gateway (bKash, Nagad, others) → Withdrawal system for Group B → Admin panel (users, calls, earnings, commission, payments) → Notification system (incoming calls) → Security (block, report, fraud protection, privacy) → Final testing & launch.
- Group B verification flow and admin panel design not yet specified.
- PIN recovery flow undefined (no OTP/email; hashing makes stored-PIN recovery impossible).