'use client';

import { useEffect, useState } from 'react';
import { bookingActions as mockActions, useBookingStore as useMockStore } from './mock-store';
import { resolveDataSource } from './live-source';
import { useLiveBookings } from './use-live-bookings';
import { liveBookingActions } from './live-actions';
import { bookingApi } from './api';
import { toEpochMinute } from './rules';

async function changed<T>(result: Promise<T>): Promise<T> {
  const value = await result;
  window.dispatchEvent(new Event('booking:changed'));
  return value;
}

export const bookingActions = {
  ...mockActions,
  reset: () => {
    if (resolveDataSource() === 'supabase') {
      window.dispatchEvent(new Event('booking:changed'));
      return;
    }
    mockActions.reset();
  },
  setFeatureEnabled: async (enabled: boolean) => resolveDataSource() === 'supabase'
    ? changed(bookingApi.admin.updateSettings({ featureEnabled: enabled })) : mockActions.setFeatureEnabled(enabled),
  setRateCard: async (audio: number, video: number) => resolveDataSource() === 'supabase'
    ? changed(bookingApi.admin.updateSettings({ audioRatePaisa: Math.round(audio * 100), videoRatePaisa: Math.round(video * 100) }))
    : mockActions.setRateCard(audio, video),
  createBooking: async (p: Parameters<typeof mockActions.createBooking>[0] & { clientRequestId?: string }) =>
    resolveDataSource() === 'supabase'
      ? changed(liveBookingActions.createBooking({ ...p, clientRequestId: p.clientRequestId ?? crypto.randomUUID() }))
      : mockActions.createBooking(p),
  extendBooking: async (id: string) => resolveDataSource() === 'supabase'
    ? changed(liveBookingActions.extendBooking(id)) : mockActions.extendBooking(id),
  listenerCheckIn: async (id: string) => resolveDataSource() === 'supabase'
    ? changed(liveBookingActions.listenerCheckIn(id)) : mockActions.listenerCheckIn(id),
  updateSlot: async (...args: Parameters<typeof mockActions.updateSlot>) => resolveDataSource() === 'supabase'
    ? changed(liveBookingActions.updateSlot(args[0], args[1])) : mockActions.updateSlot(...args),
  setSlotEnabled: async (id: string, enabled: boolean) => resolveDataSource() === 'supabase'
    ? changed(liveBookingActions.setSlotEnabled(id, enabled)) : mockActions.setSlotEnabled(id, enabled),
  createSlots: async (...args: Parameters<typeof mockActions.createSlots>) => {
    if (resolveDataSource() !== 'supabase') return mockActions.createSlots(...args);
    for (const draft of args[1]) {
      const result = await changed(liveBookingActions.createSlot(draft));
      if (!result.ok) return result;
    }
    return { ok: true as const };
  },
  adminCancelBooking: async (...args: Parameters<typeof mockActions.adminCancelBooking>) => resolveDataSource() === 'supabase'
    ? changed(bookingApi.admin.cancel(args[0], args[1])) : mockActions.adminCancelBooking(...args),
};

export function useBookingStore() {
  const live = resolveDataSource() === 'supabase';
  const mock = useMockStore({ disabled: live });
  const remote = useLiveBookings(live);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);
  if (!live) return mock;
  return {
    state: remote.state,
    status: remote.loading ? 'loading' as const : remote.error ? 'error' as const : 'ready' as const,
    error: remote.error,
    now,
    nowMinute: toEpochMinute(now),
    retry: () => void remote.refresh(),
    actions: bookingActions,
  };
}
