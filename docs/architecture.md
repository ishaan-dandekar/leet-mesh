# LeetMesh Architecture

## Phase 1 — Identity

Establish a verified mapping:

Discord user
  ↕
LeetCode username
  ↕
LeetMesh extension

No LeetCode password or session cookie is required.

## Phase 2 — Live activity

The extension reports coarse activity metadata:

- active LeetCode problem
- active/inactive state
- heartbeat timestamp

No solution code or keystrokes are sent.

## Phase 3 — Progress

Persist accepted submissions and XP events in D1.

## Phase 4 — Community UX

Expose profiles, leaderboards, achievements and Discord roles.
