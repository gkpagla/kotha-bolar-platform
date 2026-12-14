# Booking web release, 2026-12-14

Use the current Cloudflare cash release trees as the base. Do not deploy the entire integration branch over those trees. Copy lib/booking and components/booking to both. Copy app/api/booking-token and the two home booking routes to user, app/admin/bookings to admin. Add the following Next Link entries after the respective home headers.
      <Link href="/admin/bookings" className="mx-auto my-3 block max-w-md rounded-xl bg-teal-700 px-4 py-3 text-center font-semibold text-white">বুকিং ব্যবস্থাপনা</Link>
      <Link href="/home/a/booking" className="mx-auto my-3 block max-w-md rounded-xl bg-teal-700 px-4 py-3 text-center font-semibold text-white">আগাম সেশন বুক করুন</Link>
      <Link href="/home/b/booking-slots" className="mx-auto my-3 block max-w-md rounded-xl bg-teal-700 px-4 py-3 text-center font-semibold text-white">আমার বুকিং স্লট</Link>

Build each with NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase npm run cf:build. Preserve existing secret bindings. Production versions user 790dabfa-7c36-4253-83eb-c71095b0432d and admin 41f6e6ee-5d45-428b-a30b-0ace67b0134e. Supabase migrations booking_slots_cash_v1 combines schema and functions, booking_jobs_v1 schedules settlement and recovery. Already applied. No replay required.

Public routes and page chunks checked. Two-device calling and real account billing not verified. Other guests' reservations are private under RLS. Overlapping requests are rejected in the database but occupied times may still appear available in Guest UI.
