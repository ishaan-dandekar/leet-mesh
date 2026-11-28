const LINK_CODE_TTL_SECONDS = 10 * 60;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ACTIVITY_ACTIVE_WINDOW_SECONDS = 5 * 60;
const IDENTITY_CACHE_TTL_SECONDS = 30 * 60;
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const json = (body, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });

const ephemeralMessage = (content) =>
  json({
    type: 4,
    data: {
      content,
      flags: 64,
    },
  });

const deferredEphemeralResponse = () =>
  json({
    type: 5,
    data: {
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
    <p class="muted">Last updated: November 28, 2026</p>

    <p>
      LeetMesh is a Discord-integrated companion for LeetCode communities.
      This page describes data handled by a LeetMesh deployment. The operator
      of the Worker serving this page controls that backend and its data. If
      it is an independently operated community deployment, the LeetMesh
      project maintainer does not have access to it.
    </p>

    <h2>Data we handle</h2>
    <p>LeetMesh may handle the following information:</p>
    <ul>
      <li><strong>LeetCode account information:</strong> your LeetCode username as reported by the signed-in LeetCode page.</li>
      <li><strong>Discord account information:</strong> your Discord user ID used to maintain the Discord-to-LeetCode account link.</li>
      <li><strong>LeetCode activity:</strong> the slug, title, topic tags, and timestamp of a recently visited LeetCode problem.</li>
      <li><strong>Link authentication data:</strong> a generated link token is stored locally by the extension; the backend stores only a SHA-256 hash of that token.</li>
      <li><strong>Activity panel metadata:</strong> Discord channel, guild, and message IDs needed to maintain the persistent activity panel.</li>
    </ul>

    <h2>How we use this data</h2>
    <p>
      The backend uses this data to provide LeetMesh's core features:
      linking a LeetCode account to Discord, authenticating extension requests,
      recording recent LeetCode activity, grouping users by problem and topic,
      updating the LeetMesh activity panel in Discord, and providing the linked
      Discord-to-LeetCode identity mapping to an authorized community bot when
      that integration is enabled.
    </p>

    <h2>What we do not collect</h2>
    <p>
      LeetMesh does not collect or transmit your LeetCode password, LeetCode
      session cookies, solution code, keystrokes, or general browsing history.
      The extension only tracks LeetCode problem-page visits needed for its
      activity feature.
    </p>

    <h2>Storage and service providers</h2>
    <p>
      Extension data is stored locally using Chrome extension storage.
      Backend data is stored in the operator's configured hosting account,
      such as Cloudflare Workers and Cloudflare D1.
      Discord is used to provide the community interface and activity panel.
      LeetCode is accessed from the browser to read the signed-in username and
      problem metadata required by the extension.
    </p>

    <h2>Data sharing</h2>
    <p>
      The extension sends data to the community backend configured by the
      user, and the backend sends activity-panel content to Discord. Each
      backend is operated by the person or organization that deployed this
      instance. That operator controls its backend and data; the project
      maintainer has no access to independently operated deployments.
      If the optional identity export is enabled, the operator may provide the
      Discord user ID and linked LeetCode username to an authorized community
      integration.
    </p>

    <h2>Data retention and deletion</h2>
    <p>
      Recent activity is stored with a timestamp and is considered active only
      for a short period. Users can unlink from the LeetMesh extension, which
      requests removal of the Discord-to-LeetCode mapping, link tokens, link
      codes, and current activity record associated with that link. Contact
      the community operator for data questions or requests about its backend.
    </p>

    <h2>Security</h2>
    <p>
      Requests between the extension and backend use HTTPS. The raw link token
      is not stored in the backend database; only its SHA-256 hash is stored.
      Discord interaction requests are signature-verified by the backend.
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
    },
  );

  if (!response.ok && response.status !== 404) {
    const responseBody = await response.text();
    throw new Error(
      "Discord response deletion failed: " +
        response.status +
        " " +
        responseBody,
    );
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
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );

  const responseBody = await response.text();

  if (!response.ok) {
    throw new Error(
      "Discord response edit failed: " +
        response.status +
        " " +
        responseBody,
    );
  }

  try {
    return responseBody ? JSON.parse(responseBody) : null;
  } catch {
    return null;
  }
}

