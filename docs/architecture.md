# LeetMesh Architecture

## Phase 1 — Identity

Establish the mapping:

Discord user
  ↕
LeetCode username
  ↕
LeetMesh extension

No LeetCode password or session cookie is sent to LeetMesh.

## Phase 2 — Live activity

The extension reports coarse activity metadata:

- most recently visited open LeetCode problem
- visit recency
- heartbeat timestamp

A problem visit remains eligible for up to 15 minutes after the user's last actual visit, provided the tab is still open. The backend records only problem metadata and timestamps.

No solution code or keystrokes are sent.

## Activity panel

D1 stores the latest activity row for each linked Discord account.

Discord /activity creates one persistent panel message per channel. A Cloudflare Cron Trigger refreshes that same message every 5 minutes.

The panel uses Discord user references with notifications disabled, plus LeetCode links on problem titles.

## Phase 3 — Progress

Persist accepted submissions and XP events in D1.

## Phase 4 — Community UX

Expose profiles, leaderboards, achievements and Discord roles.
