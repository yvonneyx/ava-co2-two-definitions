SELECT
  COUNT(*) AS row_count,
  COUNT(DISTINCT country) AS entity_count,
  MIN(year) AS year_min,
  MAX(year) AS year_max,
  COUNT(*) FILTER (
    WHERE co2 IS NOT NULL AND consumption_co2 IS NOT NULL
  ) AS rows_with_both_metrics,
  COUNT(DISTINCT country) FILTER (
    WHERE length(trim(iso_code)) = 3
      AND year = 2015
      AND co2 IS NOT NULL
      AND consumption_co2 IS NOT NULL
  ) AS countries_with_both_metrics_2015,
  COUNT(DISTINCT country) FILTER (
    WHERE length(trim(iso_code)) = 3
      AND year = 2024
      AND co2 IS NOT NULL
      AND consumption_co2 IS NOT NULL
  ) AS countries_with_both_metrics_2024
FROM data;