function randomLinkCode(length = 8) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => LINK_CODE_ALPHABET[byte % LINK_CODE_ALPHABET.length]).join("");
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
function hexToBytes(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error("Invalid hexadecimal value");
  }

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function verifyDiscordRequest(request, publicKeyHex, rawBody) {
  if (!publicKeyHex) {
    throw new Error("DISCORD_PUBLIC_KEY is not configured");
  }

  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (!signature || !timestamp) {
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

async function generateLinkCode(interaction, env) {
  if (!env.DB) {
    return { error: "LeetMesh is connected, but its database is not configured yet." };
  }

  const discordUserId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!discordUserId) {
    return { error: "I could not determine your Discord user ID." };
  }

  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + LINK_CODE_TTL_SECONDS;

  await env.DB.prepare(
    "DELETE FROM link_codes WHERE discord_user_id = ?1 OR expires_at <= ?2",
  ).bind(discordUserId, now).run();

  let code = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = randomLinkCode();
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO link_codes (code, discord_user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
    ).bind(candidate, discordUserId, now, expiresAt).run();

    if (result.meta?.changes === 1) {
      code = candidate;
      break;
    }
  }

  if (!code) {
    return { error: "I could not generate a unique link code. Please try again." };
  }

  return { code };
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
        "Click the button below to generate a one-time linking code.",
        "The code is shown only to you and expires in **10 minutes**.",
      ].join("\n"),
      components: [LINK_BUTTON_COMPONENT],
    },
  });
}

async function handleLinkClaim(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "Database is not configured." }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON." }, 400);
  }

  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const leetcodeUsername =
    typeof body.leetcodeUsername === "string" ? body.leetcodeUsername.trim() : "";

  if (!/^[A-Z0-9]{8}$/.test(code)) {
    return json({ ok: false, error: "Enter the 8-character LeetMesh code from Discord." }, 400);
  }

  if (!/^[A-Za-z0-9_-]{1,30}$/.test(leetcodeUsername)) {
    return json({ ok: false, error: "The detected LeetCode username is invalid." }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const link = await env.DB.prepare(
    "SELECT code, discord_user_id, expires_at, used_at FROM link_codes WHERE code = ?1",
  ).bind(code).first();

  if (!link) {
    return json({ ok: false, error: "That link code was not found." }, 404);
  }

  if (link.used_at) {
    return json({ ok: false, error: "That link code has already been used." }, 409);
  }

  if (link.expires_at <= now) {
    return json({ ok: false, error: "That link code has expired. Run /link in Discord to get a new one." }, 410);
  }

  // A fresh Discord link code is enough to prove ownership of the Discord account.
  // If this Discord account already has a LeetCode link, allow the extension to
  // restore that link after reinstall by issuing a fresh token.
  const existingUser = await env.DB.prepare(
    "SELECT id, leetcode_username FROM users WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).first();

  const existingUsername = await env.DB.prepare(
    "SELECT discord_user_id FROM users WHERE leetcode_username = ?1",
  ).bind(leetcodeUsername).first();

  if (existingUsername && existingUsername.discord_user_id !== link.discord_user_id) {
    return json({ ok: false, error: "That LeetCode account is already linked to another Discord account." }, 409);
  }

  if (existingUser) {
    await env.DB.prepare(
      "UPDATE users SET leetcode_username = ?1, updated_at = ?2 WHERE discord_user_id = ?3",
    ).bind(leetcodeUsername, now, link.discord_user_id).run();
  } else {
    await env.DB.prepare(
      "INSERT INTO users (id, discord_user_id, leetcode_username, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
    ).bind(link.discord_user_id, link.discord_user_id, leetcodeUsername, now, now).run();
  }

  const consumed = await env.DB.prepare(
    "UPDATE link_codes SET used_at = ?1 WHERE code = ?2 AND used_at IS NULL AND expires_at > ?3",
  ).bind(now, code, now).run();

  if (consumed.meta?.changes !== 1) {
    return json({ ok: false, error: "That link code was used by another request. Please generate a new one." }, 409);
  }

  const linkToken = randomToken();
  const tokenHash = await sha256Hex(linkToken);

  await env.DB.prepare(
    "DELETE FROM link_tokens WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).run();

  await env.DB.prepare(
    "INSERT INTO link_tokens (token_hash, discord_user_id, created_at) VALUES (?1, ?2, ?3)",
  ).bind(tokenHash, link.discord_user_id, now).run();

  return json({
    ok: true,
    leetcodeUsername,
    linkToken,
    restored: Boolean(existingUser),
    message: existingUser
      ? "Existing LeetMesh link restored successfully."
      : "LeetCode account linked successfully.",
  });
}



async function handleExtensionTokenUnlink(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "Database is not configured." }, 500);
  }

  let body;
  try { body = await request.json(); } catch {
    return json({ ok: false, error: "Invalid JSON." }, 400);
  }

  const token = typeof body.linkToken === "string" ? body.linkToken.trim() : "";
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    return json({ ok: false, error: "Your link session is invalid. Link the account again from Discord." }, 401);
  }

  const tokenHash = await sha256Hex(token);
  const tokenRow = await env.DB.prepare(
    "SELECT discord_user_id FROM link_tokens WHERE token_hash = ?1",
  ).bind(tokenHash).first();

  if (!tokenRow) {
    return json({ ok: false, error: "Your link session has expired or was revoked. Link the account again from Discord." }, 401);
  }

  const user = await env.DB.prepare(
    "SELECT leetcode_username FROM users WHERE discord_user_id = ?1",
  ).bind(tokenRow.discord_user_id).first();

  if (!user) {
    await env.DB.prepare(
      "DELETE FROM link_tokens WHERE token_hash = ?1",
    ).bind(tokenHash).run();
    return json({ ok: false, error: "The Discord account is no longer linked." }, 404);
  }

  await env.DB.prepare(
    "DELETE FROM users WHERE discord_user_id = ?1",
  ).bind(tokenRow.discord_user_id).run();
  await env.DB.prepare(
    "DELETE FROM link_tokens WHERE token_hash = ?1",
  ).bind(tokenHash).run();
  await env.DB.prepare(
    "DELETE FROM link_codes WHERE discord_user_id = ?1",
  ).bind(tokenRow.discord_user_id).run();
  await env.DB.prepare(
    "DELETE FROM activity WHERE discord_user_id = ?1",
  ).bind(tokenRow.discord_user_id).run();

  return json({
    ok: true,
    leetcodeUsername: user.leetcode_username,
    message: "LeetCode account unlinked successfully.",
  });
}

