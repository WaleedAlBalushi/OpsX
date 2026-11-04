# 2026-11-04 · Every screen shape (design polish)

**Asked:** the whole platform must show well on every shape of screen.

**Measured first:** every page (33 routes) at 390, 768, 1024, 1440 and 1920 px. No page scrolled sideways, but:

| Problem | Where |
|---|---|
| The full sidebar (about 25 links) sat **above** the page on tablets and phones | Every page below about 830 px |
| Area tabs squeezed to one word; the customer picker overlapped them | Top bar below 1024 px |
| Tables scrolled sideways on a phone and hid the Condition column | Every list page |
| Buttons, tabs and selects 28–30 px tall, too small for a finger | Phone and tablet |
| Diagrams drawn 760 px wide in a 709 px column | Topology, Dependency map (desktop) |
| Admin tables outside the shared table wrapper (no scroll, long audit values pushed the table to 1380 px) | Users, Audit log, Platform health |
| A select and a pill wider than their card | Situations, Packages (phone) |

**What changed (web only):**
- `Shell.tsx`: below 1024 px the sidebar is a slide-in menu behind ☰ (closes on a page change, Esc or a tap outside;
  no animation with reduced motion). `useTableLabels` copies each table's column names into its cells.
- `styles.css`: two-row top bar with sideways-scrolling tabs; phone tables as blocks (first cell on top, every other
  value under its column name) for `.flush-table` and `.card.flush` tables; 40 px touch targets; Admin tables scroll
  and wrap long values; `select` and pills never exceed their box.
- Diagrams' minimum width 760 → 620 px, so they fit the desktop column and scroll only on a phone.
- UI guide §2 and §8 updated with these rules.

**Verified:** all 33 pages at 390 (dark and light), 768, 1024, 1440 and 1920 px: no console errors, nothing off
screen, no touch target under 32 px. Only the Topology and Dependency diagrams and the Coverage matrix scroll inside
their own card on a phone (on purpose: shrinking them would make the labels unreadable). Web build and tests pass;
no server change.
