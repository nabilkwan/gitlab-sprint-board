# GitLab Sprint Board

A local, read-only sprint board for your GitLab work items and their merge requests. Comments, review threads, pipelines, changed files and notifications in one page, so you don't need a browser tab per MR.

- Cards move through **Haven't started → In progress → Created MR → Review → Approved** on their own, based on branches, reviewers, comments and approvals.
- Click a card to read its work items, MR threads, failed job logs and changed files in place.
- Notifications for replies, mentions, assignments, reviews, approvals and label changes, with sound and desktop alerts, grouped so a burst gives you one alert.
- Live updates through GitLab's own real-time channel, with a cheap change check as a fallback.

It only **reads** GitLab. It never comments, approves, merges, changes labels or marks to-dos done.

> [!WARNING]
> **`server.js` is for personal, local use only. Do not deploy it on a server or expose it to a network** (see [the hub](#several-people-the-hub) for that).
> It has no login: anyone who can reach its port can read everything your GitLab token can read (work items, MRs, CI job logs, uploaded files) and change the board's state. It also doesn't validate the `Host` header yet, so a malicious website could read it through DNS rebinding, even on `localhost`. Use a dedicated token with only the `read_api` scope. See [Security](#security) for details. Provided as-is under the MIT license, without warranty.

- [Requirements](#requirements)
- [Setup](#setup)
- [Daily use](#daily-use)
- [How cards are placed](#how-cards-are-placed)
- [The card panel](#the-card-panel)
- [Notifications](#notifications)
- [How it stays up to date](#how-it-stays-up-to-date)
- [Configuration](#configuration)
- [Files and endpoints](#files-and-endpoints)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Requirements

- **Node.js 22.18+** (the server reads the shared page model in `shared/layout.ts` directly).
- A **GitLab token** with the `read_api` scope, either:
  - in the `GITLAB_TOKEN` environment variable, or
  - from [glab](https://gitlab.com/gitlab-org/cli): `glab auth login --hostname gitlab.example.com` (the board runs `glab config get token`).
- Optional: local clones of your repos, used to spot work-item branches before they're pushed.

Tested against GitLab 19.6. The live channel uses GitLab's internal real-time interface, which can change between versions (see [How it stays up to date](#how-it-stays-up-to-date)).

## Setup

### 1. Install

```bash
git clone https://github.com/nabilkwan/gitlab-sprint-board.git
cd gitlab-sprint-board
npm install                       # RxJS for the server; React, Puck and Vite for the page
cp config.example.json config.json
```

Edit `config.json`: at least `gitlabHost`, `me` (your GitLab username) and `reviewers` (see [Configuration](#configuration)). Then:

```bash
npm start        # builds the page, then prints "Sprint Board running at http://[::1]:4790"
```

The page is a React app in `web/`. `npm start`, `npm run hub` and `npm test` build it into `public/` first; run `npm run build` yourself after changing anything in `web/` while the server keeps running.

Open **http://[::1]:4790** (or http://localhost:4790).

### 2. Run it as a service (optional, Linux/WSL)

`~/.config/systemd/user/sprint-board.service`:

```ini
[Unit]
Description=GitLab Sprint Board
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/gitlab-sprint-board
ExecStart=/usr/bin/env node %h/gitlab-sprint-board/server.js
# With nvm, use the full path instead, e.g. %h/.nvm/versions/node/v22.x.x/bin/node,
# and add that bin folder to PATH so glab and node are found.
Environment=PATH=/usr/local/bin:/usr/bin:/bin
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now sprint-board
loginctl enable-linger "$USER"   # keep it running without an open login shell
```

Logs: `journalctl --user -u sprint-board -f`. After editing `server.js` or `config.json`, restart the service. After changing `web/`, run `npm run build` and reload the browser.

On **WSL**, the board starts once WSL is running (open a WSL window after starting Windows). With WSL's default NAT networking, `::1` and `localhost` are forwarded to Windows. The default address avoids `127.0.0.1`, so that stays free for other local servers.

### 3. Browser (one-time)

- **Desktop notifications, permanently:** some browsers (e.g. Edge) only offer "Allow while visiting the site" in the prompt. For a permanent allow, add the board's address under the browser's notification site settings (Edge: `edge://settings/content/notifications` → Allow → Add → `http://[::1]:4790`).
- **Sleeping tabs:** a sleeping tab gets no notifications. Exclude the board's address from tab sleeping (Edge: `edge://settings/system` → "Never put these sites to sleep").
- **Sound:** browsers allow sound only after you've clicked the page once.

## Several people: the hub

`hub.js` serves a private board to each person from one always-on machine on a private network. The other machines only need a browser.

```bash
cp hub.config.example.json hub.config.json   # set gitlabs: the GitLab servers people may sign in to
node hub.js                                  # http://[::1]:4890, prints a one-time setup code
npm test
```

1. **First machine:** choose "Use the setup code".
2. **Every other machine** asks to join and shows a 6-digit code. A member types that code under **Machines** (two members once three machines are inside).
3. **Sign in** with a GitLab token that has only `read_api` and an expiry date.

Any member can suspend a machine at once; while other members are active, a different one must confirm permanent removal. Locked out? Run `HUB_SETUP=1 node hub.js` on the server for a new setup code.

**Tokens** are encrypted on disk (AES-256-GCM) with a key that only the machine's cookie holds. The plain token is in server memory while that person's board is in use, so whoever controls the running server can still read it.

**Other machines on the network:** the hub refuses a non-loopback `listen.host` without HTTPS. Set `tls` to `{ "cert": "…", "key": "…" }` and `allowedHosts` to the address people type, e.g. `["192.168.1.20:4890"]`. Don't forward the port on your router.

**Public and private keys**, on top of HTTPS:

- The browser seals the token with the server's public key, for that browser only, before sending it.
- Each browser has its own key pair and signs a one-time number to get a 10-minute session, so copied cookies stop working soon after. The private key can't be exported by the page.

These don't protect against someone who controls the server, or who can change the page on its way to the browser.

### Public mode

```bash
cp public.config.example.json public.config.json
HUB_CONFIG=public.config.json node hub.js    # http://[::1]:4891
```

Anyone can sign in, without approval. Sessions, tokens and boards are kept in memory only and wiped 24 hours after sign-in or on a restart. **My board** exports a board to a file that can be imported next time. Signing out or the 24-hour wipe doesn't revoke the token in GitLab.

| Key | Meaning |
|---|---|
| `customGitlab` | Visitors may type another GitLab (public HTTPS names only) |
| `blockedGitlabs` | Domains refused as a typed address, subdomains included |
| `maxVisitors`, `maxWorlds` | Limits on sessions and open boards |
| `proxy` | `true` only behind an HTTPS reverse proxy that adds the visitor's address to `X-Forwarded-For`. Also set `allowedHosts` to the public name. |
| `inviteCode` | When set, people need it to sign in |
| `worldMemoryMb` | Memory for each open board (default 128) |

Each board runs in its own thread with a memory limit: one that hangs or runs out of memory is stopped without affecting the others. To put it on a server, see [deploy/README.md](deploy/README.md).

## Daily use

| Control | What it does |
|---|---|
| **Columns** | Drag a card to override its column (see below). |
| **Click a card** | Opens the side panel with its work items, MRs and MR drafts. |
| **Bell** (`N`) | Notifications, grouped per MR/work item. Sound, desktop and "Send test in 10s" are in the panel. |
| **Mentions** (`M`) | Your GitLab to-dos for @mentions and direct replies. |
| **Backlog** (`B`) | Cards approved more than `backlogDays` ago, finished releases, and cancelled (closed without merging) ones. Search it by title, `#iid`, `!iid`, project, label or status. |
| **Review list** (`L`) | MRs per column with their work item numbers and links; **Copy as list** gives a markdown list. |
| **+ Track** | Add a work item or MR that isn't assigned to you (a link, or `group/project#123` / `group/project!45`). |
| **Sync** (`R`) | Re-read GitLab now; every open tab updates. A green dot means live updates are connected. |
| **Search** (`/`) | Filter by title, `#iid`, `!iid`, project. |
| **Severity / Priority / Sort** | Filter by severity label (5, 4+, 3+, 2+, none) and by priority label (`P0`, `P1`, … as found on your cards, or none); sort by needs-attention, severity, priority or last update. |
| **Done / Hidden** | Show or hide finished cards and cards you hid with **Hide card**. |
| **Esc** | Closes the panel or the bell. |

## How cards are placed

### Statuses

Every card gets one of these statuses. The default columns show one status each; your own columns can show several (see **Build your own page**).

| Status | Rule |
|---|---|
| Haven't started | No MR and no `<iid>-*` branch |
| In progress | A `<iid>-*` branch exists (local clone or GitLab), no MR yet |
| Created MR | Open MR with no reviewer and no comments from others |
| Review | Someone other than you is reviewer (`reviewers.review`, or anyone), or someone else commented |
| Approved | A reviewer from `reviewers.approve` (the person who merges), or a comment matching `approveKeywords`, or a human GitLab approval, or merged |

- The assignee doesn't move a card. When a reviewer assigns the MR back to you, it stays in Review with a **needs you** flag.
- Bots (`botPattern`) never count as reviewers, commenters or approvers.
- **In progress** detection runs only for cards without an MR. It looks for `<iid>-*` branches in the work item's own repo: in the local clone from `localFolders`, and through GitLab's branch search. It misses branches in a different repo, repos not in `localFolders`, and branches without the number prefix; drag the card in those cases.
- **In progress on the hub and Cloudflare:** the server can't see your laptop, so only branches pushed to GitLab count there. `localFolders` only works when the board runs on the machine with the clones.
- **Manual moves:** dragging overrides the column until the computed status changes (e.g. an MR appears), then the card follows its columns again.

### Build your own page

**My board → Edit board** opens the page in an editor: the page itself in the middle, the parts you can add on the left, and the selected part's settings on the right. Changes show as you make them, **Save** keeps them with your board (so they travel with Export and Import), and **Close** with unsaved changes asks whether to save them, throw them away, or keep editing.

Everything on the page is a part you can move, remove, restyle or add again, including the top bar and its buttons:

- **Layout:** Group (side by side, stacked, or a grid, with spacing and alignment), Split (two sides with a line between them: drag the line in the editor to move it, let each side scroll on its own, and choose which side comes first on phones), Top bar (stays at the top when scrolling, if you want) and Filter bar. Groups and splits hold other parts, so you can build rows, sidebars and grids.
- **More pages:** press **Pages** in the editor to add a page (or copy the one you're on), rename it, change its address and icon, move it up or down, or delete it. The page picker next to it switches the page you're editing; every page keeps its changes until Save. Each page has its own address (`#/reviews`); the home page is the board's own address. The first page you add also puts a **Page menu** under the top bar, which links to every page as tabs or as a sidebar (the *App with page sidebar* template starts with one). Buttons can open a page too. There is one board for the whole site, because it decides where every card goes; drag **Board** onto another page to show that same board there too. The design is the same on every page, and a board has up to 13 pages.
- **Moving a whole group:** hold Ctrl (Cmd on a Mac) and the group under the pointer is outlined; Ctrl+click selects it and Ctrl+drag moves it with everything inside. Groups, splits, boxes, columns, tabs, folds, the top and filter bars, and the board (for its columns) count as groups.
- **Resizing:** drag the right edge, bottom edge or corner of the selected part. Width snaps to twelfths of the area it sits in, height to 10 px; double-click a handle to go back to automatic. The Design panel shows the same sizes as numbers.
- **Building blocks:** Box (a card that holds other parts), Columns (two to four areas side by side), Tabs, Fold (opens and closes; stack a few for an accordion), Image (a small picture you upload, stored with your board, or a link to any `https://` picture), Icon, Button (opens a web link or one of the board's panels), Badge, Callout, Quote, Code (with a copy button), List (bullets, numbers, or a checklist you tick on the page), Table (one row per line, cells split by `|`), Markdown and Progress bar. Boxes, columns, tabs and folds can hold any other part, including each other.
- **Top bar parts:** the board's name and logo, the counters, and the Notifications, Mentions, Backlog, Review list, Track, My board and Sync buttons, each with or without its label. The My board button can be moved but not removed, so the editor is always one click away.
- **Filters:** search, severity, priority (`P` labels), sort, and the Done and Hidden switches. A page saved before the priority filter existed doesn't have it yet: drag **Priority filter** in from the parts list.
- **Board:** put it on as many pages as you like; it is the same board everywhere, changed on the page that holds it. Take it off that page and it moves, with its columns and rules, to the next page that shows it. Its columns are parts too: drag them to reorder, add one from the list, or start from a column set (Sprint Board, Simple, Kanban, or Reviewer: MRs waiting for your review, the ones you approved, and your own work). Each column shows the statuses you tick and can add **Only if** conditions: label, project, title, severity, priority, your part (assigned, author, reviewer, approved it or not yet), pipeline, status, milestone, due date (overdue, or due within 1–30 days), whether it has an MR, or how long since it was last updated. A card goes in the first column that fits it; columns with conditions are checked first. Tick no status to show any status. Cards that fit no column show in **Not in a column**, and urgent cards go to the Urgent row unless a column ticks Urgent. The board also holds what it **tracks** (work items assigned to you or created by you and MRs assigned to you or written by you, all on by default; MRs you review; up to 5 labels you follow, anywhere, in one project or in one group), **rules** that highlight or hide matching cards, which **card details** show, and whether the column tabs show. Clicking a tab moves that column to the front for this visit.
- **Data:** Card list (the cards matching your **Only if** rules, which can also ask which column a card is in; as compact rows, full cards or a table with the columns you pick; sorted like the board, by due date, last update or severity; a few at first with **Show all**, and your own text when nothing matches; it follows the search and filters unless you turn that off), Counter (one number: the cards, their open MRs or their open work items that match your rules, turning amber and red at numbers you set; clicking it shows only those cards on the board, click again for all, or lists them on a page without the board), Chart (your cards right now as bars or a donut, by column, project, severity, milestone or a label such as `Type::…`; a card counts once, and the smallest groups fold into "Other"; clicking a bar or slice works like clicking a counter), Due timeline (open work items on a strip of the next 7, 14 or 30 days, with the overdue ones on the left; on phones and in narrow sections, lists for Overdue, Today, This week and Later), Waiting on (by person, the longest wait first: either reviewers who haven't approved your MRs and people who haven't answered you in a thread, or the reviews, threads and mentions waiting for you; an MR is yours when you wrote it, it's assigned to you, or it's for a work item assigned to you; an open thread waits on whoever didn't speak last), Pinned cards (up to five you pick by number, title or link, always in view whatever the search and filters; finished ones stay, and ones no longer on the board keep a link), Releases (see [Releases](#releases)), Pipelines by project (the latest pipeline on each project's branch, with the job that failed it, failing ones first; the projects your cards come from, or up to eight you pick, each on its default branch or one you name; GitLab is asked only while a saved page has this section, at most every two minutes unless you press Sync, for up to 24 branches per board), Activity (the last 30 days by day, newest first: GitLab notifications, cards that changed column and finished work; pick the kinds to show, with or without bots; the same person doing the same thing several times in a row is one line; your own comments aren't in it, and it holds the newest 200 notifications), Counters, Review list (one column), Failing pipelines and Due soon. Clicking a card opens it.
- **Sections:** Urgent row, Notifications, Mentions, Notes (your own text, saved as you type), Links (http and https only), Heading, Text and Spacer.
- **Each part's Design:** width (in a row) and height, border, corners, shadow, space inside, title shown or hidden and its size, font size, alignment, background, text and accent colors, and whether it shows on every screen, wide screens only, or phones only.
- **The page:** start from a ready-made page (Board, Focus, Board with sidebar (a split: board and urgent row on the left, notifications and due dates on the right), Review day or Planner; the board keeps its columns, tracking and rules) or one of 15 designs (from Midnight and Paper to Harbor, Forest, Sand and High contrast), then change the theme (8 dark ones, with a true black and a high contrast one, and 4 light ones), accent color, font (standard, rounded, serif or monospace), font size (six steps from 80% to 140%), corners, page background (plain, glow, dots, grid or stripes, in any color), page width, space between parts and space inside cards. Fonts are the ones already on your device, and nothing loads from other sites. The page's **time zone** decides when a new day starts for due dates and the board's history; a board saved without one takes the browser's.
- **History:** the server notes how many cards each column has each day and when each card entered each column, for charts over time. It keeps 90 days and at most 100 KB, apart from the saved board (`history.json` next to `state.json`, or its own stored value on Cloudflare), and Export leaves it out.

The editor is [Puck](https://puckeditor.com). The server checks every saved page (`shared/layout.ts`) and drops anything it doesn't know.

### Grouping work items and MRs (by links, never by title)

1. **Closing reference:** the MR description says `Closes #123`, `Fixes group/project#123`, or "closes/fixes/resolves/implements" followed by a work item link. `Relates to` doesn't count.
2. **Branch name:** a branch `123-…` links the MR to #123 **in the MR's own repo** (an MR in another repo needs rule 1).
3. **GitLab's related MRs:** MRs that mention the work item join its card only if they don't close a different work item on the board; otherwise they show under "Mentioned in". MRs merged or closed **before the work item was created** never join it: they're earlier work it refers to.
4. Work items that share an MR become one card. Test MRs (projects matching `testProjectPattern`) join the same way but don't decide the column; a card is as far along as its slowest main MR.
5. **Separate into its own card** (on an MR or work item) overrides this.

### Urgent lane (below the board)

- Any work item with a `Severity::N` label where N ≥ `urgentSeverity` that isn't done.
- Any open MR that was cleared to merge and then called back: someone else commented after the approval, it was assigned back to you, or it was sent back to a reviewer. It leaves Urgent once cleared again.

### Requests (work items you raised yourself)

Work items you authored stay on the board after they're reassigned to someone else. If you set `requestLabels`, a request with no MR follows those labels:

| `requestLabels` key | Column |
|---|---|
| `verification` | Review ("Waiting for verification · with @…") |
| `waitingApproval` | Review ("Verified, waiting for approval") |
| `approved`, `done`, or closed | Approved, then Backlog after `backlogDays` |

Without `requestLabels`, work items you raised follow the normal rules.

### Closed MRs and work items

| Case | Where the card goes |
|---|---|
| MR merged (work item open or closed) | Approved |
| Work item closed, no MR | Approved ("Work item closed") |
| Work item closed and its MRs closed **without merging** (cancelled) | Straight to Backlog, tagged **Closed** |
| MR with no work item, closed without merging | Straight to Backlog, tagged **Closed** |
| Work item closed but an MR still open | Follows the MR, not marked done, "work item closed but MR still open" |
| Work item open, its only MR closed without merging | Haven't started / In progress (by branch), "!n closed without merging" |
| Work item open, old MR closed, new MR open | Follows the new MR; the closed one is listed under "Closed" |

Closed work items stay for `closedIssueDays`. Moving a closed card to a column brings it back to the board.

### Releases

A release MR ships many people's MRs to production: an MR titled "Release …" into `master` or `main`, whose description lists each MR on its own line as `+ <MR link>+ @person`. The board looks for releases in the projects of your MRs, updated in the last `closedIssueDays`, and keeps the ones that list at least one of your MRs (under your name, or an MR already on your board).

Releases aren't cards in the columns: the **Releases** section shows them, and each of your cards in one gets an **In release !n** link that opens it.

- **Asks you** (red outline, first): a comment names you (`@you`) in a thread that isn't resolved and that you haven't answered since, or in a plain comment you haven't commented after. If the comment points at the one above it (often a review bot's finding), the card shows that finding.
- **Open:** its `DO::` stage, how many of its MRs are yours, and your MRs, each opening its card.
- **Finished** (merged or closed): crossed out, below the open ones, for the section's **Days a finished release stays** (1 by default), then in the Backlog. The time counts from when GitLab merged or closed it, so a release finished while the board was off leaves at the same moment.

The section is on every ready-made page, above the board. A page saved before releases gets it once, above its board; once you remove it, it stays removed. Add it again from the parts list.

### Backlog

Cards in Approved whose approval, merge or close is older than `backlogDays`, finished releases older than the Releases section's days, plus cancelled cards. The search box at the top matches every word you type against the title, `#iid`, `!iid`, project, labels, MR titles, branches, reviewers and status. Open a card and pick a column to bring it back.

## The card panel

### Work items

Description, comments and activity, rendered like GitLab, including screenshots.

### MRs

| Tab | Contents |
|---|---|
| **Comments** | Threads, newest first. **Unresolved only** shows what still needs action. **Hide bot threads** hides bot-started threads. Tool reports (bot comments, and comments starting with `<!--`, e.g. CodeRabbit walkthroughs) fold into one line. If `validateCommand` is set, each unresolved thread gets a **Validate with Claude** button that copies that command with the comment's link. |
| **Files** | Changed files with +/− counts. Files under `includes/` or `inc/` are flagged **shared**; `.env`, `auth.json`, `credentials.json`, `secrets.*`, key files and `secretFiles` are flagged red. |
| **Pipeline** | Head pipeline by stage, recent pipelines, and for each failed job the last 200 lines of its log (colours, section markers and runner timestamps removed). |
| **Activity** | System events (assigned, reviewers, approvals, labels, pushes). |
| **Description** | The MR description. |

Screenshots load through the board (`/api/upload/...`), because GitLab uploads need a login. External images (e.g. bot badges) aren't fetched; their alt text shows instead.

### MR drafts

Files in `draftsDir` named `<iid>-….md` or `<iid>-….png/jpg/jpeg/gif/webp` show on the card for that work item number, under **MR drafts**. A draft opens rendered, with a leading HTML comment (MR settings) shown in a box, and buttons to copy the markdown (without the comment) or the settings. Screenshots open in a gallery. A card with a draft but no MR shows an **MR draft** pill. Matching is by number only, so work items with the same number in different repos all see the file.

## Notifications

### What creates one

- **GitLab to-dos:** assigned to you, @mentioned, replied to you, review requested, review submitted, pipeline failed, approval required, unmergeable.
- **Comments** from other people on every MR and work item on the board.
- **Activity** by others on those items (roughly what GitLab's "Participating" emails cover): assignee changes, reviewer changes, approvals and approval removals, merged, closed, reopened, ready/draft, threads resolved, commits pushed by someone else, label changes on work items you raised, and failed head pipelines.
- **Bot comments**, shown only with **Bots** ticked.

Your own actions never create a notification, and "assigned to you" / "review requested from you" aren't duplicated (the to-do covers them). The list keeps 30 days, up to 200 items.

### Bucket and groups

- New notifications collect in a bucket until 2 seconds pass with nothing new (8 seconds at most). Then you get **one** chime, **one** pop-up and **one** desktop notification for the whole bucket.
- In the bell, updates on the same MR or work item within 30 minutes of each other are one row ("Alice and 1 other · 5 updates on !42"). Click to expand; **Mark read** marks the group. Clicking a grouped pop-up or desktop notification opens the bell with those groups expanded.
- Desktop notifications can't expand, so the desktop one lists up to 4 groups in its text, and only fires while the board isn't in front.
- **Send test in 10s** sends a fake burst so you can switch away and check sound, pop-up and desktop.

### Mentions badge

GitLab keeps a mention to-do pending until you mark it done in GitLab, and the board doesn't write to GitLab. So the badge counts mentions you haven't seen here: opening the Mentions list clears it. Mentions you write yourself, bots, and ones on closed or merged items don't count.

## How it stays up to date

GitLab can't send webhooks to a board on your own machine (it can't reach it, and webhooks need project settings rights), so the board combines three sources, wired together with RxJS in `startStreams()`:

1. **GitLab live channel** (`live.js`): the real-time WebSocket GitLab's own pages use (`wss://<gitlabHost>/-/cable`, ActionCable with GraphQL subscriptions), opened with your token, subscribe-only. Feeds: all your MRs (one feed), and per open card its comments, work item changes, MR approvals and reviewers, and running pipelines. A burst of events closes after `liveDebounceSeconds` of quiet (`liveMaxWaitSeconds` at most) and triggers one rebuild.
2. **Change check** every `quickCheckSeconds`: asks GitLab only whether any MR or work item assigned to or authored by you changed, and whether your to-dos changed (5 small calls). It catches what the live channel doesn't announce, such as closing an MR and new work items or MRs the board doesn't know yet.
3. **Full refresh** every `refreshSeconds`.

A rebuild only re-reads MRs and work items whose `updated_at` changed (MRs with an unfinished pipeline are always re-read; the cache clears every 10 minutes). After every rebuild the server pushes `update` to every open tab over Server-Sent Events (`/api/events`). A dropped live channel reconnects with backoff (2s doubling, up to 5 minutes); a dropped page connection reconnects on its own, and a 1-minute poll is the last fallback.

Typical delay: a couple of seconds for changes the live channel announces, up to `quickCheckSeconds` for the rest.

When GitLab times out, refuses connections, or answers 5xx or 429, the change check, full refresh and live rebuilds all hold back: the next try waits 10s, then 20s, 40s and so on up to 5 minutes, each spread randomly between half and all of that, and at least as long as GitLab's `Retry-After` (up to 15 minutes). Sync tries at once. Meanwhile pages keep the last good board, with a bar saying how old it is and when the next try is; it goes away by itself once GitLab answers. The server logs one line when GitLab stops answering and one when it is back. See `docs/plans/failure.md`.

Observed on GitLab 19.6: opening an MR, comments on work items and label changes arrive live; closing an MR and brand-new work items don't. `GET /api/live` shows event counts per type, and each event is logged. Set `"live": false` to switch the live channel off.

## Configuration

`config.json` (copy from `config.example.json`; restart after changes):

| Key | Example | Meaning |
|---|---|---|
| `gitlabHost` | `gitlab.example.com` | GitLab host |
| `me` | `your-username` | Whose work items and MRs to show |
| `listen` | `{ "host": "::1", "port": 4790 }` | Address the board listens on |
| `reviewers.review` | `["reviewer-a"]` | Reviewers that mean Review |
| `reviewers.approve` | `["maintainer-b"]` | Reviewers that mean Approved (handed over to merge) |
| `approveKeywords` | `["ready to merge", "can merge"]` | Comment phrases that mean "can merge" |
| `changesKeywords` | `["please fix", "needs changes"]` | Comment phrases that mean changes requested |
| `testProjectPattern` | `regression-test` | Projects whose MRs count as test MRs |
| `botPattern` | `coderabbit\|bot$\|^ghost$` | Usernames treated as bots |
| `closedIssueDays` | 30 | How long closed work items stay |
| `backlogDays` | 7 | Approved longer than this → Backlog |
| `urgentSeverity` | 4 | `Severity::N` at or above this → Urgent |
| `refreshSeconds` | 120 | Full refresh interval |
| `quickCheckSeconds` | 20 | Change check interval |
| `quickCheckLiveSeconds` | 20 | Change check interval while the live channel is up |
| `live` | `true` | Use the GitLab live channel |
| `liveDebounceSeconds` | 1 | Quiet time that closes a burst of live events |
| `liveMaxWaitSeconds` | 4 | Longest a burst can delay a rebuild |
| `localFolders` | `{ "group/project": "~/code/project" }` | Local clones checked for `<iid>-*` branches |
| `draftsDir` | `~/mr-drafts` | Where MR drafts and screenshots are read from |
| `shortNames` | `[["^group/", ""]]` | Regex → replacement pairs that shorten project names on cards |
| `requestLabels` | see `config.example.json` | Labels for the request workflow (optional) |
| `validateCommand` | `/my-review-command {url}` | Text the "Validate" button copies; `{url}` is the comment link (optional) |
| `secretFiles` | `["local_settings.php"]` | Extra file names to flag in the Files tab |

## Files and endpoints

```
server.js            single-user server
board.js             one person's board: GitLab reads, card rules, notifications, update streams
hub.js               multi-user server (members.js: machines, worlds.js: sign-in and private boards, keys.js: key pairs,
                     sites.js: allowed GitLabs, visitors.js: public sessions, store.js: saved state,
                     world-worker.js: runs one board in its own thread)
deploy/              AWS and Docker files for the public board
live.js              GitLab live channel (ActionCable + GraphQL subscriptions, RxJS)
config.example.json  settings template; your config.json is git-ignored
web/                 the page's source: React and TypeScript, with the Puck editor (built by Vite)
shared/layout.ts     the page model: every part, its settings, the checks on a saved page, and where cards go
public/              what is served: the built page (index.html, assets/), styles.css, favicon.svg, and the
                     sign-in pages and their scripts (gate.html, cloud.html, hub.js, cloud.js)
data/state.json      your moves, splits, tracked/hidden items, read and seen times (git-ignored)
```

| Endpoint | Purpose |
|---|---|
| `GET /api/board[?refresh=1]` | The board (refresh rebuilds and updates every tab) |
| `GET /api/mr?project=&iid=` / `GET /api/issue?project=&iid=` | Panel details |
| `GET /api/joblog?project=&job=` | Tail of a job log |
| `GET /api/draft?name=` / `GET /api/draftfile?name=` | MR drafts and their images |
| `GET /api/upload/:project/:secret/:file` | GitLab upload proxy |
| `GET /api/notifications`, `GET /api/mentions` | Notifications and mentions |
| `GET /api/events` | Server-Sent Events stream (`hello`, `update`, `live`) |
| `GET /api/live` | Live channel status and event counts |
| `POST /api/move`, `/api/split`, `/api/track`, `/api/hide`, `/api/seen`, `/api/notifications/read`, `/api/mentions/seen` | Local state changes (JSON only, same origin) |

## Security

**`server.js` is designed for one person on their own machine.** Its known limitations, not yet addressed:

| Risk | What it means |
|---|---|
| **No authentication** | Every endpoint trusts every caller. Anyone who can reach the port can read anything the token can read, in **any** project the token can see (not just yours): work items, MRs, **CI job logs (which often contain secrets)**, uploads, notifications. They can also track items, change the board, and force refreshes that use up your GitLab rate limit. Binding to a non-loopback address (`listen.host` = `0.0.0.0`, `listen.interface`, or the `HOST` variable) exposes all of this. |
| **No `Host` header check (DNS rebinding)** | A malicious website can point its own domain at your machine and read the board's API from your browser, even when it only listens on `::1`/`localhost`. The POST origin check doesn't stop this either, because it compares against the same forged `Host`. |
| **Token scope isn't enforced** | The board only reads, but it uses whatever token it's given. glab tokens often carry write scopes (e.g. `write_repository`). Give it a dedicated `read_api` token in `GITLAB_TOKEN`. |
| **No rate or connection limits** | Unlimited event-stream connections and forced refreshes; GitLab error messages are echoed to the caller. |
| **Plain HTTP** | No TLS. Fine on loopback; not across a network. |

**What is in place:**

- Read-only on GitLab: it only reads the REST and GraphQL APIs and subscribes to the live channel.
- The token stays in memory and is only sent to your GitLab host.
- Listens on `::1` by default.
- Strict Content-Security-Policy (scripts only from the board itself); POSTs must be JSON, so other sites can't send them through a browser without a preflight; file paths are checked against traversal; `git` runs without a shell.
- Uploads and draft images are served with `Content-Security-Policy: sandbox` and `nosniff`.
- Pictures may load from any `https://` address, so linked pictures on a page work. That host sees the viewer's IP address when the board opens, but not the board's address (`Referrer-Policy: no-referrer`). Images inside GitLab comments still aren't fetched from other sites.
- `config.json` and `data/` are git-ignored.

If you need it on a server, put it behind an authenticating reverse proxy with HTTPS, restrict it to your own access, and add a `Host` allowlist first. Contributions that fix the items above are welcome.

Screenshots of every view with a normal amount of work and with a lot of it are in [docs/screens.md](docs/screens.md).

## Troubleshooting

| Symptom | Check |
|---|---|
| Page doesn't load | Is the server running? `systemctl --user status sprint-board`; try http://localhost:4790 |
| "Retrying…" on Sync | Server log; is the token still valid (`glab auth status`, or `GITLAB_TOKEN`)? |
| No green dot on Sync | The page lost its event stream; it reconnects by itself, or reload |
| Some changes take longer than others | That change type isn't announced live; see `/api/live` |
| No desktop notifications | Browser permission for the board's address; the board must be in the background; tab not sleeping |
| No sound | Click the page once after loading; **Sound** ticked |
| Card in the wrong column | Check the rules above, drag it, or **Separate into its own card** |
| A branch isn't detected | The repo must be in `localFolders`, and the branch must start with `<iid>-` |

## License

[MIT](LICENSE) © 2026 nabilkwan
