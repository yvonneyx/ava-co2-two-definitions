SELECT
  country,
  iso_code,
  year,
  co2 AS territorial_mt,
  consumption_co2 AS consumption_mt
FROM data
WHERE country IN ('Hong Kong', 'Thailand', 'South Korea')
  AND year BETWEEN 2015 AND 2024
ORDER BY country, year;
