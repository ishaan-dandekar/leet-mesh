# LeetMesh

LeetMesh is a Discord-integrated LeetCode community system.

## Planned capabilities

- Discord ↔ LeetCode account linking
- Browser-extension-based live coding activity
- Same-problem detection with LeetCode topics/tags
- XP, levels, streaks and achievements
- Server leaderboards and profiles
- Discord roles and notifications tied to coding activity

## Architecture

```
Browser Extension
      │
      │ HTTPS
      ▼
Cloudflare Worker ───────► Discord
      │
      └── D1
      │
      ▼
  LeetCode
```

The project is intentionally being built incrementally. Each feature will be verified before the next layer is added.


## Cloudflare Worker setup

The Worker is the backend for LeetMesh. Its first Discord interaction endpoint is:

\`POST /discord/interactions\`

The development guild exposes **/link** and **/activity**. `/link` creates a short-lived pairing code in D1; successful extension linking also creates a private unlink token for the extension. `/activity` maintains one persistent activity panel message per channel and refreshes it every 5 minutes.

### Required Cloudflare configuration

The Discord application public key is configured in `wrangler.jsonc`. Store the bot token as a Worker secret:

\`\`\`bash
npx wrangler secret put DISCORD_BOT_TOKEN
\`\`\`

Create a D1 database named \`leetmesh-state\`, bind it as \`DB\`, then apply migrations:

\`\`\`bash
npx wrangler d1 migrations apply leetmesh-state --remote
\`\`\`

Deploy from \`worker/\`:

\`\`\`bash
npx wrangler deploy
\`\`\`

### Discord configuration

Set the Interactions Endpoint URL in the Discord Developer Portal to:

\`\`\`
https://<your-worker-host>/discord/interactions
\`\`\`

Then register the \`/link\` and \`/activity\` commands for the development guild with:

\`\`\`bash
DISCORD_APPLICATION_ID="<application-id>" \\
DISCORD_BOT_TOKEN="<bot-token>" \\
DISCORD_GUILD_ID="<guild-id>" \\
node scripts/register-commands.mjs
\`\`\`

Never commit or paste the bot token into the repository or chat.


## Phase 1 linking test

The first browser-extension flow now pairs a Discord account with the LeetCode account detected from the signed-in browser session.

1. Run \`/link\` in the development Discord server.
2. Open any \`https://leetcode.com/problems/<slug>/\` page while signed in.
3. Load the \`extension/\` directory as an unpacked Chromium extension.
4. Open the LeetMesh extension popup.
5. Enter the one-time Discord code and click **Link account**.

The extension uses LeetCode's \`userStatus\` GraphQL query from the LeetCode page context to read the signed-in username. LeetMesh does not receive the LeetCode session cookie or solution code.

### Important verification limitation

This MVP establishes the identity that the user's signed-in LeetCode page reports to the extension. It is not a cryptographic OAuth-style proof of account ownership. We will revisit stronger account verification if LeetCode provides a suitable authorization mechanism or we introduce an explicit ownership challenge.


## Account linking instructions

### Link a Discord account

1. In the **Discord account you want to connect**, run **/link**.
2. Copy the 8-character code from the private LeetMesh response.
3. In Chromium, open a LeetCode problem page while signed in to the **LeetCode account you want to connect**.
4. Open the LeetMesh extension.
5. Confirm the detected LeetCode username is correct.
6. Enter the Discord code and click **Link account**.

The code expires after 10 minutes and can only be used once.

### Wrong account linked?

Use the **Unlink account** button in the LeetMesh extension. It removes the server-side Discord ↔ LeetCode mapping and clears the browser's local link state.

Then run **/link** from the Discord account you actually want to connect and complete the extension flow again.

The extension now includes an **Unlink account** button for links created by the current extension. Successful links receive an opaque unlink token stored locally in the extension; the Worker stores only a SHA-256 hash of that token. The raw token is never shown in Discord or stored in D1.

### Important

The extension reads the signed-in LeetCode username from the LeetCode page. LeetMesh does not receive your LeetCode password or session cookie.

### Extension unlinking

For a current link, open the LeetMesh extension and click **Unlink account**. The extension revokes the server-side Discord ↔ LeetCode mapping and clears its local link state.

## Live activity heartbeat

The extension sends a small heartbeat every 2 minutes while the linked user has a recent open LeetCode problem tab. It tracks the most recently visited open problem across browser windows and keeps that visit eligible for 15 minutes.

The backend does not receive solution code or keystrokes. Presence is considered recent based on the last heartbeat, with the Discord activity panel refreshing every 5 minutes.

## Activity problem tags

Live activity also records the LeetCode topic tags returned by the problem page and includes them in **/activity** when available. LeetCode's GraphQL question data exposes `topicTags` for a problem.

## About

LeetMesh is a community project built for use within the college Discord community.

Built by **Ishaan Dandekar**.

- [GitHub](https://github.com/ishaan-dandekar)
- [LinkedIn](https://www.linkedin.com/in/ishaan-dandekar/)
- [LeetMesh repository](https://github.com/ishaan-dandekar/leet-mesh)
