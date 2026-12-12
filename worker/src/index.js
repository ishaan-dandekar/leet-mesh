import { CORS_HEADERS, errorResponse, isDiscordId, json, readBody, unixNow } from "./http.js";
import {
  acceptInteraction,
  cleanEnrollmentData,
  formatProblemTitle,
  generateLinkCode,
  handleActivityHeartbeat,
  handleExtensionUnlink,
  handleLinkClaim,
  handleLinkRenew,
  handleLinkStatus,
  hasLinkCodeSecret,
  isProblemSlug,
  normalizeProblemTags,
  unlinkDiscordAccount,
} from "./links.js";

const ACTIVITY_ACTIVE_WINDOW_SECONDS = 5 * 60;
const SUPPRESS_EMBEDS = 1 << 2;
const DISCORD_SIGNATURE_MAX_SKEW_SECONDS = 5 * 60;
const DISCORD_MAX_BODY_BYTES = 32 * 1024;
const DISCORD_USER_AGENT = "DiscordBot (https://github.com/ishaan-dandekar/leet-mesh, 1.0.1)";

const ephemeralMessage = (content) =>
  json({
    type: 4,
    data: {
      content,
      flags: 64,
    },
  });

function privacyPolicyResponse() {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>LeetMesh Privacy Policy</title>
  <style>
    body {
      margin: 0;
      padding: 40px 20px;
      background: #111318;
      color: #f4f5f7;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.6;
    }
    main {
      max-width: 760px;
      margin: 0 auto;
    }
    h1, h2 {
      line-height: 1.25;
    }
    h1 {
      margin-bottom: 8px;
    }
    h2 {
      margin-top: 32px;
    }
    a {
      color: #8fa1ff;
    }
    .muted {
      color: #aeb4c2;
    }
    code {
      background: #1b1f27;
      padding: 2px 5px;
      border-radius: 4px;
    }
  </style>
</head>
<body>
  <main>
    <h1>LeetMesh Privacy Policy</h1>
    <p class="muted">LeetMesh v1.0.1 · Updated December 12, 2026</p>

    <p>
      This policy covers the LeetMesh Chrome extension and its community backend
      software. LeetMesh lets you link a LeetCode username to your Discord account
      and share recent problem activity with the Discord communities you choose.
      You can connect more than one community and control sharing separately for
      each one. When you link a new community, sharing is selected by default.
      You can turn it off before linking or pause it at any time. Only problem
      visits after you start sharing are eligible.
    </p>

    <h2>Data stored in your browser</h2>
    <p>
      The extension stores your chosen backend URLs, optional community names,
      linked usernames, link credentials, and sharing preferences in local Chrome
      extension storage. To identify eligible problem visits, it records the problem,
      visit time, detected username, and local tab and window IDs. It also caches
      problem tags. Tab and window IDs and the recorded visit time stay in your browser.
    </p>
    <p>
      When you open the popup on any page at leetcode.com or submit a link code,
      the extension checks your signed-in username using your existing LeetCode
      session. Only problem pages are eligible for activity sharing. The extension
      checks the account again before sharing problem details. LeetMesh does not
      read those cookie values or pass them to community backends. It does not
      collect your passwords, solutions, keystrokes, or general browsing history.
    </p>

    <h2>Data sent to a community backend</h2>
    <p>
      Linking sends the private one-time code and the username detected on LeetCode
      to the selected backend. That backend uses your Discord user ID to maintain
      the link and verify Discord membership when the activity credential renews.
      The extension sends credentials over HTTPS to authenticate its requests.
      Opening the popup or settings checks saved links with their backends, even
      when sharing is paused. These checks send no problem details.
      The backend stores credential hashes, expiry information, and a keyed hash of
      pending link codes. Short-lived Discord interaction receipts and keyed hashes
      derived from enrollment request IP addresses prevent duplicate actions and
      limit repeated code attempts. The backend verifies Discord interactions and
      restricts them to its configured Discord server.
    </p>
    <p>
      While sharing is enabled for a community, its backend receives the problem slug,
      title, and topic tags for eligible visits under your linked LeetCode username.
      The backend records when it received the activity. It also stores Discord
      server, channel, and message IDs to update the activity panels.
    </p>

    <h2>Who can see shared activity</h2>
    <p>
      Server administrators choose where to post activity panels. Anyone who can
      view a panel can see shared problem links, titles, and topics alongside your
      Discord mention. Members can refresh an existing panel. Each server
      operator sets its Discord channel permissions and controls its own backend data,
      which the supplied backend stores in Cloudflare D1. The LeetMesh maintainer has
      no access to independently operated deployments through the extension.
      Contact your community operator for its own retention practices and information
      about any separate integrations it operates.
    </p>

    <p>
      An authorized community bot may use the linked Discord user ID and LeetCode
      username to match members with their LeetCode accounts for community features
      such as a leaderboard. This uses links from that community’s database. Ask
      your community operator which features use these links.
    </p>

    <h2>Data retention and deletion</h2>
    <p>
      Recent browser visits are eligible for up to 15 minutes. The extension prunes
      older records during its periodic checks. The local topic cache is limited by
      size. Pausing a community stops new activity updates for that community.
      Each panel shows the last five minutes of activity as of its last successful
      refresh. When Discord confirms a panel message was deleted, the backend
      removes that panel's record. Other panels and member links are unaffected.
      The backend retains your latest activity until it is replaced or removed.
    </p>
    <p>
      Use <strong>Unlink account</strong> in the extension or <code>/unlink</code> in
      Discord to remove that community's mapping, credentials, pending codes, and
      current activity. If a stale browser credential only disconnects the browser,
      use <code>/unlink</code> in that server or contact the operator to remove the
      backend link. Remove a saved community in extension settings to clear its local
      configuration. Ask the operator about independently retained copies or backups.
    </p>

    <h2>Chrome Web Store data use</h2>
    <p>
      The LeetMesh Chrome extension uses the information described here to provide
      and protect account linking and the activity sharing you enable.
      The <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use">Chrome Web Store Limited Use requirements</a>
      also apply to downstream uses of user data the extension accesses.
    </p>

    <h2>Project and contact</h2>
    <p>
      LeetMesh is open-source software maintained by
      <strong>Ishaan Dandekar</strong>. Each community operates its own backend
      deployment and is responsible for its configuration, data handling,
      security, and service availability.
    </p>
    <p>
      <a href="https://github.com/ishaan-dandekar">GitHub</a> ·
      <a href="https://www.linkedin.com/in/ishaan-dandekar/">LinkedIn</a> ·
      <a href="https://github.com/ishaan-dandekar/leet-mesh">LeetMesh repository</a>
    </p>
    <p>
      For privacy questions or data requests about a deployment, contact the
      administrator who provided its backend URL. For project questions, use
      the <a href="https://github.com/ishaan-dandekar/leet-mesh/issues">GitHub issues</a>.
    </p>

    <h2>Changes to this policy</h2>
    <p>
      This policy may be updated when LeetMesh's data handling changes.
      The latest version will be published at this URL.
    </p>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
    },
  });
}

