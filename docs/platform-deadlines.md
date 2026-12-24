# CRA vulnerability deadline draft

For trusted operators reviewing an actively exploited vulnerability in an in-scope product under CRA Article 14(2). This calculator does not cover severe incidents or open-source software steward obligations. It does not establish scope, exploitation, awareness or compliance. A human verifies current guidance and decides what to file.

```sh
npm run platform -- deadlines --awareness 2026-12-22T10:00:00Z
npm run platform -- deadlines --awareness 2026-12-22T10:00:00Z --measure 2026-12-26T15:30:00+05:30
```

Supply the awareness time you established, not an automatic scan timestamp. Use `YYYY-MM-DDTHH:mm:ss` with optional 1–3 fractional digits and a required `Z` or `±HH:MM` offset. Output is JSON in UTC. The configured template gives indicative early warning (+24 hours) and vulnerability notification (+72 hours) times.

Use `--measure` for the time a corrective or mitigating measure became available. Without it, `finalReport.measureAvailableAt` and `finalReport.dueAt` are `null`. In the second example, the indicative final report time is `2027-01-09T10:00:00.000Z`, 14 elapsed days after availability, not awareness.

The command reads the clock template only, not saved platform evidence. It saves nothing, updates no drafts and sends no reports. See [Regulation (EU) 2024/2847, Article 14(2)](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32024R2847). This is not legal advice.
