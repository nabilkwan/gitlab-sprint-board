# Plan: data sections

Sections that show the board's data in other shapes than columns, so pages other than the home page are useful.
Agreed 2026-12-10. Batch 1 uses data the board already has; batch 2 needs new data.

## Shared foundations

- **One filter for everything.** Data sections use the board columns' "Only if" rules and the same editor. New rules,
  added once for sections and columns alike: milestone is …, due within N days / overdue, in column …,
  has an MR / has no MR, not updated for N days.
- **Search and filters.** Sections follow the page's search and filter bar (search, severity, done, hidden) by default;
  a switch turns that off (for example a counter that should always show the full total).
- **Clicks.** A card or row opens the card panel. A counter or chart bar focuses the board on those cards, or opens a
  list of them on a page without the board.
- **History.** The server records daily counts per column and when each card entered each column, kept 90 days, in its
  own store key (Cloudflare caps a value at 128 KB and the page takes up to 96 KB). It stays on the board's own
  server and is not exported.
- **Time zone.** A site setting in Page settings, saved with the board and exported, defaulting to the browser's. It sets
  the day boundary for snapshots and "today" for due dates (servers run on UTC).
- **Editor.** A new "Data" group in the parts list holds the new sections and the existing Counters, Due soon,
  Review list and Failing pipelines.
- **Phones.** Every section has a phone version: donuts become lists with small bars, tables become compact rows, the
  due timeline becomes buckets, counters wrap two per row. Checked with the 16-size sweep.

## Batch 1: data the board already has

Delivered in this order, one commit each. Every step: tests first, a browser check, normal and busy screenshots in
`docs/screens.md`, then a review of the diff before the commit.

1. **Shared filter and history recording** (with this plan).
2. **Filtered list:** full cards, compact rows (default) or a table with chosen columns; sorted by the board's order
   (default), due date, last updated or severity; 10 items with "Show all (n)"; an empty message you can change.
3. **Counter:** counts cards, MRs or work items matching the filter; optional amber and red thresholds, neutral without.
4. **Charts (right now):** bar or donut, grouped by column, project, severity, milestone or a scoped label prefix
   (`Type::…`). Plain SVG drawn by our own code (no chart library: the page loads no outside scripts); column colours
   where they apply, otherwise a palette checked for light and dark pages; exact counts on hover.
5. **Due timeline:** a strip of days with an Overdue lane on the left and today marked; 7, 14 (default) or 30 days;
   buckets (Overdue / Today / This week / Later) on phones. The Due soon list stays.
6. **Waiting on:** two modes. *I'm waiting on others*: your open MRs by reviewer who hasn't approved, plus unresolved
   threads where you spoke last. *Others are waiting on me*: MRs you review that need you, threads where the other
   person spoke last, and comments addressed to you.
   Grouped by person, longest first, "quiet for 3d" from last activity (GitLab gives no review-requested time).
7. **Pinned card:** up to 5 cards picked by `#iid` / `!iid` with a search picker; shown as full cards. Finished ones
   stay, marked Done; ones no longer on the board show "Not on your board any more" with their link.

## Batch 2: new data

The server fetches this data only when a saved page has a section that needs it.

- **Milestone progress:** pick a milestone from your cards, or "the one due next". GitLab's counts for everyone in it
  (open/closed) and its dates, cached 5 minutes; a progress bar, days left, and your items underneath.
- **Pipelines per project** (first): the latest pipeline on each project's branch (status, age, failing job), for up to
  8 projects (the ones your cards come from by default), cached 2 minutes. Each project uses its default branch, or one
  you name; the same project can be there twice, for two branches. At most 24 branches per board.
- **Activity feed:** GitLab notifications (last 30 days) plus the board's history (moves, done), newest first, filterable
  by kind, 50 at a time.
- **Charts over time:** cards per column (stacked area), finished per week, median days in each column; 14, 30 (default)
  or 90 days; "Collecting data since …" until there is enough history.
- **Page templates:** "Add a page" offers Blank, Insights (counters, a chart by column, the due timeline, waiting on)
  and Reviews.
