# Upgrade an existing LeetMesh deployment

1. Confirm the current D1 database has always belonged to a single Discord server. The older account and activity tables did not identify the source guild. If multiple guilds wrote to the database and you cannot reliably attribute the records, provision a fresh D1 database and ask the intended server's members to relink.
2. In your local `worker/wrangler.jsonc`, set `DISCORD_GUILD_ID` to the same guild ID used during command registration and set `ACTIVITY_CHANNEL_IDS` to the channels approved for persistent panels. Panels outside these channels stop receiving updates. Remove their old messages in Discord if needed.
3. Provision `LINK_CODE_SECRET` in the Worker secret store, apply the D1 migrations, and deploy the Worker. This upgrade expires outstanding link codes. Members can generate fresh codes from the administrator-posted panel.
4. Register the commands again against that same guild to make `/unlink` available.
5. Update the extension from the current `extension/` directory as part of the same rollout. The updated Worker requires the new heartbeat format. On renewal, a browser with an older local token will use it to obtain a separate heartbeat credential after the Worker checks its Discord membership. Existing identity rows stay in place. Members whose credentials were lost or revoked can link again with a new code from the same Discord account.

The multi-community extension upgrade migrates an existing link to its original backend and preserves sharing. Revisit a LeetCode problem after reloading the extension so it can record the signed-in account for the visit. Each added community needs its own current Worker and explicit sharing setting.

For a current rollout, test a signed Discord `PING`, confirm Discord registers the commands for the intended guild, and check both an approved activity channel and an unapproved one. Use a test account to link, change the signed-in LeetCode account, switch back, relink, and unlink before distributing the extension build.
