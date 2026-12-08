-- Rollback: DROP POLICY cash_dispatch_admin_report ON public.cash_dispatches;
CREATE POLICY cash_dispatch_admin_report ON public.cash_dispatches
FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
