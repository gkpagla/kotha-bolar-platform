import { supabase } from '@/lib/supabase';

/**
 * Data layer for /history.
 * - Browser client + RLS only (no service-role key anywhere).
 * - Every query is ALSO filtered by the signed-in user's id, because
 *   cash_dispatch_parties lets a listener read the same rows as the caller.
 * - 100 paisa = BDT 1. Dates are shown and filtered in Asia/Dhaka (UTC+6, no DST).
 * - The balance-affecting source of truth is cash_ledger. cash_requests is only
 *   used for status/timeline and never contributes to any total.
 */

export const PAGE_SIZE = 20;

/* ---------- formatting ---------- */

const bnNumber = new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 });
const bnDateTime = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

export const formatCount = (n: number) => bnNumber.format(n);
export const formatMoney = (paisa: number) => `৳${bnNumber.format(Math.abs(paisa) / 100)}`;
export const formatDateTime = (iso: string) => bnDateTime.format(new Date(iso));

export function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${formatCount(s)} সেকেন্ড`;
  return s === 0 ? `${formatCount(m)} মিনিট` : `${formatCount(m)} মিনিট ${formatCount(s)} সেকেন্ড`;
}

/* ---------- Dhaka date filter ---------- */

export type DateRange = { from: string; to: string }; // 'YYYY-MM-DD' in Dhaka time, '' = open-ended

export function dhakaBounds({ from, to }: DateRange) {
  const start = from ? new Date(`${from}T00:00:00+06:00`) : null;
  const endDay = to ? new Date(`${to}T00:00:00+06:00`) : null;
  const end = endDay ? new Date(endDay.getTime() + 86_400_000) : null; // exclusive
  return {
    start: start && !Number.isNaN(start.getTime()) ? start.toISOString() : null,
    end: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
  };
}

/* ---------- calls ---------- */

export type CallMediaFilter = 'all' | 'audio' | 'video';
export type CallStatusFilter = 'all' | 'completed' | 'not_connected' | 'pending';
export type CallStatus = 'ringing' | 'live' | 'completed' | 'not_connected';

// Deliberately excludes listener_id, listener_paisa and customer_paisa (a rate, not the charge).
const CALL_COLS = 'id,media,state,expires_at,accepted_at,media_at,free_seconds,stop_at,paid_seconds,closed_at';

type CallRow = {
  id: string; media: string; state: 'ringing' | 'connected' | 'closed';
  expires_at: string; accepted_at: string | null; media_at: string | null;
  free_seconds: number | null; stop_at: string | null; paid_seconds: number | null; closed_at: string | null;
};

export type CallItem = {
  id: string;
  media: string;
  status: CallStatus;
  /** media_at when connected; otherwise accepted_at; otherwise ~request time (expires_at - 30s default). */
  at: string;
  connectedSeconds: number | null;   // null = no duration to show
  freeAllocated: number;             // free_seconds allocated to this call
  freeUsed: number | null;           // min(elapsed, free_seconds)
  paidSeconds: number | null;
  /** Actual ledger charge in paisa (positive number). null = not settled yet. */
  chargePaisa: number | null;
};

function micros(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? '';
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

/** greatest(0, floor(epoch(least(closed_at, stop_at) - media_at))); nullable stop_at is ignored like Postgres least(). */
function elapsedSeconds(c: CallRow) {
  if (c.state !== 'closed' || !c.media_at || !c.closed_at) return null;
  const closed = micros(c.closed_at);
  const end = c.stop_at ? Math.min(micros(c.stop_at), closed) : closed;
  const s = Math.floor((end - micros(c.media_at)) / 1_000_000);
  return Number.isFinite(s) ? Math.max(0, s) : null;
}

function statusOf(c: CallRow): CallStatus {
  if (c.state === 'ringing') return 'ringing';
  if (c.state === 'connected') return 'live';
  return c.media_at ? 'completed' : 'not_connected';
}

export async function fetchCalls(
  userId: string,
  f: { media: CallMediaFilter; status: CallStatusFilter; range: DateRange },
  cursor?: string,
) {
  let q = supabase.from('cash_dispatches').select(CALL_COLS).eq('caller_id', userId);
  if (f.media !== 'all') q = q.eq('media', f.media);
  if (f.status === 'completed') q = q.eq('state', 'closed').not('media_at', 'is', null);
  if (f.status === 'not_connected') q = q.eq('state', 'closed').is('media_at', null);
  if (f.status === 'pending') q = q.in('state', ['ringing', 'connected']);
  const { start, end } = dhakaBounds(f.range);
  if (start) q = q.gte('expires_at', start);
  if (end) q = q.lt('expires_at', end);
  if (cursor) q = q.lt('expires_at', cursor);
  // cash_dispatches has no created_at; expires_at (default now()+30s) is monotonic with creation.
  const { data, error } = await q.order('expires_at', { ascending: false }).limit(PAGE_SIZE + 1);
  if (error) throw error;

  const rows = (data ?? []) as CallRow[];
  const hasMore = rows.length > PAGE_SIZE;
  const page = rows.slice(0, PAGE_SIZE);

  // Real charge = cash_ledger kind 'charge', source = dispatch id, same user. Stored negative.
  const charges = new Map<string, number>();
  if (page.length) {
    const res = await supabase.from('cash_ledger').select('source,paisa')
      .eq('user_id', userId).eq('kind', 'charge').in('source', page.map((c) => c.id));
    if (res.error) throw res.error;
    for (const r of res.data ?? []) charges.set(r.source as string, Math.abs(Number(r.paisa)));
  }

  const items: CallItem[] = page.map((c) => {
    const status = statusOf(c);
    const elapsed = elapsedSeconds(c);
    const allocated = c.free_seconds ?? 0;
    const settled = status === 'completed' || status === 'not_connected';
    return {
      id: c.id,
      media: c.media,
      status,
      at: c.media_at ?? c.accepted_at ?? new Date(Date.parse(c.expires_at) - 30_000).toISOString(),
      connectedSeconds: elapsed,
      freeAllocated: allocated,
      freeUsed: elapsed === null ? null : Math.min(elapsed, allocated),
      paidSeconds: status === 'completed' ? c.paid_seconds : null,
      chargePaisa: settled ? (charges.get(c.id) ?? 0) : null,
    };
  });

  return { items, hasMore, nextCursor: page.length ? (page[page.length - 1].expires_at as string) : undefined };
}

/* ---------- wallet ---------- */

export type LedgerKind = 'deposit' | 'charge' | 'refund' | 'adjustment' | 'bonus';
export type WalletFilter = 'all' | 'deposit' | 'charge' | 'refund' | 'adjustment';
export type RequestStatus = 'pending' | 'approved' | 'paid' | 'rejected';

const GROUP_A_KINDS: LedgerKind[] = ['deposit', 'charge', 'refund', 'adjustment', 'bonus'];
const kindsFor = (f: WalletFilter): LedgerKind[] =>
  f === 'all' ? GROUP_A_KINDS : f === 'adjustment' ? ['adjustment', 'bonus'] : [f];

export type LedgerEntry = { id: number; kind: LedgerKind; paisa: number; source: string; note: string; created_at: string };
// account / method / ref (payment identifiers) are intentionally not selected.
export type DepositRequest = { id: string; paisa: number; status: RequestStatus; created_at: string; reviewed_at: string | null };

export async function fetchLedgerPage(userId: string, filter: WalletFilter, range: DateRange, beforeId?: number) {
  let q = supabase.from('cash_ledger').select('id,kind,paisa,source,note,created_at')
    .eq('user_id', userId).in('kind', kindsFor(filter));
  const { start, end } = dhakaBounds(range);
  if (start) q = q.gte('created_at', start);
  if (end) q = q.lt('created_at', end);
  if (beforeId !== undefined) q = q.lt('id', beforeId);
  const { data, error } = await q.order('id', { ascending: false }).limit(PAGE_SIZE + 1);
  if (error) throw error;
  const rows = (data ?? []).map((r) => ({ ...r, paisa: Number(r.paisa) })) as LedgerEntry[];
  return { entries: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}

/** Deposit requests (status/timeline only) + the set of requests that already have a ledger deposit. */
export async function fetchDepositState(userId: string) {
  const [reqs, credits] = await Promise.all([
    supabase.from('cash_requests').select('id,paisa,status,created_at,reviewed_at')
      .eq('user_id', userId).eq('kind', 'deposit').order('created_at', { ascending: false }).limit(1000),
    supabase.from('cash_ledger').select('source').eq('user_id', userId).eq('kind', 'deposit').limit(1000),
  ]);
  if (reqs.error) throw reqs.error;
  if (credits.error) throw credits.error;
  return {
    requests: (reqs.data ?? []).map((r) => ({ ...r, paisa: Number(r.paisa) })) as DepositRequest[],
    credited: new Set((credits.data ?? []).map((r) => r.source as string)),
  };
}

/** All-time totals computed from the ledger ONLY, so a request and its ledger entry are never both counted. */
export async function fetchLedgerTotals(userId: string) {
  const totals: Record<LedgerKind, number> = { deposit: 0, charge: 0, refund: 0, adjustment: 0, bonus: 0 };
  for (let page = 0; page < 20; page++) {
    const { data, error } = await supabase.from('cash_ledger').select('kind,paisa')
      .eq('user_id', userId).in('kind', GROUP_A_KINDS).order('id').range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    for (const r of data ?? []) totals[r.kind as LedgerKind] += Number(r.paisa);
    if (!data || data.length < 1000) break;
  }
  return totals;
}
