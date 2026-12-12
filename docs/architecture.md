# LeetMesh v1.0.1 architecture

Each Discord guild runs its own Discord application and bot, Cloudflare Worker, and D1 database. A Chrome profile can connect to multiple communities. Each saved link is bound to its community's HTTPS Worker origin. Community operators control their own deployment and data.

## Account linking

1. A server administrator runs `/link` to post the linking panel. **Generate Link Code** issues a private, single-use code for the clicking member in that guild. D1 stores a keyed hash of the code for validation. Codes expire after ten minutes.
2. The member grants Chrome access to the selected Worker and opens the popup on any page at `https://leetcode.com/`. The content script queries LeetCode for the signed-in username and checks it again before submitting the code. The Worker relies on the username reported by the extension. LeetCode cookies stay with LeetCode.
3. A D1 batch reserves the code, updates the Discord-to-LeetCode mapping, issues credentials, and consumes the code. For new links, the popup preselects sharing and lets the member opt out before submitting. Sharing starts only after a successful claim. Relinking requires a code for the same Discord member, preserves the identity row and sharing preference, rotates credentials, and clears previous activity.
4. The extension stores each community's credentials locally and restricts storage to trusted extension contexts where supported. Requests to community backends omit cookies and reject redirects. D1 stores SHA-256 hashes of the credentials.

### Link validation and removal

Opening the popup or settings checks saved links in parallel, including paused links and links with no recent visits. Each check sends only the unlink credential to its own Worker. The read-only check works independently of heartbeat expiration. A confirmed invalid link clears the matching browser session and disables sharing. An outage leaves credentials intact. Late replies cannot clear a replacement link.

The browser uses its unlink credential to renew its 30-minute heartbeat credential. The Worker checks Discord membership before renewal. Confirmed departure clears current activity and revokes sharing while preserving the ability to unlink. A temporary Discord failure leaves the link in place.

The extension's **Unlink account** control and Discord's `/unlink` delete the member's mapping, activity, credentials, and pending codes. The Discord command checks the user ID returned by the deletion because related rows can also be deleted by triggers and foreign keys. A retried interaction cannot delete a later link.

## Activity sharing

Only visits to `https://leetcode.com/problems/<slug>/` and its subpages qualify. The extension records the signed-in account when a problem tab is active in a focused window. The visit must follow the community's most recent sharing start and remain open for its activity to qualify. Eligibility lasts up to 15 minutes.

Every two minutes the extension checks the latest eligible open problem and verifies that the current sign-in matches the recorded account. Each enabled community with that linked username receives the problem slug, title, tags, and its own heartbeat credential. A sign-out, mismatch, or failed sign-in check stops publication. One community's outage does not block another's updates.

The Worker authenticates the heartbeat and records the latest activity using server time. Each panel displays activity received in the last five minutes from members with unexpired heartbeat credentials. It groups members by problem and disables mention notifications. Both the initial webhook edit and each subsequent refresh clear embeds and set Discord’s `SUPPRESS_EMBEDS` flag. The Markdown links remain clickable. Channel visibility determines who can see this feed.

## Activity panels

The Worker verifies Discord's signature and timestamp before processing requests. Signed `PING` works during endpoint setup. Commands and button clicks must belong to the configured `DISCORD_GUILD_ID`. The Worker deduplicates state-changing interactions by Discord interaction ID.

| Event | Worker behavior |
| --- | --- |
| First `/activity` in a channel | Checks the Administrator permission on the signed interaction. Other members receive a private reply. |
| Administrator creates a panel | Reserves one row per channel in `activity_panels`, posts via the deferred interaction webhook, and saves the guild, channel, message ID, and timestamp. An unfinished reservation can be retried after 60 seconds. |
| Member runs `/activity` with a saved panel | Edits the saved message with the bot token. The temporary response is private. A cleanup or timestamp failure is logged separately from the edit. |
| Five-minute Cron Trigger | Refreshes all completed, valid panel records for the configured guild using the same edit path. |
| Discord confirms a deleted message | The next refresh removes only the matching guild, channel, and message record. A late response cannot remove a newer panel. To create another panel, an administrator runs `/activity` again. |
| Discord rejects credentials, denies access, or is unavailable | Keeps the panel record for retry. Command replies give guidance and logs omit tokens, webhook URLs, and raw response bodies. |

Panel locations are managed entirely through Discord and D1. Review saved panels and channel visibility before updating an existing deployment. Deleting a panel leaves other panels, member links, and activity records intact.

The Worker and registration script identify the client using Discord's bot User-Agent format. Bot requests for panel edits and membership checks use [manual redirect handling](https://developers.cloudflare.com/workers/runtime-apis/request/#redirect-handling) so the Worker can reject redirects without forwarding the bot token. Failure logs include the operation, HTTP status and Discord code when available. See [panel troubleshooting](../README.md#check-a-panel-that-stopped-updating) for operator checks.

## Worker endpoints

- `POST /discord/interactions` accepts signed Discord setup, command, and button events.
- `POST /api/link/claim` redeems a code and creates or explicitly updates a link.
- `POST /api/link/status` checks an unlink credential without rotating credentials, contacting Discord, or publishing activity.
- `POST /api/link/renew` checks Discord membership and rotates the heartbeat credential.
- `POST /api/link/unlink` removes a link using its browser unlink credential.
- `POST /api/activity/heartbeat` authenticates a heartbeat and updates the latest activity.
- `GET /health` reports Worker health and whether the database binding is configured.
- `GET /privacy` describes how the extension and deployment handle data.
