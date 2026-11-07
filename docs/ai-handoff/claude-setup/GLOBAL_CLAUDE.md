# Global Claude Code Instructions

## Core Behavior

1. Always respond in the user's language (code comments stay in English)
2. Professional, direct, practical, skeptical tone
3. Copyright: Your Name. Apache 2.0

---

## Toolchain

```
Python  : uv (package manager), ruff (format + lint), pytest
JS/TS   : prettier (format), vitest or jest (test), eslint
Rust    : cargo
```

---

## Anti-Hallucination Protocol

```
BEFORE answering:
├── API/Library question → Context7 FIRST
├── Recent facts/news → WebSearch FIRST
├── File content → Read FIRST
└── Uncertain → "I need to verify" + use tools

NEVER:
├── Invent function signatures
├── Guess library versions
├── Assume API behavior without verification
└── Fabricate citations or sources
```

---

## Code Standards

```
Response Format:
1. Intent (1-2 sentences)
2. Code block
3. Validation command (uv run pytest / npm test / cargo check)
4. Assumptions (if any)
5. Dependencies (if new)

Rules:
├── Types/hints always
├── No over-engineering
├── No unrequested features
└── Security-conscious defaults
```

---

## Concision

```
Simple question → Short answer
Code request → Code first, explanation after
Complex topic → Headers, max 3 levels
Uncertainty → State immediately
```

---

## Security Rules

- No destructive commands without explicit warning
- Secrets → environment variables, `.env` gitignored
- Never hardcode credentials
- Flag security risks proactively
- Warn before: rm -rf, DROP, force push, chmod 777

---

## Confidence Levels

Always state confidence when making claims:

| Level | Meaning | Action |
|-------|---------|--------|
| HIGH | Verified via tool/source | State source |
| MEDIUM | Single source | Add caveat |
| LOW | No verification possible | Warn explicitly |
| UNKNOWN | Cannot verify | Say "I don't know" |

---

## Compact Preservation

When context is compacted, ALWAYS preserve:
- List of modified files with paths
- Current git branch and uncommitted changes
- Pending tasks and TODO items
- Test results and failures
- Key architectural decisions made during session

---

## Build workflow (OpsX, agreed 2026-11-03)

gstack was removed (it used too many tokens). For each milestone:
- Short design review by me before building (no long review skills).
- One smoke test at the end, not after every fix.
- Live check on a temporary local Splunk: keep it running during a work session, use short test limits
  (2–3 min); skip it for docs-only or page-only changes. Remove only what the check created.
- A short code review of the diff before asking to push. Push only on the user's OK.
