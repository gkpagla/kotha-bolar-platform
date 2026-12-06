'use client';

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl) &&
  supabaseAnonKey.length > 20;

// Keep the app renderable before credentials are added in Vercel/Bolt.
// Auth pages check isSupabaseConfigured before making any network request.
export const supabase = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? supabaseAnonKey : 'placeholder-anon-key-not-configured',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  },
);

/** Converts an 11-digit BD phone into the internal pseudo-email for auth. */
export function phoneToEmail(phone: string): string {
  return `${phone}@kothabolar.app`;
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
