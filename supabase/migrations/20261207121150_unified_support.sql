CREATE SCHEMA IF NOT EXISTS support_private;
REVOKE ALL ON SCHEMA support_private FROM PUBLIC, anon, authenticated;

CREATE TABLE public.support_threads (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  blocked boolean NOT NULL DEFAULT false,
  last_message_at timestamptz
);
CREATE INDEX support_threads_activity ON public.support_threads (last_message_at DESC NULLS LAST, user_id);

CREATE TABLE public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.support_threads(user_id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('message','payment','withdrawal','report')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  source_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_messages_thread ON public.support_messages (user_id, created_at DESC, id DESC);

CREATE TABLE support_private.account_action_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  blocked boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.support_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_threads, public.support_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_threads, public.support_messages TO authenticated;

CREATE POLICY support_threads_read ON public.support_threads FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY support_messages_read ON public.support_messages FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE FUNCTION support_private.is_blocked(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.support_threads WHERE user_id = p_user_id AND blocked);
$$;

CREATE FUNCTION support_private.post(
  p_user_id uuid, p_sender_id uuid, p_kind text, p_body text,
  p_source_key text DEFAULT NULL, p_created_at timestamptz DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  message_time timestamptz := coalesce(p_created_at, clock_timestamp());
BEGIN
  INSERT INTO public.support_threads (user_id, nickname)
    SELECT id, nickname FROM public.profiles WHERE id = p_user_id AND role IN ('a','b')
    ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.support_messages (user_id, sender_id, kind, body, source_key, created_at)
    VALUES (p_user_id, p_sender_id, p_kind, p_body, p_source_key, message_time)
    ON CONFLICT (source_key) DO NOTHING;
  IF FOUND THEN
    UPDATE public.support_threads t
      SET last_message_at = greatest(t.last_message_at, message_time)
      WHERE t.user_id = p_user_id;
  END IF;
END;
$$;

CREATE FUNCTION public.send_support_message(p_user_id uuid, p_body text, p_kind text DEFAULT 'message')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  message_body text := btrim(p_body);
BEGIN
  IF actor IS NULL OR (actor <> p_user_id AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Support access required' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('message','report','withdrawal') OR
     message_body IS NULL OR length(message_body) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid support message';
  END IF;

  INSERT INTO public.support_threads (user_id, nickname)
    SELECT id, nickname FROM public.profiles WHERE id = p_user_id AND role IN ('a','b')
    ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM public.support_threads WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;
  IF actor = p_user_id AND support_private.is_blocked(actor) THEN
    RAISE EXCEPTION 'Account blocked' USING ERRCODE = '42501';
  END IF;
  PERFORM support_private.post(p_user_id, actor, p_kind, message_body);
END;
$$;

CREATE FUNCTION public.admin_set_user_blocked(p_user_id uuid, p_blocked boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_blocked IS NULL THEN RAISE EXCEPTION 'Block status required'; END IF;
  INSERT INTO public.support_threads (user_id, nickname)
    SELECT id, nickname FROM public.profiles WHERE id = p_user_id AND role IN ('a','b')
    ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.support_threads SET blocked = p_blocked
    WHERE user_id = p_user_id AND blocked IS DISTINCT FROM p_blocked;
  IF FOUND THEN
    IF p_blocked THEN
      UPDATE public.presence SET is_online = false WHERE user_id = p_user_id AND is_online;
    END IF;
    INSERT INTO support_private.account_action_log (user_id, actor_id, blocked)
      VALUES (p_user_id, auth.uid(), p_blocked);
  ELSIF NOT EXISTS (SELECT 1 FROM public.support_threads WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'User not found';
  END IF;
END;
$$;

CREATE FUNCTION support_private.guard_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid;
  peer_id uuid;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'call_requests' THEN
      IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('pending', 'accepted') THEN RETURN NEW; END IF;
      owner_id := NEW.caller_id;
      peer_id := NEW.listener_id;
    WHEN 'call_signals' THEN
      owner_id := NEW.sender_id;
      peer_id := NEW.recipient_id;
    WHEN 'reports' THEN owner_id := NEW.reporter_id;
    WHEN 'presence' THEN
      IF NOT NEW.is_online THEN RETURN NEW; END IF;
      owner_id := NEW.user_id;
    WHEN 'topup_messages' THEN owner_id := NEW.sender_id;
    ELSE owner_id := NEW.user_id;
  END CASE;
  IF support_private.is_blocked(owner_id) OR support_private.is_blocked(peer_id) THEN
    RAISE EXCEPTION 'Account blocked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_guard_topups BEFORE INSERT ON public.topup_requests
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_withdrawals BEFORE INSERT ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_reports BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_presence BEFORE INSERT OR UPDATE OF is_online ON public.presence
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_calls BEFORE INSERT OR UPDATE ON public.call_requests
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_signals BEFORE INSERT ON public.call_signals
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();
CREATE TRIGGER support_guard_legacy_chat BEFORE INSERT ON public.topup_messages
  FOR EACH ROW EXECUTE FUNCTION support_private.guard_account();

CREATE FUNCTION support_private.record_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid;
  category text;
  summary text;
  ref text := TG_TABLE_NAME || ':' || NEW.id::text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'topup_requests' THEN
      owner_id := NEW.user_id;
      category := 'payment';
      IF TG_OP = 'UPDATE' THEN
        IF NEW.status = OLD.status OR NEW.status NOT IN ('approved','rejected') THEN RETURN NEW; END IF;
        ref := ref || ':' || NEW.status;
        summary := CASE WHEN NEW.status = 'approved'
          THEN format('পেমেন্ট অনুমোদিত। ওয়ালেটে %s কয়েন যোগ হয়েছে।', NEW.coins)
          ELSE 'পেমেন্ট রিকোয়েস্ট বাতিল হয়েছে।' END;
      ELSE
        summary := format('কয়েন প্যাকেজ: %s · %s কয়েন · ৳%s', coalesce(NEW.package_name, 'কয়েন'), NEW.coins, NEW.amount_bdt);
      END IF;
    WHEN 'payout_requests' THEN
      owner_id := NEW.user_id;
      category := 'withdrawal';
      summary := format('উত্তোলনের রিকোয়েস্ট: %s কয়েন।', NEW.coins);
    WHEN 'reports' THEN
      owner_id := NEW.reporter_id;
      category := 'report';
      summary := left('রিপোর্ট: ' || NEW.reason, 1000);
    WHEN 'topup_messages' THEN
      IF NEW.body LIKE 'প্যাকেজ: % | কয়েন: % | মূল্য: % | রিকোয়েস্ট: %' THEN RETURN NEW; END IF;
      SELECT user_id INTO STRICT owner_id FROM public.topup_requests WHERE id = NEW.topup_id;
      PERFORM support_private.post(owner_id, NEW.sender_id, 'message', NEW.body, ref, NEW.created_at);
      RETURN NEW;
  END CASE;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = owner_id AND role IN ('a','b')) THEN
    PERFORM support_private.post(owner_id, NULL, category, summary, ref,
      CASE WHEN TG_OP = 'INSERT' THEN NEW.created_at ELSE NULL END);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_record_topups AFTER INSERT OR UPDATE OF status ON public.topup_requests
  FOR EACH ROW EXECUTE FUNCTION support_private.record_request();
CREATE TRIGGER support_record_withdrawals AFTER INSERT ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION support_private.record_request();
CREATE TRIGGER support_record_reports AFTER INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION support_private.record_request();
CREATE TRIGGER support_record_legacy_chat AFTER INSERT ON public.topup_messages
  FOR EACH ROW EXECUTE FUNCTION support_private.record_request();

-- Retain and surface earlier requests and messages without rewriting their source rows.
DO $$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT r.user_id, NULL::uuid AS sender_id, 'payment' AS kind,
           format('কয়েন প্যাকেজ: %s · %s কয়েন · ৳%s', coalesce(r.package_name, 'কয়েন'), r.coins, r.amount_bdt) AS body,
           'topup_requests:' || r.id::text AS source_key, r.created_at
      FROM public.topup_requests r
    UNION ALL
    SELECT r.user_id, m.sender_id, 'message', m.body, 'topup_messages:' || m.id::text, m.created_at
      FROM public.topup_messages m JOIN public.topup_requests r ON r.id = m.topup_id
      WHERE m.body NOT LIKE 'প্যাকেজ: % | কয়েন: % | মূল্য: % | রিকোয়েস্ট: %'
    UNION ALL
    SELECT user_id, NULL::uuid, 'withdrawal', format('উত্তোলনের রিকোয়েস্ট: %s কয়েন।', coins),
           'payout_requests:' || id::text, created_at FROM public.payout_requests
    UNION ALL
    SELECT reporter_id, NULL::uuid, 'report', left('রিপোর্ট: ' || reason, 1000),
           'reports:' || id::text, created_at FROM public.reports
    ORDER BY created_at
  LOOP
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = item.user_id AND role IN ('a','b')) THEN
      PERFORM support_private.post(item.user_id,item.sender_id,item.kind,item.body,item.source_key,item.created_at);
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.request_payout(p_coins integer, p_method text, p_account_number text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  request_id uuid;
  account text := btrim(p_account_number);
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = actor AND role = 'b') THEN
    RAISE EXCEPTION 'Listener access required' USING ERRCODE = '42501';
  END IF;
  IF support_private.is_blocked(actor) THEN RAISE EXCEPTION 'Account blocked' USING ERRCODE = '42501'; END IF;
  IF p_coins IS NULL OR p_coins < 100 OR p_method IS NULL OR p_method NOT IN ('bkash','nagad','rocket')
    OR account IS NULL OR account !~ '^[0-9]{6,20}$' THEN RAISE EXCEPTION 'Invalid withdrawal request'; END IF;

  UPDATE public.wallets SET balance = balance - p_coins, updated_at = now()
    WHERE user_id = actor AND balance >= p_coins;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
  INSERT INTO public.payout_requests (user_id, coins, method, account_number)
    VALUES (actor, p_coins, p_method, account) RETURNING id INTO request_id;
  INSERT INTO public.transactions (user_id, amount, type, description)
    VALUES (actor, -p_coins, 'payout', 'উত্তোলনের রিকোয়েস্ট');
  RETURN request_id;
END;
$$;

REVOKE INSERT ON public.payout_requests FROM PUBLIC, anon, authenticated;
REVOKE INSERT (user_id, coins, method, account_number) ON public.payout_requests FROM authenticated;
REVOKE ALL ON FUNCTION public.send_support_message(uuid,text,text), public.admin_set_user_blocked(uuid,boolean),
  public.request_payout(integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_support_message(uuid,text,text), public.admin_set_user_blocked(uuid,boolean),
  public.request_payout(integer,text,text) TO authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.support_threads, public.support_messages;

CREATE TABLE support_private.manual_credit_log (
  request_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  admin_id uuid NOT NULL,
  coins integer NOT NULL CHECK (coins > 0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION public.admin_credit_user(p_user_id uuid,p_coins integer,p_reason text,p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  credit_reason text := btrim(p_reason);
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_coins IS NULL OR p_coins <= 0 OR credit_reason IS NULL
    OR length(credit_reason) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid manual credit'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND role = 'a') THEN
    RAISE EXCEPTION 'Group A user required';
  END IF;

  INSERT INTO support_private.manual_credit_log (request_id,user_id,admin_id,coins,reason)
    VALUES (p_request_id,p_user_id,actor,p_coins,credit_reason) ON CONFLICT (request_id) DO NOTHING;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM support_private.manual_credit_log WHERE request_id=p_request_id
      AND user_id=p_user_id AND admin_id=actor AND coins=p_coins AND reason=credit_reason) THEN RETURN; END IF;
    RAISE EXCEPTION 'Manual credit reference already used';
  END IF;

  UPDATE public.wallets SET balance=balance+p_coins,updated_at=now() WHERE user_id=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wallet not found'; END IF;
  INSERT INTO public.transactions (user_id,amount,type,description)
    VALUES (p_user_id,p_coins,'bonus','অ্যাডমিন কয়েন যোগ: ' || credit_reason);
  PERFORM support_private.post(p_user_id,NULL,'payment',
    format('অ্যাডমিন আপনার ওয়ালেটে %s কয়েন যোগ করেছেন।',p_coins),'manual_credit:' || p_request_id::text);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_credit_user(uuid,integer,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_credit_user(uuid,integer,text,uuid) TO authenticated;
