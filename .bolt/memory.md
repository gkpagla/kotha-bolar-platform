# Project memory

## Product intent & audience

- "Kotha Bolar Platform" (কথা বলার প্ল্যাটফর্ম): mobile-first PWA, two-sided real-time voice/video call marketplace.
- Group A (দল এ) pays coins to talk; Group B (দল বি) are verified listeners earning coins; Admin manages users, payouts, reports.
- Coin economy: 10 coins/min, 50/50 listener/platform split; 1 free minute/day per A account.
- Bengali-speaking audience; all UI text in Unicode Bangla (not transliteration).
- Admin panel at `/admin` with coin-purchase approvals, payout processing, reports list, and user list (role/balance/verification status).

## Brand personality & voice

- Warm, friendly, trustworthy marketplace tone; fully Bengali-facing UI (labels, buttons, validation/error messages in Bengali).
- Native-app feel for PWA installed on phones.

## Visual design & UX direction

- Mobile-first layout; white background with warm orange (#F97316) primary.
- shadcn/ui components (Button, Input, Card, Dialog, Toast) with lucide-react icons.
- Bottom tab bar (Home, Wallet, Profile) on A/B dashboards.
- Register uses visual Group A / Group B role selector; PIN fields include show/hide toggle; inline Bengali error messages; spinner loading states.
- Admin panel: Bengali sections with tick/cross approve-reject pattern; each coin request expandable to a live chat thread with the user.
- Payment flow UX: after package selection and "পেমেন্ট জানান", a live chat box opens immediately so the user can describe payment details; pending requests list shows chat box under each request.
- Bengali web font; PWA theming (orange theme color, manifest, service worker, Add to Home Screen).

## Decisions, constraints & rationale

- Stack: Next.js 14 App Router, TypeScript, Tailwind, shadcn/ui, @supabase/supabase-js.
- Auth without OTP: phone-as-email trick — `${phone}@kothabolar.app`; phone + 6-digit PIN login; PIN hashed client-side into strong password before sending to Supabase. Pre-fix accounts must re-register.
- DB trigger auto-creates profile, wallet, presence rows at signup.
- Validation: phone = 11 digits starting 01; PIN = 6 digits.
- Full schema in Supabase (profiles, wallets, transactions, coin_packages, call_requests, calls, payout_requests, reports, presence, call_signals, daily free-minutes) with RLS; app queries tables/RPCs, never recreates them.
- Manual payment flow (user decision): no payment gateway; user selects package, sends money via bKash/Nagad, submits request, then discusses details with admin via **real-time live chat attached to each coin request** (chat table added to DB). Admin confirms payment in chat, then approves (adds coins) or rejects. RLS: users see only their own request chats; admins see all. Chat works on both Wallet and Admin pages via shared component.
- Calling infrastructure applied via RPCs (`request_call`, `respond_call`, `finish_call`) with server-side validation; Busy status blocks occupied listeners; real-time WebRTC signaling; phone numbers hidden.
- Admin functions are DB-side secure (caller verified as admin inside each function). First admin must be set manually via Supabase (set `role` to `admin` on own profile row).
- Protected routes redirect unauthenticated users to /login; post-auth redirect is role-based (/home/a vs /home/b).

## Open questions & assumptions

- User supplies NEXT_PUBLIC_SUPABASE_URL / ANON_KEY; schema assumed compatible.
- Real call testing not yet done — two separate browsers needed; actual voice/video connection unverified in production.
- Remaining roadmap: Notification system (incoming-call alerts) → Security (block, report, fraud protection, privacy) → Final testing & launch. Awaiting user go-ahead for next step.
- Group B verification flow design not yet specified.
- PIN recovery flow undefined (no OTP/email; hashing makes stored-PIN recovery impossible).
- Payout requests: whether live chat should also apply to payouts (currently only coin requests) is undecided.