CREATE TABLE support_private.agora_configs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  app_id text CHECK (app_id ~ '^[a-f0-9]{32}$'),
  encrypted_certificate text CHECK (length(encrypted_certificate) BETWEEN 40 AND 256),
  activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  activated_by uuid NOT NULL,
  CHECK ((app_id IS NULL) = (encrypted_certificate IS NULL))
);

CREATE TABLE support_private.call_media_provider (
  call_id uuid PRIMARY KEY REFERENCES public.calls(id),
  agora_config_id bigint REFERENCES support_private.agora_configs(id)
);

CREATE FUNCTION public.admin_agora_settings(p_app_id text DEFAULT NULL, p_encrypted text DEFAULT NULL, p_disable boolean DEFAULT false)
RETURNS TABLE(app_id text, activated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_disable THEN
    INSERT INTO support_private.agora_configs(app_id, encrypted_certificate, activated_by)
      VALUES (NULL, NULL, auth.uid());
  ELSIF p_app_id IS NOT NULL THEN
    INSERT INTO support_private.agora_configs(app_id, encrypted_certificate, activated_by)
      VALUES (p_app_id, p_encrypted, auth.uid());
  END IF;
  RETURN QUERY SELECT c.app_id, c.activated_at FROM support_private.agora_configs c ORDER BY c.id DESC LIMIT 1;
END;
$$;

CREATE FUNCTION public.call_agora_context(p_call uuid)
RETURNS TABLE(app_id text, encrypted_certificate text, participant integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE dispatch public.cash_dispatches%ROWTYPE; actor uuid := auth.uid();
BEGIN
  SELECT * INTO dispatch FROM public.cash_dispatches WHERE call_id = p_call AND state = 'connected' FOR UPDATE;
  IF NOT FOUND OR actor IS NULL OR (actor <> dispatch.caller_id AND actor IS DISTINCT FROM dispatch.listener_id)
    OR support_private.is_blocked(actor) THEN
    RAISE EXCEPTION 'Call access required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO support_private.call_media_provider(call_id, agora_config_id)
    VALUES (p_call, (SELECT id FROM support_private.agora_configs ORDER BY id DESC LIMIT 1))
    ON CONFLICT (call_id) DO NOTHING;
  RETURN QUERY SELECT c.app_id, c.encrypted_certificate, CASE WHEN actor = dispatch.caller_id THEN 1 ELSE 2 END
    FROM support_private.call_media_provider p
    LEFT JOIN support_private.agora_configs c ON c.id = p.agora_config_id WHERE p.call_id = p_call;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_agora_settings(text, text, boolean), public.call_agora_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_agora_settings(text, text, boolean), public.call_agora_context(uuid) TO authenticated;