function discordError(status, code) {
  const error = new Error("Discord API request failed: " + status);
  error.status = status;
  if (Number.isInteger(code)) error.discordCode = code;
  return error;
}

// Keep diagnostics in a single string so tails preserve the fields. Fetch
// errors can include webhook URLs, so never log exception text or bodies.
function logPanelError(operation, error) {
  const status = Number.isInteger(error?.status) ? `HTTP ${error.status}` : "no HTTP status";
  const code = Number.isInteger(error?.discordCode) ? `, Discord ${error.discordCode}` : "";
  const kind = error instanceof TypeError ? ", TypeError" : "";
  console.error(`LeetMesh activity ${operation} failed (${status}${code}${kind})`);
}

async function deleteOriginalInteractionResponse(interaction, env) {
  const applicationId = env.DISCORD_APPLICATION_ID;

  if (!applicationId || !interaction.token) {
    throw new Error("Discord interaction credentials are missing");
  }

  const response = await fetch(
    "https://discord.com/api/v10/webhooks/" +
      applicationId +
      "/" +
      interaction.token +
      "/messages/@original",
    {
      method: "DELETE",
      headers: { "User-Agent": DISCORD_USER_AGENT },
    },
  );

  if (!response.ok && response.status !== 404) {
    throw discordError(response.status);
  }
}

