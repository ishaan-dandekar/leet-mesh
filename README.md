# LeetMesh

LeetMesh connects a Chromium extension to a Discord community so members can link their LeetCode accounts and see who is working on the same problem.

Each community runs its own Discord application, bot, Worker, and database. Members can link several communities from one Chrome profile. Each community uses the backend URL provided by its server administrator.

## Install

[<img src="https://developer.chrome.com/static/docs/webstore/branding/image/YT2Grfi9vEBa2wAPzhWa.png" alt="Get LeetMesh on Chrome Web Store" align="middle">][CWS]

[CWS]: https://chromewebstore.google.com/detail/leetmesh/lfefgbiejmejgfjpoadilfoehplamgaf

## Current features

- One-time Discord-to-LeetCode account linking, with in-place relinking and unlink support
- Separate account links and activity-sharing controls for each community
- Recent LeetCode problem activity and topic tags
- A persistent `/activity` panel that refreshes every five minutes
- Per-community storage in that community's Cloudflare D1 database

The extension reads the signed-in username and problem metadata from LeetCode's page. It does not send LeetCode cookies, solution code, or keystrokes to the backend. Account linking relies on the username reported by the signed-in LeetCode page; it is not a cryptographic proof of account ownership.

## Workflow

```text
LeetCode page → LeetMesh extension → community Cloudflare Worker → community D1
                                          ↕
                               community Discord bot
```

A server administrator runs `/link` in the community's dedicated linking channel to post the panel. Members click **Generate Link Code** in that panel and enter the private code for that community in the extension. The Worker links the member's Discord ID to the LeetCode username detected by the extension. Every two minutes, the extension sends eligible activity to enabled communities whose linked username matches the account that visited the problem and is still signed in. `/activity` displays recent activity in approved Discord channels.

## Self-host a community backend

Each community administrator needs a Cloudflare account, a Discord server where they can install an application, Node.js, and Wrangler. The extension does not need a bot token; keep that token in the community's Worker secret store.

### 1. Create a Discord application and bot

1. Create a Discord application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. On **General Information**, note the Application ID and Public Key.
3. On **Bot**, create a bot and copy its token once. Treat it as a password.
4. Use OAuth2 URL Generator with the `bot` and `applications.commands` scopes. Invite the bot to your server and allow it to view channels and send messages in channels where `/activity` will be used.
5. Keep the Application ID, Public Key, bot token, and target server's Guild ID available for the steps below. Do not commit the bot token.

### 2. Create the Worker and D1 database

From a clone of this repository:

```bash
cd worker
cp wrangler.example.jsonc wrangler.jsonc
npx wrangler login
npx wrangler d1 create leetmesh-state
```

Edit your local `wrangler.jsonc`:

- Set `database_id` to the ID printed by `wrangler d1 create`.
- Set `DISCORD_APPLICATION_ID` and `DISCORD_PUBLIC_KEY` to the values from your Discord application.
- Set `DISCORD_GUILD_ID` to your server's Discord ID as a quoted string. Use the same guild ID when registering commands in step 3.
- Set `ACTIVITY_CHANNEL_IDS` to a quoted, comma-separated list of channel IDs approved by your server administrators. An empty list disables activity panels. Use channel visibility permissions to control who can see the panels.
- Optionally change the Worker `name` if you deploy more than one instance from the same Cloudflare account.

`wrangler.jsonc` and Wrangler's local account cache are ignored by Git. Keep your deployment settings and credentials in your own Cloudflare account.

Store the bot token and a randomly generated secret for hashing short link codes in the Worker secret store. Generate the latter with a password manager or `openssl rand -hex 32`. Apply the migrations and deploy.

```bash
npx wrangler secret put DISCORD_BOT_TOKEN
npx wrangler secret put LINK_CODE_SECRET
npx wrangler d1 migrations apply leetmesh-state --remote
npx wrangler deploy
```

### 3. Configure Discord interactions and commands

After deployment, copy the Worker URL from Wrangler. In the Discord Developer Portal, set **Interactions Endpoint URL** to:

```text
https://<your-worker-host>/discord/interactions
```

Register the slash commands for your server. From the `worker/` directory, set the public application and guild IDs, then enter the bot token without putting it in shell history:

```bash
export DISCORD_APPLICATION_ID="<your-application-id>"
export DISCORD_GUILD_ID="<your-server-guild-id>"
read -rsp "Discord bot token: " DISCORD_BOT_TOKEN
export DISCORD_BOT_TOKEN
printf '\n'
node scripts/register-commands.mjs
unset DISCORD_BOT_TOKEN
```

