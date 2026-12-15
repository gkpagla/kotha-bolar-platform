-- Seed the four approved coin packages. Safe to run more than once.
INSERT INTO public.coin_packages (name, coins, price_bdt, sort_order)
SELECT v.name, v.coins, v.price_bdt, v.sort_order
FROM (VALUES
  ('Starter', 100, 100, 1),
  ('Popular', 500, 480, 2),
  ('Value', 1200, 1000, 3),
  ('Premium', 3000, 2200, 4)
) AS v(name, coins, price_bdt, sort_order)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.coin_packages p
  WHERE p.coins = v.coins
    AND p.price_bdt = v.price_bdt
);
