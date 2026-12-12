# LeetMesh v1.0.1

LeetMesh connects a Chromium extension to a Discord community so members can link their LeetCode accounts and see who is working on the same problem.

Each community runs its own Discord application, bot, Worker, and database. Members can link several communities from one Chrome profile. Each community uses the backend URL provided by its server administrator.

## Install

[<img src="https://developer.chrome.com/static/docs/webstore/branding/image/YT2Grfi9vEBa2wAPzhWa.png" alt="Get LeetMesh on Chrome Web Store" align="middle">][CWS]

[CWS]: https://chromewebstore.google.com/detail/leetmesh/lfefgbiejmejgfjpoadilfoehplamgaf

## Link your account

1. Install [LeetMesh from the Chrome Web Store][CWS]. Open **Manage communities**, enter the HTTPS backend URL your server administrator shared, and click **Save community**. Grant Chrome access to that origin.
2. In Discord, click **Generate Link Code** on the community's linking panel. The private code works once and expires after ten minutes.
3. Sign in on any page at [leetcode.com](https://leetcode.com/). Open the extension, select the community, and check the displayed backend and username. Even on someone else's profile, LeetMesh uses your signed-in account.
4. Enter the code and click **Link and share activity**. Sharing is on by default for new links. Anyone who can see the community’s Discord panel can see your Discord name, problem links, and topics for new visits. To link privately, uncheck **Share new problem visits with this community** and click **Link without sharing**.

Repeat these steps for each community you want to join. Each link has its own sharing controls.

### Manage sharing

- **Pause sharing** stops new updates for that community. Its panel shows activity from the last five minutes and updates on the next successful refresh.
- **Relink account** uses a new code from the same Discord account and server. It keeps your sharing preference, updates your username, rotates your credentials, and clears previous activity. If you switch LeetCode accounts, sharing waits until your sign-in matches the link again.
- **Unlink account** in the extension or `/unlink` in Discord removes your mapping, current activity, credentials, and pending codes for that server. A failed browser unlink leaves sharing paused so you can retry.

Opening the popup or settings checks each saved link with its own backend, even while paused. The check sends only the unlink credential. If the link was removed or replaced, the extension clears the invalid credentials and prompts you to reconnect. Temporary outages leave saved links intact.

## Discord commands

| Action | Who can do it | Result |
| --- | --- | --- |
| Run `/link` | Server administrator | Posts the linking panel with the **Generate Link Code** button. |
| Run `/activity` in a channel without a panel | Server administrator | Creates one persistent panel in that channel. LeetMesh saves its location automatically. |
| Run `/activity` where a panel exists | Any member with command access | Refreshes the existing message. |
| Delete the panel message in Discord | Anyone with permission to delete that message | Stops updates to that panel. Other panels and account links stay intact. |
| Run `/unlink` | Any member with command access | Removes the caller's link for this server. |

The extension checks for eligible visits every two minutes. The Worker refreshes saved panels every five minutes. Problem titles stay clickable without generating link previews. Anyone who can see a panel can see members' Discord mentions, problem titles, links, and topics. Check channel visibility before creating a panel.

The next manual or scheduled refresh removes the saved panel record when Discord confirms the message is gone. To bring it back, an administrator runs `/activity` after that check. A refresh never recreates a deleted message.

## Self-host a community backend

Use one Discord application, Worker, and D1 database per server. You need a Cloudflare account, permission to install the Discord bot, Node.js, and Wrangler. Keep the bot token in the Worker's secret store. The extension never needs it.

### 1. Create a Discord application and bot

1. Create a Discord application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. On **General Information**, note the Application ID and Public Key.
3. On **Bot**, create a bot and copy its token once. Treat it as a password.
4. Use OAuth2 URL Generator with the `bot` and `applications.commands` scopes. Invite the bot to your server and allow it to view and send messages in the channels where you plan to post linking and activity panels.
5. Keep the Application ID, Public Key, bot token, and target server's Guild ID available for the steps below. Do not commit the bot token.

### 2. Create the Worker and D1 database

Run these commands from the repository root.

```bash
cd worker
cp wrangler.example.jsonc wrangler.jsonc
npx wrangler login
npx wrangler d1 create leetmesh-state
```

Configure the deployment in your local `wrangler.jsonc`.

- Set `database_id` to the ID printed by `wrangler d1 create`.
- Set `DISCORD_APPLICATION_ID` and `DISCORD_PUBLIC_KEY` to the values from your Discord application.
- Set `DISCORD_GUILD_ID` to your server's Discord ID as a quoted string. Use the same guild ID when registering commands in step 3.
- Keep the five-minute Cron Trigger. Administrators choose panel locations directly in Discord.
- Optionally change the Worker `name` if you deploy more than one instance from the same Cloudflare account.

`wrangler.jsonc` and Wrangler's local account cache are ignored by Git. Keep your deployment settings and credentials in your own Cloudflare account.

For a new Worker, apply the migrations and supply both secrets in a temporary, private JSON file outside the repository. Use the raw bot token for `DISCORD_BOT_TOKEN` and a random value of at least 32 characters for `LINK_CODE_SECRET`. You can generate the latter with `openssl rand -hex 32`.

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy --secrets-file /path/to/private-secrets.json
```

Delete the temporary file after the upload. Keep the secrets in your password manager. For an existing deployment, review saved panels before updating. All saved panels for this guild receive refreshes. Delete unwanted panel messages in Discord before deploying. See the [architecture guide](docs/architecture.md#activity-panels) for how this works.

### 3. Configure Discord interactions and commands

After deployment, copy the Worker URL from Wrangler. In the Discord Developer Portal, set **Interactions Endpoint URL** using this format.

```text
https://<your-worker-host>/discord/interactions
```

Register the slash commands for your server. From the `worker/` directory, set the public application and guild IDs, then enter the bot token at the hidden prompt in Bash.

```bash
export DISCORD_APPLICATION_ID="<your-application-id>"
export DISCORD_GUILD_ID="<your-server-guild-id>"
read -rsp "Discord bot token: " DISCORD_BOT_TOKEN
export DISCORD_BOT_TOKEN
printf '\n'
node scripts/register-commands.mjs
unset DISCORD_BOT_TOKEN
```

The registration script reads `commands.json`. Entering a token for command registration only sets it in your shell. The Worker needs its own `DISCORD_BOT_TOKEN` secret for refreshes and membership checks.

### 4. Set up the server

As a Discord administrator, run `/link` in the linking channel and `/activity` in each channel where you want to show the feed. Share one canonical Worker origin, such as `https://your-worker.your-subdomain.workers.dev`, with members. They can follow [Link your account](#link-your-account).

### Check a panel that stopped updating

Run `/activity` in the panel channel and check the panel's **Last updated** time. Creation uses Discord's interaction webhook. Refreshes use the bot token, so a successful first post only verifies the creation path.

The Worker logs the failed operation and available [Discord error codes](https://docs.discord.com/developers/topics/opcodes-and-status-codes).

- **HTTP 401 or Discord 50014** — Verify the Worker secret contains the current raw bot token without the `Bot ` prefix.
- **Discord 50005** — Check that the token belongs to the bot that posted this panel.
- **Discord 50001 or 50013** — Check the bot's access to the channel and its permissions there.
- **Discord 40333** — Discord blocked the request. Check the deployment's [bot User-Agent](https://docs.discord.com/developers/reference#user-agent) and API access.
- **Interaction cleanup failed** — Check the panel timestamp. The edit can succeed even if Discord rejects removal of the temporary response.

## Data and deployment ownership

The community backend handles the member's Discord ID, reported LeetCode username, problem slug, title and tags, activity timestamps, and link credentials. The Worker stores hashes of credentials and link codes in D1. Anyone who can view the community's activity panel can see the Discord mentions, problem links, and tags shown there. The Worker and D1 database belong to the community operator's Cloudflare account. That operator controls access, retention, and deletion for the deployment. Members should use a backend URL provided by a community they trust.

The extension reports the username from the signed-in LeetCode session. This does not provide cryptographic proof of account ownership. LeetCode cookies, solution code, and keystrokes stay out of community requests. The extension maintainer has no access to independently operated Workers or databases through the extension.

Each community operator is responsible for its own credentials, deployment, hosting costs, security settings, privacy disclosures, and any modifications it makes. The software is provided under the Apache License 2.0 without warranty; see `LICENSE` for the full terms.

## Project layout

- `extension/` — Chromium Manifest V3 extension
- `worker/src/index.js` — Cloudflare Worker routes, Discord interactions, and activity logic
- `worker/migrations/` — D1 schema migrations
- `worker/wrangler.example.jsonc` — starter deployment configuration
- `worker/scripts/register-commands.mjs` — guild command registration
- `docs/architecture.md` — component and request flow details

## Development checks

For local testing, enable Developer mode at `chrome://extensions` and load `extension/` unpacked. Reload open LeetCode tabs after updating the extension. Run the syntax checks and regression tests with Node.js 22.13 or newer.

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
