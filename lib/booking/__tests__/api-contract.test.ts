import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

import { BOOKING_RPC_ERRORS, bookingErrorText } from '../api';

const sql = readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/20261213120100_add_booking_slot_functions.sql'),
  'utf8',
);

describe('booking RPC contract', () => {
  it('has Bangla text for every error code raised by the SQL functions', () => {
    const raised = Array.from(sql.matchAll(/RAISE EXCEPTION '([A-Z_]+)'/g)).map((m) => m[1]);
    const missing = Array.from(new Set(raised)).filter((code) => !BOOKING_RPC_ERRORS[code]);
    expect(missing).toEqual([]);
  });

  it('maps Postgres messages to Bangla', () => {
    expect(bookingErrorText('SLOT_TAKEN')).toContain('বুক');
    expect(bookingErrorText('something odd')).toContain('সমস্যা');
    expect(bookingErrorText(null)).toContain('সমস্যা');
  });

  it('never redefines existing live RPCs', () => {
    for (const fn of ['request_call', 'respond_call', 'finish_call', 'cancel_call_request', 'approve_topup', 'request_payout', 'is_admin']) {
      expect(sql).not.toMatch(new RegExp(`FUNCTION public\\.${fn}\\(`));
    }
    const schema = readFileSync(
      path.resolve(__dirname, '../../../supabase/migrations/20261213120000_add_booking_slots_schema.sql'),
      'utf8',
    );
    expect(schema).not.toMatch(/ALTER TABLE public\.(wallets|transactions|calls|call_requests|profiles)/);
    expect(schema).not.toMatch(/DROP TABLE/);
  });
});
