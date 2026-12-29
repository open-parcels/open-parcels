# Performance at history-import scale

Target (TODO §2): 10,000 parcels and 5,000 orders, list endpoints under 200 ms p95 on the NAS in a
container capped at 384 MB, memory stable.

## How to reproduce

From a built checkout (`npm run build -w server`), in `server/`, without network access (the seeded
connections are made up; a server that cannot reach a carrier only logs network errors):

```sh
docker run --rm --network none --memory=384m --cpus=2 -e OPENPARCELS_DATA_DIR=/data \
  -v "$PWD/..:/w:ro" -v /some/empty/dir:/data -w /w/server node:26 bash -c '
    node dist/tools/seed-scale.js > /data/seed.json &&
    OPENPARCELS_BENCH_TOKEN=$(node -p "JSON.parse(require(\"fs\").readFileSync(\"/data/seed.json\")).token") \
      node dist/tools/bench-scale.js --runs 40'
```

- `seed-scale` (`--parcels`, `--orders`) refuses a database that holds parcels. It writes, from a
  fixed seed: 5 connections, 5,000 orders (1–4 lines with picture addresses, about 1 in 25 with a
  return), 10,000 parcels over four years (three in four in an order, about 1 % active, older ones
  archived), 4–12 events each (about 80,000; 40 % with a position), 1–2 items each. The database
  is about 56 MB.
- `bench-scale` starts `dist/main.js`, asks each endpoint `--runs` times in a row after two warm-up
  calls, and prints p50/p95/max and the server's resident memory.

## Results (NAS, 384 MB, 2 CPUs, 2026-11-25)

The NAS was busy (load 7–16) during the runs; p95 moves by ±50 % between runs, p50 much less.

| Endpoint | Before p50 / p95 ms | After p50 / p95 ms | KB |
| --- | --- | --- | --- |
| parcels, first page (100) | 23 / 48 | 26 / 68 | 203 |
| parcels, web UI page (1000; ~100 active) | 34 / 43 | 36 / 71 | 410 |
| parcels + archived, page at offset 5000 | 89 / 119 | 17 / 26 | 204 |
| parcels, status filter | 5 / 6 | 5 / 7 | 21 |
| parcels + archived, carrier filter | 24 / 41 | 19 / 28 | 202 |
| parcels, active (map) | 11 / 14 | 11 / 21 | 91 |
| orders, open (100) | 129 / 263 | 79 / 192 | 101 |
| orders, web UI page (500) | 109 / 209 | 82 / 164 | 101 |
| orders, all, page at offset 2000 | 166 / 381 | 87 / 162 | 178 |
| returns, open | 11 / 14 | 9 / 16 | 3 |
| calendar, six weeks | 39 / 52 | 41 / 56 | 80 |
| status | 4 / 8 | 2 / 5 | 2 |
| sync from the start (one page) | 56 / 84 | 41 / 56 | 228 |
| sync since a cursor | 56 / 105 | 58 / 137 | 220 |

Server memory: 210–225 MB after start, 200–230 MB after all runs (peak 232–239 MB); no growth
over the runs.

### Re-measured with the order list paged in SQL (NAS, 384 MB, 2 CPUs, 2026-11-26)

Same seed and runs, load 5–7. The order list is two to four times faster than the "After" column;
every endpoint stays under 200 ms p95.

| Endpoint | p50 / p95 / max ms | KB |
| --- | --- | --- |
| parcels, first page (100) | 20 / 55 / 73 | 203 |
| parcels, web UI page (1000; ~100 active) | 34 / 52 / 296 | 410 |
| parcels + archived, page at offset 5000 | 17 / 21 / 23 | 204 |
| parcels, status filter | 5 / 7 / 8 | 21 |
| parcels + archived, carrier filter | 19 / 23 / 38 | 202 |
| parcels, active (map) | 11 / 16 / 21 | 91 |
| orders, open (100) | 39 / 48 / 77 | 101 |
| orders, web UI page (500) | 39 / 63 / 87 | 101 |
| orders, all, page at offset 2000 | 48 / 67 / 83 | 178 |
| returns, open | 7 / 8 / 13 | 3 |
| calendar, six weeks | 39 / 71 / 102 | 80 |
| status | 2 / 4 / 5 | 2 |
| sync from the start (one page) | 37 / 57 / 64 | 228 |
| sync since a cursor | 45 / 66 / 79 | 220 |

