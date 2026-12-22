# Supervisor drill, 22 Dec 2026

`node scripts/restart-drill.mjs --speedup 10 --kill-after-s 1200`

Mock replay, real Windows supervisor. This is not the unattended submission run. An earlier drill aborted because it treated an hourly report as completion. The corrected harness checks the delivery checkpoint instead.

Summary for `drill-20261222T135624Z` (UTC):

- 13:56:24 supervisor started. 14:16:25 killed child 34900. The supervisor started attempt 2 at 14:16:30; replacement child 20776 used the same run ID.
- 14:35:33 supervisor exited 0. All ten deliveries completed, including the alias. One resume, nine awareness entries, all 49 pre-kill entries unchanged, 51 distinct step keys with no duplicates.
- 14:35:42 I1–I5 passed and verify-ledger reported 94 valid entries. Elapsed 2358.1 seconds.