async function handleIdentityExport(request, env, ctx) {
  if (!env.IDENTITY_API_SECRET) {
    return json({ ok: false, error: "Identity API is not configured." }, 503);
  }

  const authorization = request.headers.get("Authorization") || "";
  if (authorization !== `Bearer ${env.IDENTITY_API_SECRET}`) {
    return json({ ok: false, error: "Unauthorized." }, 401);
  }

  const cache = caches.default;
  const cacheKey = new Request(new URL("/api/identity", request.url).toString(), {
    method: "GET",
  });

  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  if (!env.DB) {
    return json({ ok: false, error: "Database is not configured." }, 500);
  }

  const result = await env.DB.prepare(
    "SELECT discord_user_id AS discordUserId, leetcode_username AS leetcodeUsername FROM users WHERE leetcode_username IS NOT NULL ORDER BY discord_user_id",
  ).all();

  const response = json({
    ok: true,
    users: result.results || [],
  }, 200, {
    "Cache-Control": `public, max-age=${IDENTITY_CACHE_TTL_SECONDS}`,
  });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

async function handleActivityHeartbeat(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "Database is not configured." }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON." }, 400);
  }

  const linkToken = typeof body.linkToken === "string" ? body.linkToken.trim() : "";
  const leetcodeUsername =
    typeof body.leetcodeUsername === "string"
      ? body.leetcodeUsername.trim()
      : "";
  const problemSlug = typeof body.problemSlug === "string" ? body.problemSlug.trim() : "";
  const problemTitle = typeof body.problemTitle === "string" ? body.problemTitle.trim() : "";
  const problemTags = Array.isArray(body.problemTags)
    ? body.problemTags
        .filter((tag) => tag && typeof tag.name === "string")
        .slice(0, 10)
        .map((tag) => ({ name: tag.name, slug: typeof tag.slug === "string" ? tag.slug : "" }))
    : [];

  if (!/^[0-9a-f]{64}$/i.test(linkToken)) {
    return json({ ok: false, error: "Invalid link session." }, 401);
  }

  if (!/^[A-Za-z0-9_-]{1,100}$/.test(leetcodeUsername)) {
    return json({ ok: false, error: "Invalid LeetCode username." }, 400);
  }

  if (!/^[a-z0-9-]{1,120}$/.test(problemSlug)) {
    return json({ ok: false, error: "Invalid problem." }, 400);
  }

  if (!problemTitle || problemTitle.length > 200) {
    return json({ ok: false, error: "Invalid problem title." }, 400);
  }

  const tokenHash = await sha256Hex(linkToken);
  const tokenRow = await env.DB.prepare(
    "SELECT discord_user_id FROM link_tokens WHERE token_hash = ?1",
  ).bind(tokenHash).first();

  if (!tokenRow) {
    return json({ ok: false, error: "Your link session has expired or was revoked." }, 401);
  }

  const user = await env.DB.prepare(
    "SELECT leetcode_username FROM users WHERE discord_user_id = ?1",
  ).bind(tokenRow.discord_user_id).first();

  if (!user) {
    return json({ ok: false, error: "Your account is no longer linked." }, 401);
  }

  if (user.leetcode_username !== leetcodeUsername) {
    const usernameOwner = await env.DB.prepare(
      "SELECT discord_user_id FROM users WHERE leetcode_username = ?1 AND discord_user_id != ?2",
    ).bind(leetcodeUsername, tokenRow.discord_user_id).first();

    if (usernameOwner) {
      return json({
        ok: false,
        error: "That LeetCode username is already linked to another Discord account.",
      }, 409);
    }

    await env.DB.prepare(
      "UPDATE users SET leetcode_username = ?1, updated_at = ?2 WHERE discord_user_id = ?3",
    ).bind(
      leetcodeUsername,
      Math.floor(Date.now() / 1000),
      tokenRow.discord_user_id,
    ).run();
  }

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO activity (discord_user_id, leetcode_username, problem_slug, problem_title, problem_tags, last_seen)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(discord_user_id) DO UPDATE SET
       leetcode_username = excluded.leetcode_username,
       problem_slug = excluded.problem_slug,
       problem_title = excluded.problem_title,
       problem_tags = excluded.problem_tags,
       last_seen = excluded.last_seen`,
  ).bind(
    tokenRow.discord_user_id,
    leetcodeUsername,
    problemSlug,
    problemTitle,
    JSON.stringify(problemTags),
    now,
  ).run();

  return json({
    ok: true,
    lastSeen: now,
    leetcodeUsername,
  });
}
async function getActivityPanelContent(env) {
  if (!env.DB) {
    return "**LeetMesh Activity**\n\nLeetMesh database is not configured yet.";
  }

  const cutoff = Math.floor(Date.now() / 1000) - ACTIVITY_ACTIVE_WINDOW_SECONDS;
  const rows = await env.DB.prepare(
    `SELECT discord_user_id, problem_slug, problem_title, problem_tags, last_seen
     FROM activity
     WHERE last_seen >= ?1
     ORDER BY problem_title COLLATE NOCASE, last_seen DESC`
  ).bind(cutoff).all();

  const active = rows.results || [];
  const now = Math.floor(Date.now() / 1000);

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
          title: row.problem_title,
          tags: tags.map((tag) => tag.name).filter(Boolean),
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

async function discordBotRequest(env, path, options = {}, attempt = 0) {
  if (!env.DISCORD_BOT_TOKEN) {
    throw new Error("DISCORD_BOT_TOKEN is not configured");
  }

  const response = await fetch("https://discord.com/api/v10" + path, {
    ...options,
    headers: {
      "Authorization": `Bot ${env.DISCORD_BOT_TOKEN}`,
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
    throw new Error(
      "Discord API request failed: " +
        response.status +
        " " +
        (typeof body === "string" ? body : JSON.stringify(body)),
    );
  }

  return body;
}

async function getActivityPanel(channelId, env) {
  if (!env.DB || !channelId) {
    return null;
  }

  return env.DB.prepare(
    "SELECT channel_id, guild_id, message_id, updated_at FROM activity_panels WHERE channel_id = ?1",
  ).bind(channelId).first();
}

async function claimActivityPanelCreation(channelId, guildId, env) {
  const now = Math.floor(Date.now() / 1000);

  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO activity_panels (channel_id, guild_id, message_id, updated_at)
     VALUES (?1, ?2, '', ?3)`,
  ).bind(channelId, guildId || "", now).run();

  if (Number(inserted.meta?.changes || 0) === 1) {
    return true;
  }

  const panel = await getActivityPanel(channelId, env);

  if (!panel || panel.message_id) {
    return false;
  }

  if (now - Number(panel.updated_at || 0) < 60) {
    return false;
  }

  const recovered = await env.DB.prepare(
    `UPDATE activity_panels
     SET guild_id = ?1, updated_at = ?2
     WHERE channel_id = ?3 AND message_id = '' AND updated_at = ?4`,
  ).bind(
    guildId || panel.guild_id || "",
    now,
    channelId,
    panel.updated_at,
  ).run();

  return Number(recovered.meta?.changes || 0) === 1;
}

