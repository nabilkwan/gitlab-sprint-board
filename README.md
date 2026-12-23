# GitLab Sprint Board

A local, read-only sprint board for your GitLab work items and their merge requests. Comments, review threads, pipelines, changed files and notifications in one page, so you don't need a browser tab per MR.

- Cards move through **Haven't started → In progress → Created MR → Review → Approved** on their own, based on branches, reviewers, comments and approvals.
- Click a card to read its work items, MR threads, failed job logs and changed files in place.
- Notifications for replies, mentions, assignments, reviews, approvals and label changes, with sound and desktop alerts, grouped so a burst gives you one alert.
- Live updates through GitLab's own real-time channel, with a cheap change check as a fallback.

It only **reads** GitLab. It never comments, approves, merges, changes labels or marks to-dos done.

> [!WARNING]
> **For personal, local use only. Do not deploy it on a server or expose it to a network.**
> The board has no login: anyone who can reach its port can read everything your GitLab token can read (work items, MRs, CI job logs, uploaded files) and change the board's state. It also doesn't validate the `Host` header yet, so a malicious website could read it through DNS rebinding, even on `localhost`. Use a dedicated token with only the `read_api` scope. See [Security](#security) for details. Provided as-is under the MIT license, without warranty.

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

- **Node.js 20+** (developed on 22).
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
npm install                       # RxJS is the only dependency
cp config.example.json config.json
```

Edit `config.json`: at least `gitlabHost`, `me` (your GitLab username) and `reviewers` (see [Configuration](#configuration)). Then:

```bash
node server.js   # prints "Sprint Board running at http://[::1]:4790"
```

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

Logs: `journalctl --user -u sprint-board -f`. After editing `server.js` or `config.json`, restart the service; changes under `public/` only need a browser reload.

On **WSL**, the board starts once WSL is running (open a WSL window after starting Windows). With WSL's default NAT networking, `::1` and `localhost` are forwarded to Windows. The default address avoids `127.0.0.1`, so that stays free for other local servers.

### 3. Browser (one-time)

- **Desktop notifications, permanently:** some browsers (e.g. Edge) only offer "Allow while visiting the site" in the prompt. For a permanent allow, add the board's address under the browser's notification site settings (Edge: `edge://settings/content/notifications` → Allow → Add → `http://[::1]:4790`).
- **Sleeping tabs:** a sleeping tab gets no notifications. Exclude the board's address from tab sleeping (Edge: `edge://settings/system` → "Never put these sites to sleep").
- **Sound:** browsers allow sound only after you've clicked the page once.

## Daily use

| Control | What it does |
|---|---|
| **Columns** | Drag a card to override its column (see below). |
| **Click a card** | Opens the side panel with its work items, MRs and MR drafts. |
| **Bell** (`N`) | Notifications, grouped per MR/work item. Sound, desktop and "Send test in 10s" are in the panel. |
| **Mentions** (`M`) | Your GitLab to-dos for @mentions and direct replies. |
| **Backlog** (`B`) | Cards approved more than `backlogDays` ago (finished releases after `releaseBacklogDays`), and cancelled (closed without merging) ones. Search it by title, `#iid`, `!iid`, project, label or status. |
| **Review list** (`L`) | MRs per column with their work item numbers and links; **Copy as list** gives `MR !n: link` and `Task #n: link` lines, one pair per row. |
| **+ Track** | Add a work item or MR that isn't assigned to you (a link, or `group/project#123` / `group/project!45`). |
| **Sync** (`R`) | Re-read GitLab now; every open tab updates. A green dot means live updates are connected. |
| **Search** (`/`) | Filter by title, `#iid`, `!iid`, project. |
| **Severity / Priority / Sort** | Filter by severity label (5, 4+, 3+, 2+, none) and by priority label (`P0`, `P1`, … as found on your cards, or none); sort by needs-attention, severity, priority or last update. |
| **Done / Hidden** | Show or hide finished cards and cards you hid with **Hide card**. |
| **Esc** | Closes the panel or the bell. |

## How cards are placed

### Columns

| Column | Rule |
|---|---|
| Haven't started | No MR and no `<iid>-*` branch |
| In progress | A `<iid>-*` branch exists (local clone or GitLab), no MR yet |
| Created MR | Open MR with no reviewer and no comments from others |
| Review | Someone other than you is reviewer (`reviewers.review`, or anyone), or someone else commented |
| Approved | A reviewer from `reviewers.approve` (the person who merges), or a comment matching `approveKeywords`, or a human GitLab approval, or merged |

- The assignee doesn't move a card. When a reviewer assigns the MR back to you, it stays in Review with a **needs you** flag.
- Bots (`botPattern`) never count as reviewers, commenters or approvers.
- **In progress** detection runs only for cards without an MR. It looks for `<iid>-*` branches in the work item's own repo: in the local clone from `localFolders`, and through GitLab's branch search. It misses branches in a different repo, repos not in `localFolders`, and branches without the number prefix; drag the card in those cases.
- **Manual moves:** dragging overrides the column until the computed status changes (e.g. an MR appears), then the card follows the rules again.

### Grouping work items and MRs (by links, never by title)

1. **Closing reference:** the MR description says `Closes #123`, `Fixes group/project#123`, or "closes/fixes/resolves/implements" followed by a work item link. `Relates to` doesn't count.
2. **Branch name:** a branch `123-…` links the MR to #123 **in the MR's own repo** (an MR in another repo needs rule 1).
3. **GitLab's related MRs:** MRs that mention the work item join its card only if they don't close a different work item on the board; otherwise they show under "Mentioned in". MRs merged or closed **before the work item was created** never join it: they're earlier work it refers to.
4. Work items that share an MR become one card. Test MRs (projects matching `testProjectPattern`) join the same way but don't decide the column; a card is as far along as its slowest main MR.
5. **Separate into its own card** (on an MR or work item) overrides this.

### Urgent lane (below the board)

- Any work item with a `Severity::N` label where N ≥ `urgentSeverity` that isn't done.
- Any open MR that was cleared to merge and then called back: someone else commented after the approval, it was assigned back to you, or it was sent back to a reviewer. It leaves Urgent once cleared again.

### Releases

A release is an MR named `Release …` into `master` or `main` that ships many people's MRs. When one lists an MR of yours (a `+ <MR link>+ @you` line, or an MR already on your board), it becomes a card of its own. The board looks for releases in the projects your MRs are in, updated in the last `closedIssueDays`.

- **Review** while it's open, with its `DO::` stage, how many of its MRs are yours and its open threads, for example "Release: Ready for Review · 1 of 5 MRs are yours · 1 open thread".
- **Urgent** while someone has asked you about it in a comment: an `@you` in a thread that isn't resolved and that you haven't answered since, or in a plain comment you haven't replied to on the release. The card says who asked and about which MR, and shows the comment the question points at (often a review bot's finding).
- **Approved** once merged ("Released"), then Backlog after `releaseBacklogDays` (1 day), so finished releases don't crowd Approved. A release closed without merging goes straight to Backlog.
- **Pinned** to the top of its column by default, whatever the sort. **Unpin from top** in its panel lets it sort like any other card.
- **Linked both ways:** a release card lists your MRs in it, and each of your cards lists the releases its MRs are in. Click one to open that card, or GitLab when it isn't on your board.