The registration script reads `commands.json`. Administrators use `/link` to post the linking panel. `/activity` creates or refreshes a persistent panel in an approved channel. Members can run `/unlink` to remove their own link from this server.

The first panel uses the interaction webhook. Command and scheduled refreshes use the Worker’s `DISCORD_BOT_TOKEN` secret. If Discord rejects a refresh, verify that the secret is the raw bot token for the application that created the panel, without the `Bot ` prefix. Setting the token locally for command registration does not configure the Worker. Check the bot’s access to the approved channel as well.

### 4. Connect the extension

Until the Chrome Web Store release is available, load `extension/` as an unpacked extension from `chrome://extensions` with Developer mode enabled. Open **Manage communities** in the extension and add the HTTPS origin of your Worker, such as `https://your-worker.your-subdomain.workers.dev`. Chrome asks for access to each origin you add. Share one canonical URL per deployment so members can recognize and reuse the same connection.

Share the Worker URL with community members. They can then:

1. Open a LeetCode problem page while signed in.
2. Open your Discord server's dedicated linking channel and click **Generate Link Code** on the administrator-posted panel.
3. Select that community in the extension, check the displayed backend origin and detected username, and enter the private code.
4. Click **Enable sharing** for that community and visit a LeetCode problem. Repeat these steps for each community you want to add.

The code expires after ten minutes and can be used once. If you change accounts or rename your account in LeetCode, switch back to the linked username to resume sharing or use **Relink account** in the extension. Generate a fresh code from the **same Discord account** in the same server. A successful relink updates the existing mapping, rotates credentials, and clears previous activity. The extension stores separate heartbeat and unlink credentials locally. The Worker stores their SHA-256 hashes. Your browser uses the unlink credential to renew the expiring heartbeat credential after Discord confirms you are still a member.

New links start paused. Enabling or resuming sharing applies to new problem visits. **Pause sharing** stops future activity updates for the selected community. Its existing activity ages out on panel refresh. **Unlink account** in the extension or `/unlink` in Discord removes that community's mapping, credentials, outstanding link codes, and latest activity. A failed browser unlink leaves sharing paused so you can retry. The Discord panel updates on its next successful refresh.

Opening the popup or settings checks saved links even while sharing is paused. This sends only the unlink credential to each link’s own backend. If the backend confirms that the link was removed or replaced, the extension clears the saved credentials and prompts you to reconnect. Temporary outages leave saved links intact.

## Data and deployment ownership

The community backend handles the member's Discord ID, reported LeetCode username, problem slug, title and tags, activity timestamps, and link credentials. The Worker stores hashes of credentials and link codes in D1. Anyone who can view the community's activity panel can see the Discord mentions, problem links, and tags shown there. The Worker and D1 database belong to the community operator's Cloudflare account. That operator controls access, retention, and deletion for the deployment. Members should use a backend URL provided by a community they trust.

The current schema is intended for one isolated community deployment per bot and database. It is not a shared multi-tenant service. The extension is maintained by Ishaan Dandekar; hosting the project does not give the maintainer access to a community's independently operated Worker or database.

Each community operator is responsible for its own credentials, deployment, hosting costs, security settings, privacy disclosures, and any modifications it makes. The software is provided under the Apache License 2.0 without warranty; see `LICENSE` for the full terms.

## Project layout

- `extension/` — Chromium Manifest V3 extension
- `worker/src/index.js` — Cloudflare Worker routes, Discord interactions, and activity logic
- `worker/migrations/` — D1 schema migrations
- `worker/wrangler.example.jsonc` — starter deployment configuration
- `worker/scripts/register-commands.mjs` — guild command registration
- `docs/architecture.md` — component and request flow details

## Development checks

Run JavaScript syntax checks and the regression tests with Node.js 22.13 or newer.

```bash
for file in extension/*.js worker/src/*.js worker/scripts/*.mjs; do node --check "$file"; done
node --test tests/*.test.mjs
```

## About

Built by **Ishaan Dandekar**.

- [GitHub](https://github.com/ishaan-dandekar)
- [LinkedIn](https://www.linkedin.com/in/ishaan-dandekar/)
- [LeetMesh repository](https://github.com/ishaan-dandekar/leet-mesh)

## License and attribution

LeetMesh is licensed under [Apache-2.0](LICENSE). Copyright and attribution details are in [NOTICE](NOTICE). Redistributed copies must preserve applicable notices under the license. Forks should identify their changes and should not imply they are official LeetMesh releases. Apache-2.0 does not grant trademark rights to the LeetMesh name or branding, except as needed to describe the source and reproduce the notices.
