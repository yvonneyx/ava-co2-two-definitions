# The same CO₂ table, two definitions, opposite trends

A tryable [AntV AVA](https://ava.antv.vision) demo you can run locally without signing up and without a model API key.

A no-signup hosted snapshot of the report is at https://yvonneyx.github.io/ava-co2-two-definitions/

It loads Our World in Data’s public CO₂ dataset, runs inspectable DuckDB SQL through AVA’s default Node.js engine, and opens a local page with the charts, tables, and the SQL that produced them.

This is not the official 8-row `sales.csv` sample, and it is not the `retail-semantics` companion used in the published DuckDB article.

## Run it

Requires Node.js 22.13 or later and network access on the first run (to download the dataset, about 21 MB). After that, the file is cached and checked against a pinned SHA-256 digest.

```bash
npm install
npm start
```

Then open http://127.0.0.1:8787/

The first command installs `@antv/ava@4.0.5`. The second downloads the pinned dataset if needed, runs the queries, writes `site/index.html`, and serves that folder. No AVA model key is used: the constructor requires a placeholder `llm.model` value, but this demo only calls `source`, `query`, and `dispose`.

To run the queries and write the report without starting the server:

```bash
npm install
npm run query
```

Then open `site/index.html`.

## What you will see

The page compares two official series from the same file, as defined in the dataset codebook:

- **Territorial / production-based** (`co2`): CO₂ from fossil fuels and industry produced within a place’s borders, million tonnes, excluding land-use change.
- **Consumption-based** (`consumption_co2`): territorial emissions minus emissions embedded in exports plus emissions embedded in imports.

It compares the 2015 and 2024 values (2024 is the latest year in this file with both metrics for the places in the query). That is an endpoint comparison, so the page also plots the yearly path.

Hong Kong and Thailand are the clear first examples: territorial emissions fall while consumption-based emissions rise. The query also finds other places with opposite-signed endpoint changes. Those results are not all drawn on one scale:

- Laos is shown separately, because its territorial change would flatten the other bars.
- The main bar chart includes places where both percentages move by at least 3 points.
- Opposite-sign cases where at least one percentage is under 3 points (including almost-unchanged rows such as Mexico, Lithuania, and South Africa) have their own chart and table, on their own scale.

The 3-point cutoff is a display rule, not a test of significance. The SQL still returns every opposite-sign row that meets the query filters, and those rows stay in tables. The page does not invent a causal story.

## Dataset

| | |
| --- | --- |
| Name | [CO₂ and greenhouse gas emissions dataset](https://catalog.ourworldindata.org/emissions/owid_co2/) |
| Publisher | Our World in Data |
| Version used here | 2026-11-10 (pinned; do not silently switch to “latest”) |
| File | `owid_co2.csv` |
| Pinned URL | https://catalog.ourworldindata.org/garden/emissions/2026-11-10/owid_co2/owid_co2.csv |
| Verified size | 21,119,886 bytes |
| Verified SHA-256 | `17b29f71b22bceff11989d86b89e77e33cf3034e7ed2a2a8a168436e4a99d302` |
| Verified row count | 56,269 data rows, 79 columns (matches the catalog page) |
| Signup | None. The catalog CSV is downloadable and allows cross-origin access. |

Rows without a three-letter `iso_code` (world and regional aggregates) are excluded from the comparison queries.

## License

The demo code in this repository is offered under the MIT License (see `LICENSE`).

Our World in Data collects and republishes the dataset; it is not the original producer. OWID’s own processing is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The licenses of the original sources still apply; check them before any reuse beyond this demo.

The `co2` and `consumption_co2` series used here come from the Global Carbon Budget (2026) of the Global Carbon Project. The underlying fossil CO₂ dataset, *The Global Carbon Project’s fossil CO2 emissions dataset (2026v11)* by Andrew, R. M., & Peters, G. P. (2026), is published on Zenodo under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) at [doi:10.5281/zenodo.23667912](https://doi.org/10.5281/zenodo.23667912).

Cite both Our World in Data and the Global Carbon Project, as OWID requests. The catalog citation line is: “Global Carbon Budget (2026) and other sources – with major processing by Our World in Data.”

## What this is not

- It does not invent a causal story (policy, trade, or energy mix) from the sign of a change.
- Natural-language AVA commands such as `analyze` still need a model key; this demo does not run them.
