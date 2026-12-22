# How the board looks with a normal amount of work, and with a lot

Screenshots of each view at two levels. **Normal** is a typical sprint for one person. **A lot** is roughly the point
where the page starts to feel crowded. All names, projects and work items are made up.

To make them again after a change: `npm run build && node scripts/screens.js` (it needs `playwright-core`; set
`PLAYWRIGHT_CORE` to its folder if it isn't installed in the project). The script runs the real server and page and
only makes up the board, notification and mention data, so no GitLab is needed.

| | Normal | A lot |
|---|---|---|
| Cards on the board | 11, 2–3 per column | 48, 7–14 per column |
| Urgent | 1 | 6 |
| MRs you review | 2 | 12 |
| Backlog | 3 | 24 |
| Notifications | 7 (3 unread) | 81 (41 unread) |
| Mentions | 3 (1 new) | 28 (12 new) |
| Failing pipelines | 1 | 11 |

Desktop shots are 1600×900, the phone shot 390×844.

## Board with sidebar

The urgent row across the top, the board on the left, notifications and due dates on the right.

| Normal | A lot |
|---|---|
| ![Board, normal](screens/board-normal.png) | ![Board, a lot](screens/board-lots.png) |

## Review dashboard

Counters, the review list, failing pipelines and mentions above the board.

| Normal | A lot |
|---|---|
| ![Dashboard, normal](screens/dashboard-normal.png) | ![Dashboard, a lot](screens/dashboard-lots.png) |

## Notifications

| Normal | A lot |
|---|---|
| ![Notifications, normal](screens/notifications-normal.png) | ![Notifications, a lot](screens/notifications-lots.png) |

## Mentions

| Normal | A lot |
|---|---|
| ![Mentions, normal](screens/mentions-normal.png) | ![Mentions, a lot](screens/mentions-lots.png) |

## Review list

| Normal | A lot |
|---|---|
| ![Review list, normal](screens/review-list-normal.png) | ![Review list, a lot](screens/review-list-lots.png) |

## Backlog

| Normal | A lot |
|---|---|
| ![Backlog, normal](screens/backlog-normal.png) | ![Backlog, a lot](screens/backlog-lots.png) |

## Phone

| Normal | A lot |
|---|---|
| ![Phone, normal](screens/phone-normal.png) | ![Phone, a lot](screens/phone-lots.png) |

## Card lists

Three card lists above the board: work due this week as compact rows (soonest first), the Sprint 12 milestone as a
table, and the cards in Review as full cards. Each shows a few and then "Show all".

| Normal | A lot |
|---|---|
| ![Card lists, normal](screens/lists-normal.png) | ![Card lists, a lot](screens/lists-lots.png) |

On a phone the table turns into one block per card:

| Normal | A lot |
|---|---|
| ![Card lists on a phone, normal](screens/lists-phone-normal.png) | ![Card lists on a phone, a lot](screens/lists-phone-lots.png) |

## Counters

Four counters above the board: open work items of severity 4 or more (amber from 1, red from 4), overdue cards (amber
from 1, red from 3), cards in Review, and open MRs. Clicking one shows only its cards on the board.

| Normal | A lot |
|---|---|
| ![Counters, normal](screens/counters-normal.png) | ![Counters, a lot](screens/counters-lots.png) |

On a phone a row of counters wraps two to a line:

| Normal | A lot |
|---|---|
| ![Counters on a phone, normal](screens/counters-phone-normal.png) | ![Counters on a phone, a lot](screens/counters-phone-lots.png) |

## Charts

Four charts above the board: cards by column (in the columns' own colours), by severity, by milestone, and open MRs by
project. Clicking a bar or slice shows only its cards on the board.

| Normal | A lot |
|---|---|
| ![Charts, normal](screens/charts-normal.png) | ![Charts, a lot](screens/charts-lots.png) |
| ![Charts on a light page, normal](screens/charts-light-normal.png) | ![Charts on a light page, a lot](screens/charts-light-lots.png) |

On a phone a donut becomes its list with small bars:

| Normal | A lot |
|---|---|
| ![Charts on a phone, normal](screens/charts-phone-normal.png) | ![Charts on a phone, a lot](screens/charts-phone-lots.png) |

## Due timeline

Open work items by due date for the next 14 days, with the late ones on the left. Each item has its column's colour, and
a busy day shows four with a button for the rest.

| Normal | A lot |
|---|---|
| ![Due timeline, normal](screens/timeline-normal.png) | ![Due timeline, a lot](screens/timeline-lots.png) |

On a phone, or in a narrow section, the days become four lists:

| Normal | A lot |
|---|---|
| ![Due timeline on a phone, normal](screens/timeline-phone-normal.png) | ![Due timeline on a phone, a lot](screens/timeline-phone-lots.png) |

## Waiting on

On the left, who you are waiting for: reviewers who haven't approved your MRs, and people who haven't answered you in a
thread. On the right, who is waiting for you: reviews, threads and mentions. The longest wait comes first.

| Normal | A lot |
|---|---|
| ![Waiting on, normal](screens/waiting-normal.png) | ![Waiting on, a lot](screens/waiting-lots.png) |
| ![Waiting on, on a phone, normal](screens/waiting-phone-normal.png) | ![Waiting on, on a phone, a lot](screens/waiting-phone-lots.png) |

## Pinned cards

Up to five cards you picked, which the search and filters leave alone. A finished one stays, marked Done, and one that
has left the board keeps its place with a link to GitLab.

| Normal | A lot |
|---|---|
| ![Pinned cards, normal](screens/pinned-normal.png) | ![Pinned cards, a lot](screens/pinned-lots.png) |
| ![Pinned cards on a phone, normal](screens/pinned-phone-normal.png) | ![Pinned cards on a phone, a lot](screens/pinned-phone-lots.png) |

## Pipelines by project

The latest pipeline on each project's branch, the failing ones first with the job that failed. The same project can be
there twice, for two branches.

| Normal | A lot |
|---|---|
| ![Pipelines by project, normal](screens/pipelines-normal.png) | ![Pipelines by project, a lot](screens/pipelines-lots.png) |
| ![Pipelines by project on a phone, normal](screens/pipelines-phone-normal.png) | ![Pipelines by project on a phone, a lot](screens/pipelines-phone-lots.png) |

## Activity

What happened in the last 30 days, by day: comments, reviews, failed pipelines and other GitLab changes, cards that
changed column, and finished work. The buttons show one kind at a time, and the rest loads 50 lines at a time.

| Normal | A lot |
|---|---|
| ![Activity, normal](screens/activity-normal.png) | ![Activity, a lot](screens/activity-lots.png) |
| ![Activity on a phone, normal](screens/activity-phone-normal.png) | ![Activity on a phone, a lot](screens/activity-phone-lots.png) |

## Designs and font size

Two of the 15 ready-made designs, and the largest of the six font sizes (140%). The card panel and the dialogs follow
the font size too.

| Normal | A lot |
|---|---|
| ![Harbor design, normal](screens/design-harbor-normal.png) | ![Harbor design, a lot](screens/design-harbor-lots.png) |
| ![Sand design, normal](screens/design-sand-normal.png) | ![Sand design, a lot](screens/design-sand-lots.png) |
| ![Largest font size, normal](screens/font-size-normal.png) | ![Largest font size, a lot](screens/font-size-lots.png) |
| ![Largest font size on a phone, normal](screens/font-size-phone-normal.png) | ![Largest font size on a phone, a lot](screens/font-size-phone-lots.png) |

## Priority filter

The filter bar can show only the cards with one `P` label, here P1. It lists the labels your cards have, works together
with the search and the other filters, and is remembered in this browser.

| Normal | A lot |
|---|---|
| ![Only P1 cards, normal](screens/priority-normal.png) | ![Only P1 cards, a lot](screens/priority-lots.png) |
| ![Only P1 cards on a phone, normal](screens/priority-phone-normal.png) | ![Only P1 cards on a phone, a lot](screens/priority-phone-lots.png) |

## GitLab isn't answering

While GitLab is down the page keeps the last good board, says how old it is and when the server tries again, and
offers Try now. The Sync button turns amber. The bar goes away by itself once GitLab answers.

| Normal | A lot |
|---|---|
| ![GitLab isn't answering, normal](screens/outage-normal.png) | ![GitLab isn't answering, a lot](screens/outage-lots.png) |
| ![GitLab isn't answering on a phone, normal](screens/outage-phone-normal.png) | ![GitLab isn't answering on a phone, a lot](screens/outage-phone-lots.png) |

## Where "a lot" starts to feel like too much

- **Top bar:** with big counts and badges it no longer fits on one line at 1600 px and wraps to two, pushing the page down.
- **Urgent row:** six cards take about 270 px, and every card stretches to the height of the tallest one, so short cards
  are mostly empty (clearest on the phone).
- **Board:** with both of the above, "Fill the screen" hits its 360 px minimum and each column shows only 2–3 cards.
- **Notifications:** pipeline failures read "Pipeline pipeline failed on …", because the sender is named "Pipeline"
  and the text starts with "pipeline".
- The dialogs (mentions, review list, backlog) and the notification panel scroll inside themselves and stay readable
  at this level.
