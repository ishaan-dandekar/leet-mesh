# LeetMesh architecture

Each Discord guild runs its own Discord application and bot, Cloudflare Worker, and dedicated D1 database. A Chrome profile can hold multiple community links. The extension keys each local link by its normalized HTTPS Worker origin and binds link codes and credentials to the selected destination. Operators should publish one canonical origin per community.

## Account linking and activity

1. A server administrator runs `/link` in the community's dedicated linking channel to post the link panel. A member clicks **Generate Link Code** there. The Worker binds the private, ten-minute code to the clicking Discord member and guild. The database stores a keyed hash of the code.
2. The member grants Chrome access to the community's Worker, opens a LeetCode problem while signed in, and submits the code for that selected origin. The Worker consumes the code, updates the Discord-to-LeetCode mapping, and issues credentials in one database operation. The username is self-reported by the extension.
3. The member enables sharing per community. A problem visit is eligible for up to fifteen minutes while the tab stays open, and must occur after sharing is enabled. The extension records the signed-in username with the visit. Every two minutes, it verifies the current sign-in and sends that problem only to enabled links matching the recorded and current usernames. One backend's request failure leaves the others eligible. LeetCode session cookies stay with LeetCode.
4. A sign-out, account mismatch, or failed sign-in check pauses activity. The member can revisit a problem under the linked account to resume or relink a community with a fresh code from the same Discord member and guild. A relink preserves its identity row and original creation time, rotates that community's credentials, and clears its old activity.
5. The browser renews the 30-minute heartbeat credential with its separate unlink credential. The Worker checks Discord guild membership before renewal. Confirmed departure revokes sharing and removes current activity. The browser can still use its unlink credential to delete the link. A temporary Discord API failure leaves the existing link in place.

The extension keeps credentials in local Chrome storage restricted to trusted extension contexts where supported. Background requests omit cookies and reject redirects. The Worker holds credential hashes. The extension's **Unlink account** control and the guild's `/unlink` command delete the member's mapping, latest activity, credentials, and outstanding codes for that guild. The next successful panel refresh removes any stale display.

## Deployment and activity panels

The Worker verifies Discord's signature and timestamp before handling interactions. Signed `PING` works during endpoint setup. Commands and button clicks must carry the configured `DISCORD_GUILD_ID`. State-changing interactions are deduplicated by their Discord interaction ID. The approved activity channels come from `ACTIVITY_CHANNEL_IDS`. The five-minute Cron Trigger refreshes panel records for that guild and its approved channels. The feed shows problem links, topic tags, and Discord mentions for recent activity. Discord channel permissions determine who can see the feed.

Identity and activity tables assume a dedicated database. Reuse an existing D1 database only if it belonged to one guild. The community operator controls its deployments and data. The extension maintainer does not receive data from independently operated deployments.

## Worker endpoints

- `POST /discord/interactions` accepts signed Discord setup, command, and button events.
- `POST /api/link/claim` redeems a code and creates or explicitly updates a link.
- `POST /api/link/status` checks the saved unlink credential without rotating credentials, contacting Discord, or publishing activity.
- `POST /api/link/renew` checks Discord membership and rotates the heartbeat credential.
- `POST /api/link/unlink` removes a link with its browser unlink credential.
- `POST /api/activity/heartbeat` authenticates the heartbeat credential and updates the latest activity.
- `GET /health` returns deployment health information.
- `GET /privacy` describes data handled by the deployment.