Server memory: 229 MB after start, 241 MB after all runs (peak 241 MB).

### Re-measured with the parcel list searched, sorted and paged in SQL (NAS, 384 MB, 2 CPUs, 2026-11-26)

Same seed and runs, load 4–5. The web UI's parcel page is now 200 parcels on the way (it was
1000 rows of every parcel); the search, sort and count rows are new. Every endpoint stays under
200 ms p95.

| Endpoint | p50 / p95 / max ms | KB |
| --- | --- | --- |
| parcels, first page (100) | 19 / 29 / 40 | 203 |
| parcels, web UI page (200 on the way) | 9 / 13 / 17 | 91 |
| parcels + archived, search and sort by name (200) | 37 / 52 / 77 | 400 |
| parcels + archived, sort by expected, page at offset 4000 | 62 / 97 / 105 | 397 |
| parcel counts | 33 / 57 / 235 | 1 |
| parcels + archived, page at offset 5000 | 22 / 39 / 45 | 204 |
| parcels, status filter | 6 / 13 / 20 | 21 |
| parcels + archived, carrier filter | 19 / 29 / 32 | 202 |
| parcels, active (map) | 10 / 18 / 22 | 91 |
| orders, open (100) | 46 / 65 / 161 | 101 |
| orders, web UI page (500) | 46 / 77 / 81 | 101 |
| orders, all, page at offset 2000 | 60 / 107 / 113 | 178 |
| returns, open | 9 / 22 / 27 | 3 |
| calendar, six weeks | 44 / 57 / 80 | 80 |
| status | 2 / 2 / 2 | 2 |
| sync from the start (one page) | 37 / 54 / 58 | 228 |
| sync since a cursor | 37 / 44 / 54 | 220 |

Server memory: 247 MB after start, 245 MB after all runs (peak 263 MB).

### 5,000 and 10,000 parcels, with the start-up (NAS, 384 MB, 2 CPUs, 2026-12-29)

`seed-scale --parcels 5000 --orders 2500` and the usual 10,000 / 5,000, 40 runs, load 6–7. The
server code is that of `192c88c`. Every endpoint stays under 200 ms p95. Against 2026-11-26 the
outlier was the calendar: p50 83 ms instead of 44 ms. Since 2026-12-10 it built every linked order
whole, only to see whether it is archived. Reading just the parcels' states instead: p50 38–39 ms
(before: 82–95 ms), p95 50–59 ms (before: 126–161 ms), two runs each, back to back. The rest is close to the earlier numbers or moves within the usual noise.

| Endpoint | 5,000: p50 / p95 / max ms | 10,000: p50 / p95 / max ms |
| --- | --- | --- |
| parcels, first page (100) | 22 / 35 / 77 | 27 / 51 / 53 |
| parcels, web UI page (200) | 11 / 18 / 19 | 14 / 18 / 20 |
| parcels + archived, search and sort by name | 51 / 82 / 94 | 46 / 54 / 66 |
| parcels + archived, sort by expected, page at 4000 | 43 / 69 / 84 | 60 / 101 / 133 |
| parcel counts | 14 / 18 / 19 | 32 / 46 / 56 |
| parcels + archived, page at 5000 | 2 / 4 / 4 | 21 / 22 / 26 |
| parcels, status filter | 6 / 7 / 9 | 5 / 6 / 6 |
| parcels + archived, carrier filter | 24 / 59 / 88 | 23 / 30 / 35 |
| parcels, active (map) | 10 / 14 / 22 | 13 / 16 / 19 |
| orders, open (100) | 27 / 31 / 33 | 56 / 70 / 73 |
| orders, web UI page (500) | 26 / 29 / 33 | 52 / 69 / 101 |
| orders, all, page at 2000 | 43 / 55 / 85 | 55 / 64 / 90 |
| returns, open | 4 / 9 / 10 | 6 / 9 / 12 |
| calendar, six weeks | 40 / 46 / 71 | 83 / 128 / 140 |
| status | 2 / 3 / 4 | 2 / 3 / 3 |
| sync from the start | 30 / 45 / 51 | 39 / 57 / 70 |
| sync since a cursor | 27 / 36 / 52 | 37 / 46 / 52 |

