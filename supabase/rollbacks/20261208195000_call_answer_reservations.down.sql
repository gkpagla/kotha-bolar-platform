drop trigger if exists guard_call_answer_reservation on public.cash_dispatches;
drop function if exists support_private.guard_call_answer_reservation();
drop function if exists public.cash_confirm_call_answer(uuid,uuid);
drop function if exists public.cash_reserve_call_answer(uuid,uuid,boolean);
drop table if exists support_private.call_answer_reservations;
