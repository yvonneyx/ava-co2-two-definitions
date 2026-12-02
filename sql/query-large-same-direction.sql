WITH endpoints AS (
  SELECT
    country,
    iso_code,
    MAX(CASE WHEN year = 2015 THEN co2 END) AS territorial_2015,
    MAX(CASE WHEN year = 2024 THEN co2 END) AS territorial_2024,
    MAX(CASE WHEN year = 2015 THEN consumption_co2 END) AS consumption_2015,
    MAX(CASE WHEN year = 2024 THEN consumption_co2 END) AS consumption_2024
  FROM data
  WHERE year IN (2015, 2024)
    AND length(trim(iso_code)) = 3
  GROUP BY 1, 2
)
SELECT
  country,
  iso_code,
  territorial_2015,
  territorial_2024,
  100.0 * (territorial_2024 - territorial_2015) / territorial_2015 AS territorial_change_pct,
  consumption_2015,
  consumption_2024,
  100.0 * (consumption_2024 - consumption_2015) / consumption_2015 AS consumption_change_pct
FROM endpoints
WHERE territorial_2015 IS NOT NULL
  AND territorial_2024 IS NOT NULL
  AND consumption_2015 IS NOT NULL
  AND consumption_2024 IS NOT NULL
  AND territorial_2015 >= 50
  AND territorial_2015 > 0
  AND consumption_2015 > 0
  AND (
    (territorial_2024 - territorial_2015 > 0 AND consumption_2024 - consumption_2015 > 0)
    OR (territorial_2024 - territorial_2015 < 0 AND consumption_2024 - consumption_2015 < 0)
  )
ORDER BY territorial_2015 DESC
LIMIT 12;
