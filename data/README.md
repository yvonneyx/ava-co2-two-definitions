# Dataset (downloaded on first run)

This folder is where `npm start` stores the official Our World in Data file
`owid_co2.csv` (Our World in Data catalog version 2026-11-10, about 21 MB).

Do not replace it with another extract. The runner downloads this pinned URL
and checks the SHA-256 digest before querying:

https://catalog.ourworldindata.org/garden/emissions/2026-11-10/owid_co2/owid_co2.csv

The file is not kept in version control. See the demo README for license and citation.
