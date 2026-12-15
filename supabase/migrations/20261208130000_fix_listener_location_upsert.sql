-- PostgREST upsert writes every submitted column on conflict. Allow a listener
-- to retain their own user_id while updating their rounded location.
-- RLS still limits both old and new rows to the signed-in listener.
GRANT UPDATE(user_id, latitude, longitude, shared_at)
  ON public.listener_work_location TO authenticated;
