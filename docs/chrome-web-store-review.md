# Chrome Web Store reviewer test plan

## 1. Create an isolated environment

- Create an invite-only Discord server for review. Add `#link-here` and `#leetmesh-activity`. Let ordinary members view both channels and read message history so reviewers can see the preposted panels.
- Create a separate Discord application and bot for that server. Install it in the review guild with the `bot` and `applications.commands` scopes. Give it access to view the review channels, read message history, and send messages. Ordinary reviewers only need member access. Enable use of application commands for members in the activity channel if you want them to test `/unlink` there.
- Use a dedicated Cloudflare Worker and D1 database for the review guild. Start with an empty database and use independent bot and link-code secrets. The review environment needs no production data or leaderboard integration.

## 2. Deploy the review backend

From the `leet-mesh` repository root, make a separate deployment folder using the current Worker files and the example configuration.

```bash
review_dir="$HOME/Projects/leetmesh-review-worker"
mkdir -m 700 "$review_dir" &&
  cp -R worker/src worker/migrations worker/scripts worker/commands.json "$review_dir/" &&
  cp worker/wrangler.example.jsonc "$review_dir/wrangler.jsonc" &&
  cd "$review_dir"
```

Create the database from the new deployment folder.

```bash
npx wrangler d1 create leetmesh-review-state
```

In that folder's `wrangler.jsonc`, set the Worker name to `leetmesh-review`. Set the `DB` binding's name and ID to the review database and enter the review application's ID, public key, and guild ID. Set `ACTIVITY_CHANNEL_IDS` to the review activity channel's ID. Keep the five-minute cron.

Prepare an owner-only temporary JSON file with the review `DISCORD_BOT_TOKEN` and `LINK_CODE_SECRET` values. Generate a fresh link-code secret with `openssl rand -hex 32`.

```bash
review_secrets_file=$(mktemp)
chmod 600 "$review_secrets_file"
nano "$review_secrets_file"
```

Put both secret names in the JSON object and replace the example values with the reviewer-only secrets.

```json
{
  "DISCORD_BOT_TOKEN": "REVIEW_BOT_TOKEN",
  "LINK_CODE_SECRET": "REVIEW_LINK_CODE_SECRET"
}
```

Apply the migrations, deploy the Worker, and remove the temporary file.

```bash
npx wrangler d1 migrations apply DB --remote &&
  npx wrangler deploy --secrets-file "$review_secrets_file"
rm -f -- "$review_secrets_file"
```

In Discord's Developer Portal, set the review bot's Interactions Endpoint URL to the review Worker origin plus `/discord/interactions`. Register the commands with `node scripts/register-commands.mjs` using that app's `DISCORD_APPLICATION_ID`, `DISCORD_GUILD_ID`, and `DISCORD_BOT_TOKEN`. Follow the [command registration steps](../README.md#3-configure-discord-interactions-and-commands). An admin runs `/link` in `#link-here` and `/activity` in `#leetmesh-activity` to post the panels.

## 3. Rehearse as a reviewer

Use a clean Chrome profile, the exact extension build going to review, and a non-admin Discord member. Check that the invite can be accepted, both preposted panels are visible, and the link button returns a fresh private code. Link the review Worker, enable sharing, and open a LeetCode problem. Confirm the Discord panel shows that test member and problem. Then unlink and confirm the member disappears after refresh.

The heartbeat runs every two minutes and the panel refreshes every five. Allow up to about seven minutes in the normal flow. An authorized member can run `/activity` after the first heartbeat to refresh sooner. Keep the invite and Worker reachable through the review period.

## 4. Text for Chrome Web Store Test instructions

Fill in the two placeholders after the rehearsal. Put the invite and backend URL in the **Test instructions** tab. Keep the public store privacy URL pointed at the stable [LeetMesh privacy policy](https://leetmesh.ishaan-dandekar.workers.dev/privacy).

> Review guild invite — `[REVIEW INVITE URL]`
>
> Review backend — `[REVIEW WORKER HTTPS ORIGIN]`
>
> 1. Join the review guild using your Discord account. Sign in to LeetCode and open https://leetcode.com/problems/two-sum/.
> 2. In LeetMesh, open **Manage communities** and add the review backend URL above. Grant Chrome access to that origin.
> 3. In Discord, open `#link-here` and click **Generate Link Code**. Select the review community in the extension and enter the fresh code within ten minutes.
> 4. Click **Enable sharing**, then reopen or revisit the LeetCode problem. Check `#leetmesh-activity` after the next activity refresh. This normally takes up to seven minutes.
> 5. Use **Unlink account** in the extension to remove the test pairing and activity. The panel updates on its next refresh.

Reviewers can use their own Discord and LeetCode accounts. A short recording with test data can show the expected flow if a reviewer encounters a third-party sign-in restriction. Keep production credentials and personally identifying test data out of the submitted instructions and media. [Chrome Web Store test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions) · [Discord terms](https://discord.com/terms)
