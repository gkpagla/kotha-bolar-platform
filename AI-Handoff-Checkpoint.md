# AI Handoff Checkpoint

Resume from: `TASKS/current-task.md`, `TASKS/next-task.md`, latest commit on `feature/booking-slots-v1`.

Rules: web repo only; separate branch; no secrets/.env; no production DB changes; no merge to main; no deploy without approval. Read only targeted files, never lockfiles.

Commands:
- `npm ci` then `npm run typecheck`, `npm test`, `npm run test:db` (needs local Postgres 16: `pg_ctlcluster 16 main start`), `npx next build`.
- Preview: `npm run dev` → `/home/a/booking?preview=1`, `/home/b/booking-slots?preview=1`, `/admin/bookings?preview=1`.

Last checkpoint: see `git log -1`. Push status: blocked (B1) unless current-task.md says otherwise.