async function editOriginalInteractionResponse(interaction, env, body) {
  const applicationId = env.DISCORD_APPLICATION_ID;

  if (!applicationId || !interaction.token) {
    throw new Error("Discord interaction credentials are missing");
  }

  const response = await fetch(
    "https://discord.com/api/v10/webhooks/" +
      applicationId +
      "/" +
      interaction.token +
      "/messages/@original",
    {
      method: "PATCH",
      headers: {
        "User-Agent": DISCORD_USER_AGENT,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) throw discordError(response.status);
  return response.json().catch(() => null);
}

function hexToBytes(hex) {
  return new Uint8Array(hex.match(/.{2}/g).map((byte) => Number.parseInt(byte, 16)));
}

async function verifyDiscordRequest(request, publicKeyHex, rawBody) {
  if (typeof publicKeyHex !== "string" || !/^[0-9a-f]{64}$/i.test(publicKeyHex)) {
    throw new Error("DISCORD_PUBLIC_KEY is not configured");
  }

  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (!signature || !/^[0-9a-f]{128}$/i.test(signature) ||
    !timestamp || !/^[0-9]{1,12}$/.test(timestamp) ||
    Math.abs(unixNow() - Number(timestamp)) > DISCORD_SIGNATURE_MAX_SKEW_SECONDS) {
    return false;
  }

  const publicKey = await crypto.subtle.importKey(
    "raw",
    hexToBytes(publicKeyHex),
    "Ed25519",
    false,
    ["verify"],
  );

  return crypto.subtle.verify(
    "Ed25519",
    publicKey,
    hexToBytes(signature),
    new TextEncoder().encode(timestamp + rawBody),
  );
}

const LINK_BUTTON_COMPONENT = {
  type: 1,
  components: [
    {
      type: 2,
      style: 1,
      label: "Generate Link Code",
      custom_id: "leetmesh:generate_link",
    },
  ],
};

function buildLinkPanelResponse() {
  return json({
    type: 4,
    data: {
      content: [
        "**Connect your LeetCode account**",
        "",
        "Link your LeetCode account with your Discord account using LeetMesh.",
        "",
        "Click **Generate Link Code** to link or update your account in the browser extension.",
        "The code is shown only to you and expires in **10 minutes**.",
      ].join("\n"),
      components: [LINK_BUTTON_COMPONENT],
    },
  });
}

function escapeDiscordMarkdown(value) {
  return value.replace(/[\\`*_~<>{}[\]()#+\-|!]/g, "\\$&");
}

async function getActivityPanelContent(env, guildId) {
  const now = unixNow();
  const cutoff = now - ACTIVITY_ACTIVE_WINDOW_SECONDS;
  const rows = await env.DB.prepare(
    `SELECT activity.discord_user_id, problem_slug, problem_title, problem_tags, last_seen
     FROM activity
     JOIN link_credentials ON link_credentials.discord_user_id = activity.discord_user_id
     WHERE last_seen >= ?1 AND link_credentials.guild_id = ?2 AND link_credentials.heartbeat_expires_at > ?3
     ORDER BY problem_title COLLATE NOCASE, last_seen DESC`,
  ).bind(cutoff, guildId, now).all();

  const active = (rows.results || []).filter(
    (row) => isProblemSlug(row.problem_slug) && isDiscordId(row.discord_user_id),
  );

  const lines = [
    "**LeetMesh Activity**",
    "",
    "🟢 Active within the last 5 minutes",
    "",
  ];

  if (active.length === 0) {
    lines.push("No one is actively solving a problem right now.");
  } else {
    const groups = new Map();

    for (const row of active) {
      if (!groups.has(row.problem_slug)) {
        let tags = [];
        try {
          tags = JSON.parse(row.problem_tags || "[]");
        } catch {}

        groups.set(row.problem_slug, {
          slug: row.problem_slug,
          title: escapeDiscordMarkdown(formatProblemTitle(row.problem_title) || row.problem_slug),
          tags: normalizeProblemTags(tags).map((tag) => escapeDiscordMarkdown(tag.name)),
          users: [],
        });
      }

      groups.get(row.problem_slug).users.push(`<@${row.discord_user_id}>`);
    }

    let truncated = false;
    for (const group of groups.values()) {
      const problemLink =
        `[**${group.title}**](https://leetcode.com/problems/${group.slug}/)`;
      const tagLine = group.tags.length ? group.tags.join(" · ") : "";
      const userLine = group.users.join(" | ");
      const block = [problemLink, tagLine, userLine].filter(Boolean).join("\n");

      if (lines.join("\n").length + block.length + 3 > 1880) {
        truncated = true;
        break;
      }

      lines.push(block, "");
    }

    if (truncated) {
      lines.push("…activity list truncated");
    }
  }

  lines.push("", `Last updated: <t:${now}:R>`);
  return lines.join("\n");
}

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function botToken(env) {
  return typeof env.DISCORD_BOT_TOKEN === "string" ? env.DISCORD_BOT_TOKEN.trim() : "";
}

async function discordBotRequest(env, path, options = {}, attempt = 0) {
  const token = botToken(env);
  if (!token) {
    throw new Error("DISCORD_BOT_TOKEN is not configured");
  }

  const response = await fetch("https://discord.com/api/v10" + path, {
    ...options,
    // This Worker's compatibility date rejects redirect: "error" before
    // sending. Never follow a redirect with the bot's Authorization header.
    redirect: "manual",
    headers: {
      "Authorization": `Bot ${token}`,
      "User-Agent": DISCORD_USER_AGENT,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const bodyText = await response.text();
  let body = null;
  try {
    body = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    body = bodyText;
  }

  if (response.status === 429 && attempt < 2) {
    const retryAfterSeconds =
      typeof body?.retry_after === "number"
        ? body.retry_after
        : Number.parseFloat(response.headers.get("Retry-After") || "0");

    if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
      const delay = Math.min(retryAfterSeconds * 1000 + 50, 10000);
      await sleep(delay);
      return discordBotRequest(env, path, options, attempt + 1);
    }
  }

  if (!response.ok) {
    throw discordError(response.status, body?.code);
  }

  return body;
}

async function checkDiscordMembership(env, guildId, discordUserId) {
  if (!isDiscordId(discordUserId)) throw new Error("Invalid stored Discord user ID");

  try {
    await discordBotRequest(env, `/guilds/${guildId}/members/${discordUserId}`);
    return true;
  } catch (error) {
    if (error.status === 404 && error.discordCode === 10007) return false;
    throw error;
  }
}

async function getActivityPanel(channelId, env) {
  return env.DB.prepare(
    `SELECT channel_id, message_id FROM activity_panels
     WHERE channel_id = ?1 AND guild_id = ?2 AND message_id != ''`,
  ).bind(channelId, env.DISCORD_GUILD_ID).first();
}

async function claimActivityPanelCreation(channelId, guildId, env) {
  // Reserve the channel once. Only retry an unfinished creation after one minute.
  return env.DB.prepare(
    `INSERT INTO activity_panels (channel_id, guild_id, message_id, updated_at)
     VALUES (?1, ?2, '', ?3)
     ON CONFLICT(channel_id) DO UPDATE SET updated_at = excluded.updated_at
     WHERE guild_id = excluded.guild_id AND message_id = '' AND updated_at <= excluded.updated_at - 60
     RETURNING updated_at`,
  ).bind(channelId, guildId, unixNow()).first();
}

async function activityPanelPayload(env, guildId) {
  const content = await getActivityPanelContent(env, guildId);
  return {
    content,
    flags: SUPPRESS_EMBEDS,
    embeds: [],
    allowed_mentions: {
      parse: [],
      users: [],
      roles: [],
      replied_user: false,
    },
  };
}

async function refreshActivityPanel(panel, guildId, env, payload) {
  try {
    await discordBotRequest(env, `/channels/${panel.channel_id}/messages/${panel.message_id}`, {
      method: "PATCH",
      body: payload,
    });
  } catch (error) {
    // Deleting the Discord message stops the panel. Only retire that exact
    // message on Unknown Message, never on a permissions or transport failure.
    if (error.status !== 404 || error.discordCode !== 10008) throw error;
    await env.DB.prepare(
      "DELETE FROM activity_panels WHERE channel_id = ?1 AND guild_id = ?2 AND message_id = ?3",
    ).bind(panel.channel_id, guildId, panel.message_id).run();
    return false;
  }

  try {
    await env.DB.prepare(
      "UPDATE activity_panels SET updated_at = ?1 WHERE channel_id = ?2 AND guild_id = ?3 AND message_id = ?4",
    ).bind(unixNow(), panel.channel_id, guildId, panel.message_id).run();
  } catch (error) {
    logPanelError("timestamp update", error);
  }
  return true;
}

async function createActivityPanelFromInteraction(interaction, env) {
  const claimed = await claimActivityPanelCreation(
    interaction.channel_id,
    interaction.guild_id,
    env,
  );

  if (!claimed) {
    await editOriginalInteractionResponse(interaction, env, {
      content: "An activity panel is already being created in this channel. Please wait a moment and try again.",
    });
    await deleteOriginalInteractionResponse(interaction, env).catch((error) => {
      logPanelError("interaction cleanup", error);
    });
    return;
  }

  try {
    const payload = await activityPanelPayload(env, interaction.guild_id);
    const message = await editOriginalInteractionResponse(interaction, env, payload);

    const messageId = message?.id;
    if (!isDiscordId(messageId)) {
      throw new Error("Discord did not return the activity panel message ID");
    }

    const updated = await env.DB.prepare(
      `UPDATE activity_panels SET message_id = ?1, updated_at = ?2
       WHERE channel_id = ?3 AND guild_id = ?4 AND message_id = '' AND updated_at = ?5`,
    ).bind(messageId, unixNow(), interaction.channel_id, interaction.guild_id, claimed.updated_at).run();

    if (Number(updated.meta?.changes || 0) !== 1) {
      throw new Error("Activity panel creation claim was lost");
    }
  } catch (error) {
    await env.DB.prepare(
      "DELETE FROM activity_panels WHERE channel_id = ?1 AND guild_id = ?2 AND message_id = '' AND updated_at = ?3",
    ).bind(interaction.channel_id, interaction.guild_id, claimed.updated_at).run();
    throw error;
  }
}

function refreshFailureMessage(error) {
  const prefix = "I could not refresh the activity panel. ";
  if (error.status === 401 || error.discordCode === 50014) {
    return prefix + "Discord rejected the bot credentials. Ask an administrator to update DISCORD_BOT_TOKEN for this Discord application.";
  }
  if (error.discordCode === 50005) {
    return prefix + "The bot can only edit its own messages. Check that DISCORD_BOT_TOKEN belongs to the application that created the panel.";
  }
  if (error.discordCode === 40333) {
    return prefix + "Discord blocked the bot’s request. Ask the operator to check the Worker’s Discord API access.";
  }
  if (error.status === 403 || error.status === 404) {
    return prefix + "Check the bot’s channel access and permissions to view the channel and send messages.";
  }
  if (error.status === 429) return prefix + "Discord’s rate limit was reached. Try again shortly.";
  return prefix + "Please try again shortly.";
}

async function buildActivityResponse(interaction, env, panel) {
  let refreshed;
  try {
    if (!panel) {
      await createActivityPanelFromInteraction(interaction, env);
      return;
    }
    const payload = JSON.stringify(await activityPanelPayload(env, interaction.guild_id));
    refreshed = await refreshActivityPanel(panel, interaction.guild_id, env, payload);
  } catch (error) {
    logPanelError(panel ? "refresh" : "creation", error);
    await editOriginalInteractionResponse(interaction, env, {
      content: panel
        ? refreshFailureMessage(error)
        : "I could not create the activity panel. Try again shortly. If this persists, check the bot’s channel permissions.",
    });
    return;
  }

  if (!refreshed) {
    await editOriginalInteractionResponse(interaction, env, {
      content: "The panel was deleted. A server administrator can run /activity again to create a new one.",
    });
    return;
  }

  // The channel message is already updated. Resolve the deferred response separately.
  try {
    await deleteOriginalInteractionResponse(interaction, env);
  } catch (error) {
    logPanelError("interaction cleanup", error);
    await editOriginalInteractionResponse(interaction, env, { content: "Activity panel refreshed." });
  }
}

async function refreshActivityPanels(env, guildId) {
  const panels = await env.DB.prepare(
    "SELECT channel_id, message_id FROM activity_panels WHERE guild_id = ?1 AND message_id != ''",
  ).bind(guildId).all();
  const savedPanels = (panels.results || []).filter(
    (panel) => isDiscordId(panel.channel_id) && isDiscordId(panel.message_id),
  );
  if (!savedPanels.length) return;

  const payload = JSON.stringify(await activityPanelPayload(env, guildId));
  for (const panel of savedPanels) {
    try {
      await refreshActivityPanel(panel, guildId, env, payload);
    } catch (error) {
      logPanelError("scheduled refresh", error);
    }
  }
}

function duplicateInteraction() {
  return ephemeralMessage("This interaction was already handled.");
}

async function handleDiscordInteraction(request, env, ctx) {
  const received = await readBody(request, DISCORD_MAX_BODY_BYTES);
  if (received.error) return errorResponse(received.error, received.status);
  const rawBody = received.body;

  let valid;
  try {
    valid = await verifyDiscordRequest(
      request,
      env.DISCORD_PUBLIC_KEY,
      rawBody,
    );
  } catch (error) {
    console.error("Discord signature verification error:", error);
    return json({ error: "Discord verification is not configured correctly" }, 500);
  }

  if (!valid) {
    return json({ error: "Invalid request signature" }, 401);
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (interaction?.type === 1) {
    return json({ type: 1 });
  }

  if (interaction?.type !== 2 && interaction?.type !== 3) {
    return errorResponse("Unsupported interaction type.", 400);
  }

  const guildId = env.DISCORD_GUILD_ID;
  if (!isDiscordId(guildId)) {
    return ephemeralMessage("LeetMesh is not configured for a Discord server.");
  }
  if (interaction.guild_id !== guildId) {
    return ephemeralMessage("Use this LeetMesh integration in its configured Discord server.");
  }
  if (!isDiscordId(interaction.id) || !isDiscordId(interaction.member?.user?.id)) {
    return ephemeralMessage("I could not identify the Discord interaction or server member.");
  }
  if (!env.DB) {
    return ephemeralMessage("LeetMesh database is not configured yet.");
  }

  try {
    return interaction.type === 2
      ? await handleDiscordCommand(interaction, env, ctx)
      : await handleDiscordButton(interaction, env);
  } catch (error) {
    console.error("LeetMesh Discord interaction failed:", error);
    return ephemeralMessage("I could not complete that action. Please try again.");
  }
}

function isAdministrator(interaction) {
  const permissions = interaction.member?.permissions;
  return typeof permissions === "string" && /^[0-9]{1,20}$/.test(permissions) &&
    (BigInt(permissions) & (1n << 3n)) !== 0n;
}

async function handleDiscordCommand(interaction, env, ctx) {
  const commandName = interaction.data?.name;

  if (commandName === "link") {
    if (!isAdministrator(interaction)) {
      return ephemeralMessage("Only Discord administrators can post the LeetMesh linking panel.");
    }
    if (!hasLinkCodeSecret(env)) {
      return ephemeralMessage("LeetMesh linking is not configured yet.");
    }
    if (!await acceptInteraction(env, interaction.id)) return duplicateInteraction();

    return buildLinkPanelResponse();
  }

  if (commandName === "unlink") {
    const result = await unlinkDiscordAccount(env, interaction.id, interaction.member.user.id);
    if (result === "duplicate") return duplicateInteraction();
    return ephemeralMessage(result === "unlinked"
      ? "Your LeetMesh account was unlinked from this server."
      : "You do not have a LeetMesh account linked in this server.");
  }

  if (commandName === "activity") {
    if (!isDiscordId(interaction.channel_id)) {
      return ephemeralMessage("Use /activity in a Discord server channel.");
    }
    if (!await acceptInteraction(env, interaction.id)) return duplicateInteraction();

    if (!isDiscordId(env.DISCORD_APPLICATION_ID) ||
      (interaction.application_id && interaction.application_id !== env.DISCORD_APPLICATION_ID)) {
      return ephemeralMessage("Ask an administrator to set DISCORD_APPLICATION_ID to the Discord application handling this command.");
    }
    // Initial webhook creation can succeed without a bot token, leaving a panel
    // that neither later commands nor cron can refresh.
    if (!botToken(env)) {
      return ephemeralMessage("Ask an administrator to configure the DISCORD_BOT_TOKEN Worker secret for this Discord application.");
    }

    // Bind this command to the panel we authorized. A member refresh must
    // never become a creation if another request retires the message.
    const panel = await getActivityPanel(interaction.channel_id, env);
    if (!panel && !isAdministrator(interaction)) {
      return ephemeralMessage("Ask a server administrator to run /activity here to create the first panel.");
    }
    if (panel && !isDiscordId(panel.message_id)) {
      return ephemeralMessage("This panel has an invalid message ID. Please contact the server administrator.");
    }

    ctx.waitUntil(
      buildActivityResponse(interaction, env, panel).catch((error) => {
        logPanelError("interaction response", error);
      }),
    );

    return json(panel ? { type: 5, data: { flags: 64 } } : { type: 5 });
  }

  return ephemeralMessage("That LeetMesh command is not implemented yet.");
}

async function handleDiscordButton(interaction, env) {
  if (interaction.data?.custom_id !== "leetmesh:generate_link") {
    return ephemeralMessage("That LeetMesh button is not implemented yet.");
  }

  if (!hasLinkCodeSecret(env)) {
    return ephemeralMessage("LeetMesh linking is not configured yet.");
  }

  const code = await generateLinkCode(env, interaction.id, interaction.member.user.id, interaction.guild_id);
  if (!code) return duplicateInteraction();

  return ephemeralMessage([
    "**Your LeetMesh link code**",
    "",
    "`" + code + "`",
    "",
    "Enter this code in the LeetMesh browser extension to link or update your account.",
    "Expires in **10 minutes**.",
  ].join("\n"));
}

const EXTENSION_ROUTES = new Map([
  ["/api/link/claim", handleLinkClaim],
  ["/api/link/status", handleLinkStatus],
  ["/api/link/renew", (request, env, guildId) => handleLinkRenew(
    request, env, guildId, (memberGuildId, memberId) => checkDiscordMembership(env, memberGuildId, memberId),
  )],
  ["/api/link/unlink", handleExtensionUnlink],
  ["/api/activity/heartbeat", handleActivityHeartbeat],
]);

export default {
  async scheduled(_controller, env) {
    const guildId = env.DISCORD_GUILD_ID;
    if (!env.DB || !isDiscordId(guildId)) return;

    const tasks = [cleanEnrollmentData(env)];
    if (botToken(env)) {
      tasks.push(refreshActivityPanels(env, guildId));
    }
    await Promise.all(tasks);
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        name: "LeetMesh API",
        status: "ok",
      });
    }

    if (request.method === "GET" && url.pathname === "/privacy") {
      return privacyPolicyResponse();
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "leetmesh-worker",
        databaseConfigured: Boolean(env.DB),
      });
    }

    const extensionHandler = EXTENSION_ROUTES.get(url.pathname);
    if (extensionHandler) {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      if (request.method === "POST") {
        if (!env.DB || !isDiscordId(env.DISCORD_GUILD_ID)) {
          return errorResponse("This LeetMesh deployment is not configured.", 503);
        }
        return extensionHandler(request, env, env.DISCORD_GUILD_ID);
      }
    }

    if (request.method === "POST" && url.pathname === "/discord/interactions") {
      return handleDiscordInteraction(request, env, ctx);
    }

    return json({ error: "Not found" }, 404);
  },
};