async function upsertActivityPanel(channelId, guildId, env) {
  if (!env.DB) {
    throw new Error("LeetMesh database is not configured");
  }

  const content = await getActivityPanelContent(env);
  const payload = JSON.stringify({
    content,
    allowed_mentions: {
      parse: [],
      users: [],
      roles: [],
      replied_user: false,
    },
  });

  let panel = await getActivityPanel(channelId, env);

  if (panel?.message_id) {
    try {
      await discordBotRequest(
        env,
        `/channels/${channelId}/messages/${panel.message_id}`,
        {
          method: "PATCH",
          body: payload,
        },
      );

      await env.DB.prepare(
        "UPDATE activity_panels SET updated_at = ?1, guild_id = ?2 WHERE channel_id = ?3",
      ).bind(
        Math.floor(Date.now() / 1000),
        guildId || panel.guild_id || "",
        channelId,
      ).run();

      return { created: false, messageId: panel.message_id };
    } catch (error) {
      if (!String(error.message || error).includes("Discord API request failed: 404")) {
        throw error;
      }

      await env.DB.prepare(
        "DELETE FROM activity_panels WHERE channel_id = ?1",
      ).bind(channelId).run();

      panel = null;
    }
  }

  const message = await discordBotRequest(
    env,
    `/channels/${channelId}/messages`,
    {
      method: "POST",
      body: payload,
    },
  );

  const messageId = message?.id;
  if (!messageId) {
    throw new Error("Discord did not return the activity panel message ID");
  }

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO activity_panels (channel_id, guild_id, message_id, updated_at)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(channel_id) DO UPDATE SET
       guild_id = excluded.guild_id,
       message_id = excluded.message_id,
       updated_at = excluded.updated_at`,
  ).bind(channelId, guildId || "", messageId, now).run();

  return { created: true, messageId };
}

async function createActivityPanelFromInteraction(interaction, env) {
  if (!env.DB) {
    await editOriginalInteractionResponse(interaction, env, {
      content: "LeetMesh database is not configured yet.",
    });
    return;
  }

  const claimed = await claimActivityPanelCreation(
    interaction.channel_id,
    interaction.guild_id,
    env,
  );

  if (!claimed) {
    await editOriginalInteractionResponse(interaction, env, {
      content: "An activity panel is already being created in this channel. Please wait a moment and try again.",
    });
    await deleteOriginalInteractionResponse(interaction, env);
    return;
  }

  try {
    const content = await getActivityPanelContent(env);
    const message = await editOriginalInteractionResponse(interaction, env, {
      content,
      allowed_mentions: {
        parse: [],
        users: [],
        roles: [],
        replied_user: false,
      },
    });

    const messageId = message?.id;
    if (!messageId) {
      throw new Error("Discord did not return the activity panel message ID");
    }

    const now = Math.floor(Date.now() / 1000);
    const updated = await env.DB.prepare(
      `UPDATE activity_panels
       SET guild_id = ?1, message_id = ?2, updated_at = ?3
       WHERE channel_id = ?4 AND message_id = ''`,
    ).bind(
      interaction.guild_id || "",
      messageId,
      now,
      interaction.channel_id,
    ).run();

    if (Number(updated.meta?.changes || 0) !== 1) {
      throw new Error("Activity panel creation claim was lost");
    }
  } catch (error) {
    await env.DB.prepare(
      "DELETE FROM activity_panels WHERE channel_id = ?1 AND message_id = ''",
    ).bind(interaction.channel_id).run();
    throw error;
  }
}

async function buildActivityResponse(interaction, env) {
  const channelId = interaction.channel_id;
  if (!channelId) {
    await editOriginalInteractionResponse(interaction, env, {
      content: "I could not determine the Discord channel for the activity panel.",
    });
    return;
  }

  let hadExistingPanel = false;

  try {
    const panel = await getActivityPanel(channelId, env);
    hadExistingPanel = Boolean(panel?.message_id);

    if (!panel || !panel.message_id) {
      await createActivityPanelFromInteraction(interaction, env);
      return;
    }

    await upsertActivityPanel(channelId, interaction.guild_id, env);
    await deleteOriginalInteractionResponse(interaction, env);
  } catch (error) {
    console.error("LeetMesh activity panel error:", error);

    await editOriginalInteractionResponse(interaction, env, {
      content: hadExistingPanel
        ? "I could not refresh the existing activity panel. Check that the bot has permission to edit messages in this channel and that DISCORD_BOT_TOKEN is configured."
        : "I could not create the activity panel. Check that the bot has permission to send messages in this channel.",
    });
  }
}

async function refreshActivityPanels(env) {
  if (!env.DB || !env.DISCORD_BOT_TOKEN) {
    console.error("Activity panel refresh skipped: database or bot token is not configured");
    return;
  }

  const panels = await env.DB.prepare(
    "SELECT channel_id, message_id FROM activity_panels WHERE message_id != ''",
  ).all();

  const content = await getActivityPanelContent(env);

  for (const panel of panels.results || []) {
    try {
      await discordBotRequest(
        env,
        `/channels/${panel.channel_id}/messages/${panel.message_id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            content,
            allowed_mentions: {
              parse: [],
              users: [],
              roles: [],
              replied_user: false,
            },
          }),
        },
      );

      await env.DB.prepare(
        "UPDATE activity_panels SET updated_at = ?1 WHERE channel_id = ?2",
      ).bind(Math.floor(Date.now() / 1000), panel.channel_id).run();
    } catch (error) {
      if (String(error.message || error).includes("Discord API request failed: 404")) {
        await env.DB.prepare(
          "DELETE FROM activity_panels WHERE channel_id = ?1",
        ).bind(panel.channel_id).run();
      } else {
        console.error("Failed to refresh activity panel:", error);
      }
    }
  }
}

