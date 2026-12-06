# Project memory

## Product intent & audience

- "Kotha Bolar Platform" (কথা বলার প্ল্যাটফর্ম): mobile-first PWA, two-sided real-time voice call marketplace.
- Group A (দল এ) pays coins to talk; Group B (দল বি) are verified listeners earning coins; Admin manages users, payouts, reports.
- Coin economy: 10 coins/min, 50/50 split between listener and platform; 1 free minute/day per A account.
- Bengali-speaking audience; all UI text in Unicode Bangla (not transliteration).
- Built incrementally per user direction — pages 1–2 (login, register) delivered; home, wallet, profile pending.

## Brand personality & voice

- Warm, friendly, trustworthy marketplace tone; fully Bengali-facing UI (labels, buttons, validation/error messages in Bengali).
- Native-app feel for PWA installed on phones.

## Visual design & UX direction

- Mobile-first layout; white background with warm orange (#F97316) primary.
- shadcn/ui components (Button, Input, Card, Dialog, Toast) with lucide-react icons.
- Bottom tab bar (Home, Wallet, Profile) on A/B home pages.
- Register uses a visual Group A / Group B role selector; PIN fields include show/hide toggle; inline Bengali error messages; spinner loading states.
- Bengali web font; PWA theming (orange theme color, manifest, service worker, Add to Home Screen).

## Decisions, constraints & rationale

- Stack: Next.js 14 App Router, TypeScript, Tailwind, shadcn/ui, @supabase/supabase-js.
- Auth without OTP: phone-as-email trick — `${phone}@kothabolar.app` internally; phone + 6-digit PIN login; phone/role/nickname in user_metadata.
- PIN-as-password fix (latest): Supabase rejected simple PINs (e.g. 123456) as weak passwords. Now the phone + PIN are combined and hashed into a strong unique password client-side before sending to Supabase; same transformation at login so PINs match. UX unchanged — user still types only a 6-digit PIN.
- Breaking note: accounts registered before this fix store the raw PIN and can no longer log in; users must re-register.
- DB trigger auto-creates profile, wallet, presence rows at signup.
- Validation: phone = 11 digits starting with 01; PIN = 6 digits.
- Connected Supabase project was empty; full schema (profiles, wallets, transactions, coin_packages, call_requests, calls, payout_requests, reports, presence) created with RLS and 4 seeded coin packages; tables queried, never recreated by app code.
- Wallet payments are manual for now (bKash number + transaction form) — planned.
- Protected routes redirect unauthenticated users to /login; post-auth redirect is role-based (/home/a vs /home/b, currently simple placeholders).

## Open questions & assumptions

- User will supply NEXT_PUBLIC_SUPABASE_URL / ANON_KEY for their own project; schema assumed compatible.
- bKash payment flow is manual — no payment gateway yet.
- Admin panel design and Group B verification flow not yet specified.
- PIN recovery flow undefined (no OTP, no email) — unresolved; hashing makes recovery via stored PIN impossible.
- Remaining pages (/home/a, /home/b, /wallet, /profile) awaiting user's go-ahead.