A release never joins a work item card, even when it names the work item ("Deploy before the MR for group/project#12").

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

### Backlog

Cards in Approved whose approval, merge or close is older than `backlogDays` (a release: `releaseBacklogDays`), plus cancelled cards. The search box at the top matches every word you type against the title, `#iid`, `!iid`, project, labels, MR titles, branches, reviewers and status. Open one and pick a column to bring it back.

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

A rebuild only re-reads MRs and work items whose `updated_at` changed (MRs with an unfinished pipeline are always re-read; the cache clears every 10 minutes). After every rebuild the server pushes `update` to every open tab over Server-Sent Events (`/api/events`). A dropped live channel reconnects with backoff; a dropped page connection reconnects on its own, and a 1-minute poll is the last fallback.

Typical delay: a couple of seconds for changes the live channel announces, up to `quickCheckSeconds` for the rest.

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
| `releaseBacklogDays` | 1 | A merged release in Approved longer than this → Backlog |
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
server.js            GitLab reads, card rules, notifications, HTTP server, update streams
release.js           release MRs: which MRs a release ships, open mentions, its column
test/                node --test (npm test)
live.js              GitLab live channel (ActionCable + GraphQL subscriptions, RxJS)
config.example.json  settings template; your config.json is git-ignored
public/              the page: index.html, app.js, styles.css, favicon.svg
data/state.json      your moves, splits, tracked/hidden/unpinned items, read and seen times (git-ignored)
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
| `POST /api/move`, `/api/split`, `/api/track`, `/api/hide`, `/api/pin`, `/api/seen`, `/api/notifications/read`, `/api/mentions/seen` | Local state changes (JSON only, same origin) |

## Security

**Designed for one person on their own machine.** Known limitations, not yet addressed:

| Risk | What it means |
|---|---|
| **No authentication** | Every endpoint trusts every caller. Anyone who can reach the port can read anything the token can read, in **any** project the token can see (not just yours): work items, MRs, **CI job logs (which often contain secrets)**, uploads, notifications. They can also track items, change the board, and force refreshes that use up your GitLab rate limit. Binding to a non-loopback address (`listen.host` = `0.0.0.0`, `listen.interface`, or the `HOST` variable) exposes all of this. |
| **No `Host` header check (DNS rebinding)** | A malicious website can point its own domain at your machine and read the board's API from your browser, even when it only listens on `::1`/`localhost`. The POST origin check doesn't stop this either, because it compares against the same forged `Host`. |
| **Token scope isn't enforced** | The board only reads, but it uses whatever token it's given. glab tokens often carry write scopes (e.g. `write_repository`). Give it a dedicated `read_api` token in `GITLAB_TOKEN`. |
| **No rate or connection limits** | Unlimited event-stream connections and forced refreshes; GitLab error messages are echoed to the caller. |
| **Plain HTTP** | No TLS. Fine on loopback; not across a network. |
| **Minor input handling** | The external-image placeholder inserts alt text without escaping it (scripts are still blocked by the CSP), and the upload proxy accepts `..` as its project segment (the request stays on GitLab's upload paths). |

**What is in place:**

- Read-only on GitLab: it only reads the REST and GraphQL APIs and subscribes to the live channel.
- The token stays in memory and is only sent to your GitLab host.
- Listens on `::1` by default.
- Strict Content-Security-Policy (scripts only from the board itself); POSTs must be JSON, so other sites can't send them through a browser without a preflight; file paths are checked against traversal; `git` runs without a shell.
- Uploads and draft images are served with `Content-Security-Policy: sandbox` and `nosniff`.
- `config.json` and `data/` are git-ignored.

If you need it on a server, put it behind an authenticating reverse proxy with HTTPS, restrict it to your own access, and add a `Host` allowlist first. Contributions that fix the items above are welcome.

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