Start-up until ready, three starts each: 1.5–1.6 s with 5,000 parcels (30 MB database), 1.7–2.4 s
with 10,000 (59 MB). Server memory: 155 and 157 MB after start, 217 and 211 MB after all runs
(November: 247 and 245 MB).

### Measured on the Pi (Raspberry Pi 4 Model B, 4 GB, 2 CPUs, 2026-11-28)

Same seed and runs, commit `fbd6d6b` (the `sha-fbd6d6b-arm64` image with the tools built from the
same commit mounted in). The Pi was busy with its other containers (load 3–7). Its kernel has no
memory cgroup, so Docker dropped the 384 MB cap; the server stayed below it anyway. The Pi is
three to four times slower than the NAS. Four endpoints are over the 200 ms p95 the target set
for the NAS (marked); the parcel and order lists people open every day stay under it.

| Endpoint | p50 / p95 / max ms | KB |
| --- | --- | --- |
| parcels, first page (100) | 88 / 153 / 193 | 203 |
| parcels, web UI page (200 on the way) | 45 / 72 / 108 | 91 |
| parcels + archived, search and sort by name (200) | 108 / 136 / 206 | 400 |
| parcels + archived, sort by expected, page at offset 4000 | 219 / **362** / 402 | 397 |
| parcel counts | 98 / **300** / 320 | 1 |
| parcels + archived, page at offset 5000 | 56 / 82 / 104 | 204 |
| parcels, status filter | 26 / 46 / 58 | 21 |
| parcels + archived, carrier filter | 72 / 131 / 197 | 202 |
| parcels, active (map) | 39 / 71 / 94 | 91 |
| orders, open (100) | 158 / **214** / 258 | 101 |
| orders, web UI page (500) | 129 / 176 / 191 | 101 |
| orders, all, page at offset 2000 | 155 / **228** / 245 | 178 |
| returns, open | 24 / 40 / 77 | 3 |
| calendar, six weeks | 124 / 193 / 751 | 80 |
| status | 11 / 24 / 56 | 2 |
| sync from the start (one page) | 102 / 134 / 159 | 228 |
| sync since a cursor | 99 / 137 / 145 | 220 |

Server memory: 271 MB after start, 282 MB after all runs (peak 292 MB).

To repeat it on the Pi, the image alone is not enough: it carries the bundled server without the
`seed-scale` and `bench-scale` tools. Build the server on another machine, copy `server/dist` and
`server/package.json` over, install the production dependencies for arm64 (`npm install
--omit=dev --ignore-scripts`, then copy `better-sqlite3`, `sharp` and `@img` out of the image),
and mount them over `/app/server` in the image with `-w /app/server`. The image has no npm: run
the install on another machine with `--os=linux --cpu=arm64` (the server's `vendor/` next to its
`package.json`), copy `node_modules` over, and replace `better-sqlite3`, `sharp`, `@img` and
`detect-libc` with the image's.

### Pi, before and after the list indexes (Raspberry Pi 4, 2026-12-02)

