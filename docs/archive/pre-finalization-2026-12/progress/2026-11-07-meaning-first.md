# Meaning-first UX pass (2026-11-07)

See `docs/UX_REVIEW.md` (second pass) and `docs/INFORMATION_ARCHITECTURE.md`.

- Server wording: no claim that a health warning cannot affect data. "Not observed" instead of "Ruled out".
- API: environment cards get CPU, memory and fullest disk. History returns interruptions. Investigation evidence returns
  the checks that verified recovery. The server page reads Splunk in parallel.
- Web: `meaning.ts`, `Term`, `SummaryCards`, `Finding`, `RankBars`; new Telemetry Flow view; Coverage tab folded into
  Blind Spots; customer tabs are summaries.
- Tests: 294 server, 13 web.
