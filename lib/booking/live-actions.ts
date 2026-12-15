'use client';

import { bookingApi, type RpcResult } from './api';
import { fromEpochMinute } from './rules';
import type { SessionMode, SlotModeOffer } from './types';

export type BookingActionResult = { ok: true; id?: string } | { ok: false; message: string };

function actionResult<T>(result: RpcResult<T>): BookingActionResult {
  if (!result.ok) return result;
  return typeof result.data === 'string' ? { ok: true, id: result.data } : { ok: true };
}

export const liveBookingActions = {
  async createBooking(p: {
    slotId: string;
    startMinute: number;
    durationMinutes: number;
    mode: SessionMode;
    clientRequestId: string;
  }): Promise<BookingActionResult> {
    return actionResult(await bookingApi.createBooking({
      slotId: p.slotId,
      startsAt: fromEpochMinute(p.startMinute),
      durationMinutes: p.durationMinutes,
      mode: p.mode,
      clientRequestId: p.clientRequestId,
    }));
  },
  async createSlot(p: { startAt: string; endAt: string; modeOffer: SlotModeOffer }) {
    return actionResult(await bookingApi.createSlot(p.startAt, p.endAt, p.modeOffer));
  },
  async updateSlot(id: string, p: { startAt: string; endAt: string; modeOffer: SlotModeOffer }) {
    return actionResult(await bookingApi.updateSlot(id, p.startAt, p.endAt, p.modeOffer));
  },
  async setSlotEnabled(id: string, enabled: boolean) {
    return actionResult(await bookingApi.setSlotEnabled(id, enabled));
  },
  async listenerCheckIn(id: string) {
    return actionResult(await bookingApi.listenerCheckIn(id));
  },
  async guestJoin(id: string) {
    return actionResult(await bookingApi.guestJoin(id));
  },
  async markConnected(id: string) {
    return actionResult(await bookingApi.markConnected(id));
  },
  async endSession(id: string) {
    return actionResult(await bookingApi.endSession(id));
  },
  async extendBooking(id: string) {
    return actionResult(await bookingApi.extend(id));
  },
};
