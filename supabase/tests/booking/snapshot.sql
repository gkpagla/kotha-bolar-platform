-- Fingerprint of every pre-existing function, table, policy and trigger.
SELECT md5(string_agg(def, E'\n' ORDER BY def)) FROM (
  SELECT 'fn:' || p.proname || ':' || md5(pg_get_functiondef(p.oid)) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname NOT LIKE '%book%' AND p.prokind = 'f'
      AND p.proname NOT LIKE 'gbt%' AND p.proname NOT LIKE 'gbtreekey%' AND p.proname NOT LIKE 'int%_dist'
      AND p.proname NOT IN (SELECT proname FROM pg_proc pp JOIN pg_depend d ON d.objid = pp.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'col:' || table_name || '.' || column_name || ':' || data_type || ':' || coalesce(column_default, '')
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name NOT LIKE 'booking%'
  UNION ALL
  SELECT 'pol:' || tablename || ':' || policyname || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '')
    FROM pg_policies WHERE schemaname = 'public' AND tablename NOT LIKE 'booking%'
  UNION ALL
  SELECT 'con:' || conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid)
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid::regclass::text NOT LIKE '%booking%'
  UNION ALL
  SELECT 'trg:' || tgrelid::regclass::text || ':' || tgname FROM pg_trigger
    WHERE NOT tgisinternal AND tgrelid::regclass::text NOT LIKE '%booking%'
) s;
