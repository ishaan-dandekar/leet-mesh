const LINK_CODE_TTL_SECONDS = 10 * 60;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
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

async function handleLinkCommand(interaction, env) {
  if (!env.DB) {
    return ephemeralMessage("LeetMesh is connected, but its database is not configured yet.");
  }

  const discordUserId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!discordUserId) {
    return ephemeralMessage("I couldn't determine your Discord user ID.");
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
    return ephemeralMessage("I couldn't generate a unique link code. Please try again.");
  }

  return ephemeralMessage(
    [
      "**LeetMesh account linking**",
      "",
      `Your one-time code is **${code}**.`,
      "It expires in **10 minutes**.",
      "",
      "Open a LeetCode problem page while signed in, open the LeetMesh extension, and enter this code.",
      "If you linked the wrong Discord account, run **/unlink** here first, then run **/link** from the correct Discord account.",
    ].join("\n"),
  );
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

  const existingUsername = await env.DB.prepare(
    "SELECT discord_user_id FROM users WHERE leetcode_username = ?1",
  ).bind(leetcodeUsername).first();

  if (existingUsername && existingUsername.discord_user_id !== link.discord_user_id) {
    return json({ ok: false, error: "That LeetCode account is already linked to another Discord account." }, 409);
  }

  const existingUser = await env.DB.prepare(
    "SELECT id FROM users WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).first();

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
    message: "LeetCode account linked successfully.",
  });
}



async function handleUnlinkCommand(interaction, env) {
  if (!env.DB) {
    return ephemeralMessage("LeetMesh is connected, but its database is not configured yet.");
  }

  const discordUserId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!discordUserId) {
    return ephemeralMessage("I could not determine your Discord user ID.");
  }

  const existingUser = await env.DB.prepare(
    "SELECT leetcode_username FROM users WHERE discord_user_id = ?1",
  ).bind(discordUserId).first();

  await env.DB.prepare(
    "DELETE FROM link_codes WHERE discord_user_id = ?1",
  ).bind(discordUserId).run();
  await env.DB.prepare(
    "DELETE FROM link_tokens WHERE discord_user_id = ?1",
  ).bind(discordUserId).run();

  if (!existingUser) {
    return ephemeralMessage(
      [
        "**LeetMesh account linking**",
        "",
        "You do not currently have a LeetCode account linked to this Discord account.",
        "",
        "Use **/link** when you are ready to link one.",
      ].join("\n"),
    );
  }

  await env.DB.prepare(
    "DELETE FROM users WHERE discord_user_id = ?1",
  ).bind(discordUserId).run();

  return ephemeralMessage(
    [
      "**LeetMesh account unlinked**",
      "",
      "Your Discord account is no longer linked to **" + existingUser.leetcode_username + "**.",
      "",
      "To link again, run **/link** and follow the instructions.",
    ].join("\n"),
  );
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

  return json({
    ok: true,
    leetcodeUsername: user.leetcode_username,
    message: "LeetCode account unlinked successfully.",
  });
}

async function handleExtensionCodeUnlink(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "Database is not configured." }, 500);
  }

  let body;
  try { body = await request.json(); } catch {
    return json({ ok: false, error: "Invalid JSON." }, 400);
  }

  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const leetcodeUsername = typeof body.leetcodeUsername === "string" ? body.leetcodeUsername.trim() : "";

  if (!/^[A-Z0-9]{8}$/.test(code)) {
    return json({ ok: false, error: "Enter the 8-character code generated by /link in the Discord account that is currently linked." }, 400);
  }
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(leetcodeUsername)) {
    return json({ ok: false, error: "The detected LeetCode username is invalid." }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const link = await env.DB.prepare(
    "SELECT code, discord_user_id, expires_at, used_at FROM link_codes WHERE code = ?1",
  ).bind(code).first();

  if (!link || link.used_at || link.expires_at <= now) {
    return json({ ok: false, error: "That /link code is invalid, expired, or already used. Run /link again in the Discord account that is currently linked." }, 409);
  }

  const user = await env.DB.prepare(
    "SELECT leetcode_username FROM users WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).first();

  if (!user) {
    return json({ ok: false, error: "That Discord account is not currently linked." }, 404);
  }

  if (user.leetcode_username !== leetcodeUsername) {
    return json({ ok: false, error: "The detected LeetCode account does not match the account linked to that Discord account." }, 409);
  }

  await env.DB.prepare(
    "DELETE FROM users WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).run();
  await env.DB.prepare(
    "DELETE FROM link_tokens WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).run();
  await env.DB.prepare(
    "DELETE FROM link_codes WHERE discord_user_id = ?1",
  ).bind(link.discord_user_id).run();

  return json({
    ok: true,
    leetcodeUsername,
    message: "LeetCode account unlinked successfully.",
  });
}

async function handleDiscordInteraction(request, env) {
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
      return handleLinkCommand(interaction, env);
    }

    if (commandName === "unlink") {
      return handleUnlinkCommand(interaction, env);
    }

    return ephemeralMessage("That LeetMesh command is not implemented yet.");
  }

  return json({ error: "Unsupported interaction type" }, 400);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname === "/api/link/claim") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        name: "LeetMesh API",
        status: "ok",
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "leetmesh-worker",
        databaseConfigured: Boolean(env.DB),
      });
    }

    if (request.method === "POST" && url.pathname === "/api/link/claim") {
      return handleLinkClaim(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/link/unlink") {
      return handleExtensionTokenUnlink(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/link/unlink-with-code") {
      return handleExtensionCodeUnlink(request, env);
    }

    if (request.method === "POST" && url.pathname === "/discord/interactions") {
      return handleDiscordInteraction(request, env);
    }

    return json({ error: "Not found" }, 404);
  },
};
