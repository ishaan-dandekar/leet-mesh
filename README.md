# LeetMesh

LeetMesh connects a Chromium extension to a Discord community so members can link their LeetCode accounts and see who is working on the same problem.

Each community runs its own Discord application, bot, Worker, and database. The LeetMesh extension is shared; members point it at the backend URL provided by their server administrator.

## Current features

- One-time Discord-to-LeetCode account linking, with unlink support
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

The extension reads a username and problem tags from the LeetCode page. A member runs `/link`, clicks the button in the server's linking panel, and enters the resulting one-time code in the extension. The Worker validates the code and stores the Discord/LeetCode mapping in that community's D1 database. The extension then sends an activity heartbeat every two minutes while the member has a recently visited problem tab open. `/activity` displays current activity in Discord.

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
- Optionally change the Worker `name` if you deploy more than one instance from the same Cloudflare account.

`wrangler.jsonc` and Wrangler's local account cache are ignored by Git. Keep your deployment settings and credentials in your own Cloudflare account.

Store the bot token as a Worker secret, then apply the database migrations and deploy:

```bash
npx wrangler secret put DISCORD_BOT_TOKEN
npx wrangler d1 migrations apply leetmesh-state --remote
npx wrangler deploy
```

If you use the protected `/api/identity` export endpoint, also configure `IDENTITY_API_SECRET` with `npx wrangler secret put IDENTITY_API_SECRET`. That endpoint is not needed for linking or activity panels.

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

The registration script reads `commands.json`. `/link` is restricted to administrators; `/activity` creates or refreshes a persistent panel in the channel where it is run.

### 4. Connect the extension

Until the Chrome Web Store release is available, load `extension/` as an unpacked extension from `chrome://extensions` with Developer mode enabled. Open its **Configure community backend** settings, and enter the HTTPS origin of your Worker, such as `https://your-worker.your-subdomain.workers.dev`. Chrome will ask permission for that server. The extension only needs access to the backend you choose and to LeetCode problem pages.

Share the Worker URL with community members. They can then:

1. Open a LeetCode problem page while signed in.
2. Run `/link` in your Discord server and click **Generate Link Code** in the administrator-posted panel.
3. Enter the private code in the extension and confirm the detected LeetCode username.
4. Run `/activity` in a channel to create that channel's activity panel.

The code expires after ten minutes and can be used once. The extension stores an unlink token locally; the Worker stores only its SHA-256 hash.

## Data and deployment ownership

The selected community backend receives the member's Discord ID, reported LeetCode username, problem slug/title/tags, activity timestamps, and a hash of the extension's unlink token. The extension stores the raw unlink token locally. The Worker and D1 database belong to the community operator's Cloudflare account, and that operator controls access, retention, and deletion for that deployment. Members should use only a backend URL provided by a community they trust.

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

Run JavaScript syntax checks and extension configuration tests with Node.js:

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