async function handleDiscordInteraction(request, env, ctx) {
  const rawBody = await request.text();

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

  if (interaction.type === 1) {
    return json({ type: 1 });
  }

  if (interaction.type === 2) {
    const commandName = interaction.data?.name;

    if (commandName === "link") {
      const permissions = interaction.member?.permissions;
      const isAdministrator =
        typeof permissions === "string" &&
        (BigInt(permissions) & (1n << 3n)) !== 0n;

      if (!isAdministrator) {
        return ephemeralMessage("Only Discord administrators can post the LeetMesh linking panel.");
      }

      return buildLinkPanelResponse();
    }

    if (commandName === "activity") {
      ctx.waitUntil(
        buildActivityResponse(interaction, env).catch((error) => {
          console.error("LeetMesh /activity background error:", error);
        }),
      );

      return json({ type: 5 });
    }

    return ephemeralMessage("That LeetMesh command is not implemented yet.");
  }

  if (interaction.type === 3) {
    if (interaction.data?.custom_id === "leetmesh:generate_link") {
      try {
        const result = await generateLinkCode(interaction, env);

        if (result.error) {
          return ephemeralMessage(result.error);
        }

        return ephemeralMessage(
          [
            "**Your LeetMesh link code**",
            "",
            "`" + result.code + "`",
            "",
            "Enter this code in the LeetMesh browser extension.",
            "Expires in **10 minutes**.",
          ].join("\n"),
        );
      } catch (error) {
        console.error("LeetMesh link button error:", error);
        return ephemeralMessage("I could not generate your link code. Please try again.");
      }
    }

    return ephemeralMessage("That LeetMesh button is not implemented yet.");
  }

  return json({ error: "Unsupported interaction type" }, 400);
}

export default {
  async scheduled(_controller, env) {
    await refreshActivityPanels(env);
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname === "/api/link/claim") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method === "OPTIONS" && url.pathname === "/api/activity/heartbeat") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method === "OPTIONS" && url.pathname === "/api/link/unlink") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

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


    if (request.method === "GET" && url.pathname === "/api/identity") {
      return handleIdentityExport(request, env, ctx);
    }

    if (request.method === "POST" && url.pathname === "/api/link/claim") {
      return handleLinkClaim(request, env);
    }
    if (request.method === "POST" && url.pathname === "/api/activity/heartbeat") {
      return handleActivityHeartbeat(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/link/unlink") {
      return handleExtensionTokenUnlink(request, env);
    }

    if (request.method === "POST" && url.pathname === "/discord/interactions") {
      return handleDiscordInteraction(request, env, ctx);
    }

    return json({ error: "Not found" }, 404);
  },
};
