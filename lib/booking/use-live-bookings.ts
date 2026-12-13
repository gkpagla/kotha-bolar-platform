'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { loadLiveBookingState } from './live-source';
import type { BookingStoreState } from './types';

/** Refresh after mutations and while a booking screen remains visible. */
export function useLiveBookings() {
  const [state, setState] = useState<BookingStoreState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await loadLiveBookingState();
      if (request !== generation.current) return;
      if (result.ok) {
        setState(result.state);
        setError(null);
      } else {
        setState(null);
        setError(result.message);
      }
    } catch {
      if (request !== generation.current) return;
      setState(null);
      setError('বুকিং তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15000);
    const subscription = supabase.auth.onAuthStateChange(() => {
      generation.current++;
      setState(null);
      setLoading(true);
      // Defer database calls until the auth callback releases its lock.
      window.setTimeout(() => void refresh(), 0);
    });
    return () => {
      generation.current++;
      window.clearInterval(timer);
      subscription.data.subscription.unsubscribe();
    };
  }, [refresh]);

  return { state, error, loading, refresh };
}
