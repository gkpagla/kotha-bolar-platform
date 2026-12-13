import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { buildLiveState, mapBooking, mapSettings, type BookingRow } from '../live-mappers';
import { resolveDataSource } from '../live-source';

const base: BookingRow = {
  id: 'b1', slot_id: 's1', guest_id: 'g1', listener_id: 'l1',
  starts_at: '2026-12-14T02:00:00.000Z', ends_at: '2026-12-14T02:10:00.000Z',
  duration_minutes: 10, mode: 'audio', status: 'confirmed',
  guest_rate_paisa: 500, listener_rate_paisa: '250.00', fee_paisa: 5000, reserved_paisa: 5000,
  listener_checked_in_at: null, guest_joined_at: null, connected_seconds: null,
  end_reason: null, no_show_party: null, billed_minutes: 0, paid_seconds: 0, refunded_minutes: 0,
  refund_paisa: 0, listener_earning_paisa: 0, platform_revenue_paisa: 0,
  penalty_paisa: 0, penalty_deducted_paisa: 0, penalty_due_paisa: 0,
  settled_at: null, created_at: '2026-12-13T20:00:00.000Z',
};

describe('live mappers', () => {
  it('has no default rate and is OFF when settings are missing (decision 011 interim)', () => {
    expect(mapSettings(null)).toMatchObject({ featureEnabled: false, rateCard: { audioPerMinute: 0, videoPerMinute: 0, listenerSharePercent: 50 } });
  });

  it('converts paisa settings to taka (decision 009)', () => {
    const r = mapSettings({ feature_enabled: true, audio_rate_paisa: 505, video_rate_paisa: 800, listener_share_percent: 50, updated_at: 't' } as never);
    expect(r.rateCard).toMatchObject({ audioPerMinute: 5.05, videoPerMinute: 8 });
  });

  it('maps an unsettled booking with the locked rate', () => {
    const b = mapBooking(base);
    expect(b.lockedRate).toMatchObject({ guestPerMinute: 5, listenerPerMinute: 2.5 });
    expect(b.guestFee).toBe(50);
    expect(b.settlement).toBeNull();
    expect(b.listenerCheckInDelaySeconds).toBeNull();
  });

  it('maps late check-in to seconds (decision 006)', () => {
    expect(mapBooking({ ...base, listener_checked_in_at: '2026-12-14T02:01:30.000Z' }).listenerCheckInDelaySeconds).toBe(90);
  });

  it('maps a listener no-show settlement', () => {
    const b = mapBooking({
      ...base, status: 'no_show', no_show_party: 'listener', settled_at: '2026-12-14T02:06:00.000Z',
      refund_paisa: 5000, penalty_paisa: 500, penalty_deducted_paisa: 300, penalty_due_paisa: 200,
    });
    expect(b.settlement).toMatchObject({ refundAmount: 50, penaltyAmount: 5, penaltyDeducted: 3, dueAmount: 2, platformRevenue: 3 });
  });

  it('does not create a settlement for cancelled bookings', () => {
    expect(mapBooking({ ...base, status: 'cancelled', settled_at: base.starts_at, end_reason: 'admin_cancelled' }).settlement).toBeNull();
  });

  it('attaches only the booking’s own audit rows with Bangla labels', () => {
    const s = buildLiveState({
      settings: null, slots: [], listeners: [], guests: [], dues: [],
      bookings: [base],
      audit: [
        { id: 1, booking_id: 'b1', actor_role: 'guest', action: 'booking_confirmed', details: { fee: 100 }, created_at: base.created_at },
        { id: 2, booking_id: 'other', actor_role: 'system', action: 'settled', details: {}, created_at: base.created_at },
      ],
    });
    expect(s.bookings[0].audit).toHaveLength(1);
    expect(s.bookings[0].audit[0].action).toContain('নিশ্চিত');
    expect(s.bookings[0].audit[0].note).toBe('fee: 100');
  });

  it('defaults the data source to mock', () => {
    expect(resolveDataSource(undefined)).toBe('mock');
    expect(resolveDataSource('anything')).toBe('mock');
    expect(resolveDataSource(' Supabase ')).toBe('supabase');
  });
});

describe('live row contract', () => {
  it('every mapped booking column exists in the bookings table migration', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const schema = readFileSync(
      path.resolve(__dirname, '../../../supabase/migrations/20261213120000_add_booking_slots_schema.sql'),
      'utf8',
    );
    const table = schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS public.bookings'), schema.indexOf('CREATE INDEX IF NOT EXISTS bookings_guest_idx'));
    const missing = Object.keys(base).filter((k) => !new RegExp(`\\n\\s+${k}\\s`).test(table));
    expect(missing).toEqual([]);
  });
});
