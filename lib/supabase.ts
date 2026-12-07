'use client';

import { createClient } from '@supabase/supabase-js';

// Supabase publishable keys are designed for use in browser applications.
// Environment variables override these project defaults when configured.
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  'https://vjtiidrjhlscirhwcufa.supabase.co';
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  'sb_publishable_gz4bCajzkBw8QlYd_4zf_A_cG8oUoIK';

export const isSupabaseConfigured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl) &&
  supabaseAnonKey.startsWith('sb_publishable_');

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

/** Converts a local BD mobile number (01XXXXXXXXX) to E.164 for Supabase Phone Auth. */
export function phoneToE164(phone: string): string {
  return `+880${phone.slice(1)}`;
}

/** Converts the user's phone + six-digit PIN into the Supabase password. */
export async function pinToPassword(phone: string, pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`kothabolar:${phone}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const PHONE_REGEX = /^01\d{9}$/;
export const PIN_REGEX = /^\d{6}$/;
