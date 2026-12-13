# AI Handoff Checkpoint

Resume from (in order): `TASKS/current-task.md`, `TASKS/booking-slots-v1-decisions.md`, this file, latest commit on `feature/booking-slots-v1`. Then `TASKS/next-task.md`.
Decisions: never implement a WAITING_FOR_OWNER item; record the owner's exact answer + commit it before implementing.

Rules: web repo only; separate branch; no secrets/.env; no production DB changes; no merge to main; no deploy without approval. Read only targeted files, never lockfiles.

Commands:
- `npm ci` then `npm run typecheck`, `npm test`, `npm run test:db` (needs local Postgres 16: `pg_ctlcluster 16 main start`), `npx next build`.
- Preview: `npm run dev` → `/home/a/booking?preview=1`, `/home/b/booking-slots?preview=1`, `/admin/bookings?preview=1`.

Last checkpoint: see `git log -1`. Push status: branch is on origin; push normally.

Owner reply rule: chat reply = git references only (commit SHA, file path, decision titles). Questions, details and results go in the git task files, never in chat.
