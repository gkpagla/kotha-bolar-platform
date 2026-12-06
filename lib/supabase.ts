'use client';

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});

/** Converts an 11-digit BD phone into the internal pseudo-email for auth. */
export function phoneToEmail(phone: string): string {
  return `${phone}@kothabolar.app`;
}

/**
 * Derives the internal auth password from phone + PIN. Supabase rejects short
 * PINs directly ("pwned" password check), so we send a SHA-256 hash instead —
 * the user still types only their 6-digit PIN.
 */
export async function pinToPassword(phone: string, pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`kothabolar:${phone}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const PHONE_REGEX = /^01\d{9}$/;
export const PIN_REGEX = /^\d{6}$/;
