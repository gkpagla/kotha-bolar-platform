/*
# Top-up live chat

1. Plain-English summary
   Adds a live chat attached to each coin-purchase (top-up) request so the
   buyer and the admin can talk about the payment before the admin approves
   and the coins are added from the admin panel.

2. New tables
   - `public.topup_messages` — one row per chat message:
     `topup_id` (which top-up request), `sender_id` (who wrote), `body`
     (message text), `created_at`.

3. Security
   - RLS enabled. Read/write rules: the top-up request's owner may read all
     messages on their request but may only send messages with their own
     sender_id; the admin (profiles.role='admin') may read and send on any
     request. A helper check keeps senders honest.
   - Admin also gains SELECT on `topup_requests` itself (previously only the
     owner could see their own requests — the admin panel needs to read them).
   - Grants: authenticated SELECT + INSERT (column-restricted) on
     topup_messages.

4. Realtime
   - `topup_messages` is added to the supabase_realtime publication so both
     sides see new messages instantly.

5. Important notes
   - No existing tables are modified except adding the admin SELECT policy on
     topup_requests.
*/

CREATE TABLE IF NOT EXISTS public.topup_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topup_id uuid NOT NULL REFERENCES public.topup_requests(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(TRIM(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_topup_messages_topup
  ON public.topup_messages (topup_id, created_at);

ALTER TABLE public.topup_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "topup_messages_select_parties" ON public.topup_messages;
CREATE POLICY "topup_messages_select_parties" ON public.topup_messages
FOR SELECT TO authenticated
USING (
  auth.uid() = sender_id
  OR public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.topup_requests t
    WHERE t.id = topup_id AND t.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "topup_messages_insert_parties" ON public.topup_messages;
CREATE POLICY "topup_messages_insert_parties" ON public.topup_messages
FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = sender_id
  AND (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.topup_requests t
      WHERE t.id = topup_id AND t.user_id = auth.uid()
    )
  )
);

GRANT SELECT, INSERT (topup_id, sender_id, body) ON public.topup_messages TO authenticated;

DROP POLICY IF EXISTS "topup_requests_select_admin" ON public.topup_requests;
CREATE POLICY "topup_requests_select_admin" ON public.topup_requests
FOR SELECT TO authenticated
USING (public.is_admin());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename = 'topup_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.topup_messages;
  END IF;
END $$;