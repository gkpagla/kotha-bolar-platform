/*
 * Privacy hardening: authenticated users may read public profile fields,
 * but phone numbers must never be exposed through the client API.
 */
REVOKE SELECT ON TABLE public.profiles FROM authenticated;
GRANT SELECT (
  id,
  nickname,
  role,
  language,
  avatar_url,
  is_verified,
  created_at
) ON TABLE public.profiles TO authenticated;