Both builds back to back on the same Pi (load 2–3, lower than on 2026-11-28), each on a freshly
seeded database. "Before" is `783c2b2`; "after" adds migration 0034 (an expression index for the
expected-date sort, `parcels_expected_desc`, and one for the order list's date, `orders_placed_desc`)
and counts parcels in one grouped query instead of two.

| Endpoint | Before p50 / p95 / max ms | After p50 / p95 / max ms | KB |
| --- | --- | --- | --- |
| parcels, first page (100) | 61 / 92 / 122 | 60 / 110 / 145 | 203 |
| parcels, web UI page (200 on the way) | 28 / 47 / 57 | 28 / 37 / 65 | 91 |
| parcels + archived, search and sort by name (200) | 89 / 121 / 137 | 86 / 111 / 120 | 400 |
| parcels + archived, sort by expected, page at offset 4000 | 151 / 208 / 243 | **74 / 102 / 107** | 397 |
| parcel counts | 81 / 107 / 115 | 76 / 111 / 117 | 1 |
| parcels + archived, page at offset 5000 | 50 / 74 / 112 | 43 / 70 / 99 | 204 |
| parcels, status filter | 13 / 29 / 33 | 26 / 41 / 62 | 21 |
| parcels + archived, carrier filter | 65 / 113 / 142 | 51 / 72 / 91 | 202 |
| parcels, active (map) | 26 / 56 / 63 | 27 / 56 / 104 | 91 |
| orders, open (100) | 106 / 146 / 155 | 114 / 161 / 169 | 101 |
| orders, web UI page (500) | 99 / 121 / 145 | 107 / 137 / 170 | 101 |
| orders, all, page at offset 2000 | 156 / 239 / 282 | **112 / 169 / 188** | 178 |
| returns, open | 23 / 42 / 79 | 21 / 31 / 67 | 3 |
| calendar, six weeks | 105 / 141 / 159 | 122 / 160 / 219 | 80 |
| status | 11 / 18 / 19 | 6 / 8 / 9 | 2 |
| sync from the start (one page) | 93 / 124 / 161 | 94 / 119 / 127 | 228 |
| sync since a cursor | 90 / 118 / 136 | 94 / 156 / 184 | 220 |

Server memory: 272 / 253 MB after start, 301 MB after all runs for both.

The expected-date sort is twice as fast and the deep order page about 30 % faster; both now stay
under 200 ms p95 on the Pi. Parcel counts and the open orders did not change beyond the noise:
on this quieter Pi they were already under 200 ms before (the 300 and 214 ms of 2026-11-28 came
with load 3–7). Every endpoint is under 200 ms p95 on the Pi in this run.

## What changed

- **Visibility check** (`db/visibility.ts`): "shown unless every connection is disabled" was two
  correlated subqueries per parcel or order. It is now "not in the hidden set", a list built once
  per query from the disabled connections (empty when none is disabled). The parcel query no
  longer reads every row to check it.
- **Sort index** `parcels_updated (updated_at desc, id)` (migration 0028): deep pages walk the
  index instead of sorting all parcels.
- **Order list**: sorted by plain string comparison instead of `localeCompare`.
- **Web UI**: the parcel table and the order grid load one server page of 200 rows or cards and a
  "Show more" button; the count reads "200+" while more follow. Chosen over a virtualised table:
  no new dependency, rows stay real table rows for screen readers and the browser's find.
- **Parcel list** (`parcels/list-query.ts`): the Show filter, carrier, search (`q`, every word in
  the tracking number, label, carrier, status, item names or order) and sort (`sort`, one column)
  run in SQL. The default sort still walks `parcels_updated`; other sorts sort the filtered rows
  (97 ms p95 at offset 4000 of all 10,000). `GET /api/v1/parcels/counts` gives the Connections
  page and the carrier filter their numbers in three grouped queries; the map asks only for the
  parcels on the way (`active=true`).

## Left as it is

- The order list now picks its page in SQL (`orders/list-query.ts`): status and archiving are
  derived from the visible parcels in one grouped query, filtered, sorted and paged by the
  database; only the page is built. Not stored: a stored status would have to follow every parcel
  write, connection toggle and the 30-day rule for orders without parcels. A test holds the SQL
  and `order-lifecycle.ts` to the same answers on 300 generated orders. Re-measured on
  2026-11-26 (above): 48–67 ms p95; 176–228 ms on the Pi (2026-11-28).
- The map still loads every parcel on the way (about 100 at this scale, 91 KB): 71 ms p95
  on the Pi (2026-11-28).

## Regression test

`server/test/api/scale.test.ts` seeds the same data in the test run and checks every list endpoint
against a 2 s budget (ten times the NAS figures, so slow machines pass) and the query plans: the
parcel page uses `parcels_updated` without a temporary sort, and visibility is a list subquery.
