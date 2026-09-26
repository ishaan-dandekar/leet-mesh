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
      ├── D1
      └── Durable Objects
      │
      ▼
  LeetCode
```

The project is intentionally being built incrementally. Each feature will be verified before the next layer is added.


## Cloudflare Worker setup

The Worker is the backend for LeetMesh. Its first Discord interaction endpoint is:

\`POST /discord/interactions\`

The current first command is \`/link\`, which creates a short-lived pairing code in D1. The browser-extension claim flow will consume that code in the next implementation step.

### Required Cloudflare configuration

Set the Discord application public key as a Worker secret:

\`\`\`bash
npx wrangler secret put DISCORD_PUBLIC_KEY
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

Then register the \`/link\` command for the development guild with:

\`\`\`bash
DISCORD_APPLICATION_ID="<application-id>" \\
DISCORD_BOT_TOKEN="<bot-token>" \\
DISCORD_GUILD_ID="<guild-id>" \\
node scripts/register-commands.mjs
\`\`\`

Never commit or paste the bot token into the repository or chat.
