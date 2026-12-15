# Plan: how the board fails and recovers

What each part of the board does when something it depends on breaks, what the person sees, and how it gets back.
Written 2026-12-14, before data sections step 4, so every section from charts on is built inside these rules.

## Where the board is today

Already in place:

- **Each signed-in board runs in its own worker thread** with a memory cap (`worlds.js`). One board crashing or
  running out of memory doesn't touch the others.
- **A watchdog** stops a board that hasn't answered a ping for 20 seconds. A board that crashes 3 times in 10 minutes
  is paused for 10 minutes instead of restarting in a loop.
- **Every GitLab call** has a 60-second timeout and a reply size cap. Side reads (approvals, pipelines, label events)
  fall back to empty.
- **The browser** retries the board server on a growing wait (5s, 15s, 30s, then every 60s) and says so on screen.
- **The live GitLab channel** reconnects after 2s, 4s, 8s … capped at 60s.

The gaps:

1. **No backoff from the server to GitLab.** When GitLab is down, the full refresh still runs every 2 minutes, the
   quick check every 20 seconds, and every page load after the cache expires tries a full rebuild that can wait up
   to 60 seconds. All of them hit GitLab at the same fixed pace while it is struggling.
2. **The last good board isn't used.** Once the cache is older than its time limit, a failed rebuild is an error on
   screen, although the old board is still in memory.
3. **One section can blank the page.** The React app has no error boundaries, so a section that throws on odd data
   takes the whole page down.
4. **A slow `git` command freezes the board.** The branch lookup uses `execFileSync` with a 5-second limit, and the
   board answers nothing else meanwhile.
5. **Nobody can tell the data is old.** Nothing says when the last good sync was.

## Failures and what happens

| Failure | What the person sees | How it recovers |
|---|---|---|
| GitLab down, slow or timing out | The last good board, with a bar: "GitLab isn't answering. Showing the board from 10:42. Next try in 40s." | Background calls back off (below). The first success clears the bar and refreshes the page. |
| GitLab says "too many requests" (429) or "unavailable" (503) | Same bar | Waits at least as long as GitLab's `Retry-After` asks, up to 15 minutes |
| GitLab rejects the token (401) | Sign-in prompt (as today) | The person signs in again. No retries with a dead token. |
| One section throws while drawing | That section's box only: "This section couldn't be shown." with a Retry button. The rest of the page works. | Retry, or the next data update redraws it |
| One card, the card panel or a dialog throws | That card, panel or dialog says it couldn't be shown, with Retry (and Close on the panel and dialogs). Other cards and sections work. | Retry, or the next data update redraws it |
| A board's worker crashes or hangs | "Reconnecting…" (the browser's existing retry) | A new worker starts on the next request. After 3 crashes in 10 minutes it is paused for 10 minutes (as today). |
| History can't be saved | Nothing; the board works, and on the hub so does everyone else's | Saved again at each sync, even if nothing changed. One log line when it starts failing and one when it works again. |
| `git` is slow or missing | The board keeps answering. A slow `git` keeps the branches it found last time; a missing or failing one means no local branch. | Asked again at each sync, once per clone, with a 5-second limit |
| Board server unreachable from the browser | "Can't reach the board server yet. Retrying in 30s…" (as today) | Browser backoff, already in place |

## Backoff to GitLab

One shared "GitLab health" gate in each board. Every background caller (the full refresh, the quick check, rebuilds
from live events, page loads that find the cache stale) asks the gate before calling GitLab.

- **After a failure** the gate closes for a wait that doubles each time: 10s, 20s, 40s, 80s, 160s, then **5 minutes**
  at most. Five minutes is long enough for a network blip or a GitLab restart or backup to finish, and short enough that
  the board is never more than about 5 minutes behind once GitLab is back.
- **Jitter.** Each wait is a random time between half and all of that step, so boards on the same server, or many
  people's boards pointed at the same GitLab, don't all retry at the same moment.
- **`Retry-After`.** On a 429 or 503 the wait is at least what GitLab asks for, capped at 15 minutes.
- **What counts as a failure:** a timeout, a network error, or a 5xx, 429 or 503 from GitLab. A 404 or 403 on one item
  is about that item, not GitLab's health, so it doesn't close the gate.
- **While the gate is closed** background calls skip and page loads get the last good board at once, instead of
  waiting up to 60 seconds.
- **Probing.** When the wait ends, one call goes through first. If it works the gate opens and the waits reset. If it
  fails the next, longer wait starts.
- **The person can override it.** Pressing Sync, or opening a card's details, tries GitLab once right away, because
  someone is waiting for that answer. A failure there still counts toward the backoff.
- **The live channel** keeps its own reconnect, but gets the same jitter and the same 5-minute cap.
- **Logging.** One line when GitLab stops answering, one when it is back ("GitLab back after 7 min, 9 tries"), not a
  line per failed call.

The wait steps, cap and jitter live in one small module (`backoff.js`) with no GitLab knowledge, so the same rules
can be used by the board, the live channel and the browser.

## Order of work

One commit each, tests first:

1. **`backoff.js` and the GitLab gate.** Tests with a fake clock and a fake GitLab that fails, hangs, sends 429 with
   `Retry-After`, then recovers: the waits double, cap at 5 minutes, stay inside the jitter range, respect
   `Retry-After`, reset after a success, and Sync still goes through.
2. **Serve the last good board.** A page load during an outage returns the old board at once with its age and the
   next try time. The bar on screen shows them. Tests for both.
3. **Section error boundaries.** Every part drawn on the page sits inside one. A test section that throws shows its
   failure box and leaves the rest of the page working, in the browser check too.
4. **Branch lookup without blocking**, and history save failures logged once.

Then data sections continue with step 4, charts.

## Not changing

- Splitting the server into separate services. Each board is already isolated in its own thread, and separate
  services would add network calls between them, which can fail too, for little gain at this size.
- The worker crash limits and the browser's own retry, which already behave as above.
