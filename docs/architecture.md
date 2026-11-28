# LeetMesh architecture

LeetMesh is deployed separately by each Discord community. A deployment consists of the Chromium extension used by members, one community-owned Discord application and bot, a Cloudflare Worker, and a D1 database bound to that Worker.

## Components

- `extension/content.js` reads the signed-in LeetCode username and the current problem's topic tags from the LeetCode page.
- `extension/popup.js` redeems a Discord link code, stores the returned unlink token locally, and supports unlinking.
- `extension/backend-config.js` validates the operator-provided HTTPS origin. `extension/options.js` stores it and requests access to only that origin as an optional Chrome host permission.
- `extension/background.js` tracks recently visited open problem tabs and sends an activity heartbeat every two minutes to the backend associated with the current link.
- `worker/src/index.js` verifies signed Discord interactions, serves the extension API, and creates and refreshes activity panels.
- `worker/migrations/` creates the D1 tables for link codes, account mappings, unlink-token hashes, recent activity, and panel message IDs.

## Account-linking flow

1. A server administrator runs `/link` to post the linking panel.
2. A member clicks its button. The Worker creates a random code bound to that Discord user; it expires after ten minutes and is single-use.
3. The member enters the code in the extension while signed in to LeetCode. The extension reads the username from the page and sends it with the code to `/api/link/claim`.
4. The Worker consumes the code and writes the Discord/LeetCode mapping to that community's D1 database. It returns a random unlink token, retaining only a SHA-256 hash of the token.
5. The extension stores the raw unlink token and backend URL in local extension storage. Heartbeats use that same backend; changing communities requires unlinking first.

The LeetCode cookie is used only by LeetCode page requests initiated in the page context. The extension sends the returned username and problem metadata, not the cookie, solution code, or keystrokes, to the community backend.

## Activity flow

The extension remembers problem pages visited in focused browser windows. A problem remains eligible for up to fifteen minutes after the last visit if its tab stays open. The two-minute heartbeat updates the latest activity row for the linked Discord user. Topic tags are cached in extension storage to avoid repeating page queries.

Running `/activity` creates one persistent activity message in the current channel. A five-minute Cloudflare Cron Trigger refreshes saved panel messages. The bot needs permission to send messages in channels where panels are used.

## Per-community ownership

Each operator creates a Discord application and bot, sets their own application ID and public key in a local Wrangler config, stores the bot token as a Cloudflare Worker secret, creates a D1 database, and deploys the Worker in their own Cloudflare account. Members configure the resulting HTTPS Worker origin in the extension.

An installation has one database and is scoped to that community by deployment. Account rows are unique within that database, and activity panels are tracked by channel. The current schema is not designed to serve multiple independent communities from one shared backend.

The deployment operator controls its bot token, Worker, database, access, retention, and operational decisions. The extension project maintainer does not receive credentials or direct access to independently operated deployments.

## Current endpoints

- `POST /discord/interactions` — signed Discord slash commands and component interactions
- `POST /api/link/claim` — one-time account linking
- `POST /api/link/unlink` — revoke a link using the extension's unlink token
- `POST /api/activity/heartbeat` — update recent problem activity
- `GET /api/identity` — optional bearer-secret-protected identity export
- `GET /health` — deployment health response
- `GET /privacy` — privacy information for the deployed software
