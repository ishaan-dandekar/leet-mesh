import { errorResponse, json, readJson, unixNow } from "./http.js";

const LINK_CODE_TTL_SECONDS = 10 * 60;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HEARTBEAT_TTL_SECONDS = 30 * 60;
const INTERACTION_TTL_SECONDS = 15 * 60;
const CLAIM_WINDOW_SECONDS = 60;
const CLAIM_ATTEMPTS_PER_WINDOW = 10;
const LINK_CODE_LENGTH = 8;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const PROBLEM_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
const MAX_TITLE_LENGTH = 200;
const MAX_TAG_LENGTH = 64;
const MAX_TAGS = 10;

const INVALID_LINK = "This link expired or was revoked. Use Generate Link Code on the Discord linking panel to reconnect.";
const INVALID_CODE = "This link code is invalid or expired. Use Generate Link Code on the Discord linking panel to get a new one.";

const accountForUnlinkToken = `
  SELECT discord_user_id FROM link_credentials
  WHERE unlink_token_hash = ?1 AND guild_id = ?2
  UNION ALL
  SELECT legacy.discord_user_id FROM link_tokens AS legacy
  WHERE legacy.token_hash = ?1
    AND NOT EXISTS (
      SELECT 1 FROM link_credentials AS current
      WHERE current.discord_user_id = legacy.discord_user_id
    )`;

const eligibleCode = `
  SELECT code.discord_user_id,
    (?1 IS NULL OR code.discord_user_id IN (${accountForUnlinkToken})) AS same_account,
    EXISTS (
      SELECT 1 FROM users
      WHERE leetcode_username COLLATE NOCASE = ?4 AND discord_user_id != code.discord_user_id
    ) AS username_taken
  FROM link_codes AS code
  WHERE code_hash = ?3 AND guild_id = ?2 AND expires_at > CAST(strftime('%s', 'now') AS INTEGER)
    AND claim_id IS NULL`;

const processedInteraction = `
  SELECT 1 FROM discord_interactions WHERE id = ?1 AND nonce = ?2`;

function valueOfString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function encodeHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function generateToken() {
  return encodeHex(crypto.getRandomValues(new Uint8Array(32)));
}

function generateCode() {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(LINK_CODE_LENGTH)),
    (byte) => LINK_CODE_ALPHABET[byte % LINK_CODE_ALPHABET.length],
  ).join("");
}

async function hashToken(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return encodeHex(new Uint8Array(hash));
}

export function hasLinkCodeSecret(env) {
  return typeof env.LINK_CODE_SECRET === "string" && env.LINK_CODE_SECRET.length >= 32;
}

async function keyedHash(secret, purpose, value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const hash = await crypto.subtle.sign("HMAC", key, encoder.encode(purpose + ":" + value));
  return encodeHex(new Uint8Array(hash));
}

function interactionReceipt(env, interactionId, nonce, now) {
  return env.DB.prepare(
    "INSERT OR IGNORE INTO discord_interactions (id, nonce, expires_at) VALUES (?1, ?2, ?3)",
  ).bind(interactionId, nonce, now + INTERACTION_TTL_SECONDS);
}

export async function acceptInteraction(env, interactionId) {
  const result = await interactionReceipt(env, interactionId, generateToken(), unixNow()).run();
  return Number(result.meta?.changes) === 1;
}

export async function generateLinkCode(env, interactionId, discordUserId, guildId) {
  const code = generateCode();
  const codeHash = await keyedHash(env.LINK_CODE_SECRET, "link-code", code);
  const nonce = generateToken();
  const now = unixNow();
  const [receipt] = await env.DB.batch([
    interactionReceipt(env, interactionId, nonce, now),
    env.DB.prepare(
      `INSERT INTO link_codes (code_hash, discord_user_id, guild_id, expires_at)
       SELECT ?3, ?4, ?5, ?6
       WHERE EXISTS (${processedInteraction})
       ON CONFLICT(discord_user_id) DO UPDATE SET
         code_hash = excluded.code_hash,
         guild_id = excluded.guild_id,
         expires_at = excluded.expires_at,
         claim_id = NULL`,
    ).bind(interactionId, nonce, codeHash, discordUserId, guildId, now + LINK_CODE_TTL_SECONDS),
  ]);
  return Number(receipt.meta?.changes) === 1 ? code : null;
}

async function claimRateLimited(request, env, now) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = await keyedHash(env.LINK_CODE_SECRET, "claim-ip", ip);
  const windowStart = now - (now % CLAIM_WINDOW_SECONDS);
  const result = await env.DB.prepare(
    `INSERT INTO link_claim_rate_limits (window_start, bucket, attempts)
     VALUES (?1, ?2, 1)
     ON CONFLICT(window_start, bucket) DO UPDATE SET attempts = attempts + 1
     WHERE attempts < ?3`,
  ).bind(windowStart, bucket, CLAIM_ATTEMPTS_PER_WINDOW).run();

  if (Number(result.meta?.changes) === 1) return null;

  return json({ ok: false, error: "Too many link attempts. Try again shortly." }, 429, {
    "Retry-After": String(windowStart + CLAIM_WINDOW_SECONDS - now),
  });
}

function newHeartbeatCredential(now) {
  return { token: generateToken(), expiresAt: now + HEARTBEAT_TTL_SECONDS };
}

function credentialResponse(user, heartbeat, unlinkToken) {
  return json({
    ok: true,
    leetcodeUsername: user.leetcode_username,
    heartbeatToken: heartbeat.token,
    heartbeatExpiresAt: heartbeat.expiresAt,
    unlinkToken,
  });
}

export async function handleLinkClaim(request, env, guildId) {
  if (!hasLinkCodeSecret(env)) {
    return errorResponse("Linking is not configured.", 503);
  }

  const payload = await readJson(request);
  if (payload.error) return errorResponse(payload.error, payload.status);

  const code = valueOfString(payload.body.code).toUpperCase();
  const username = valueOfString(payload.body.leetcodeUsername);
  const existingToken = valueOfString(payload.body.unlinkToken);

  if (code.length !== LINK_CODE_LENGTH || [...code].some((letter) => !LINK_CODE_ALPHABET.includes(letter))) {
    return errorResponse("Enter the 8-character code from Generate Link Code on the Discord linking panel.", 400);
  }
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(username)) {
    return errorResponse("The detected LeetCode username is invalid.", 400);
  }
  if ("unlinkToken" in payload.body && !TOKEN_PATTERN.test(existingToken)) {
    return errorResponse(INVALID_LINK, 401);
  }

  const now = unixNow();
  const rateLimit = await claimRateLimited(request, env, now);
  if (rateLimit) return rateLimit;

  const newUnlinkToken = generateToken();
  const heartbeat = newHeartbeatCredential(now);
  const [codeHash, unlinkHash, heartbeatHash, existingTokenHash] = await Promise.all([
    keyedHash(env.LINK_CODE_SECRET, "link-code", code),
    hashToken(newUnlinkToken),
    hashToken(heartbeat.token),
    existingToken ? hashToken(existingToken) : null,
  ]);

  // Every link-state mutation in the batch depends on this request reserving the
  // code under its fresh, unique heartbeat hash.
  const [candidates, consumed] = await env.DB.batch([
    env.DB.prepare(eligibleCode).bind(existingTokenHash, guildId, codeHash, username),
    env.DB.prepare(
      `WITH candidate AS (${eligibleCode})
       UPDATE link_codes SET claim_id = ?5
       WHERE code_hash = ?3 AND EXISTS (SELECT 1 FROM candidate WHERE same_account AND NOT username_taken)`,
    ).bind(existingTokenHash, guildId, codeHash, username, heartbeatHash),
    env.DB.prepare(
      `INSERT INTO users (id, discord_user_id, leetcode_username, created_at, updated_at)
       SELECT discord_user_id, discord_user_id, ?3, ?4, ?4 FROM link_codes
       WHERE code_hash = ?1 AND claim_id = ?2
       ON CONFLICT(discord_user_id) DO UPDATE SET
         leetcode_username = excluded.leetcode_username,
         updated_at = excluded.updated_at`,
    ).bind(codeHash, heartbeatHash, username, now),
    env.DB.prepare(
      `INSERT INTO link_credentials
         (discord_user_id, guild_id, heartbeat_token_hash, heartbeat_expires_at, unlink_token_hash, created_at)
       SELECT discord_user_id, guild_id, ?2, ?3, ?4, ?5 FROM link_codes
       WHERE code_hash = ?1 AND claim_id = ?2
       ON CONFLICT(discord_user_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         heartbeat_token_hash = excluded.heartbeat_token_hash,
         heartbeat_expires_at = excluded.heartbeat_expires_at,
         unlink_token_hash = excluded.unlink_token_hash,
         created_at = excluded.created_at`,
    ).bind(codeHash, heartbeatHash, heartbeat.expiresAt, unlinkHash, now),
    env.DB.prepare(
      `DELETE FROM activity WHERE discord_user_id = (
         SELECT discord_user_id FROM link_codes WHERE code_hash = ?1 AND claim_id = ?2
       )`,
    ).bind(codeHash, heartbeatHash),
    env.DB.prepare(
      `DELETE FROM link_tokens WHERE discord_user_id = (
         SELECT discord_user_id FROM link_codes WHERE code_hash = ?1 AND claim_id = ?2
       )`,
    ).bind(codeHash, heartbeatHash),
    env.DB.prepare(
      "DELETE FROM link_codes WHERE code_hash = ?1 AND claim_id = ?2",
    ).bind(codeHash, heartbeatHash),
  ]);

  if (Number(consumed.meta?.changes) === 1) {
    return credentialResponse({ leetcode_username: username }, heartbeat, newUnlinkToken);
  }

  const candidate = candidates.results?.[0];
  if (!candidate) return errorResponse(INVALID_CODE, 404);
  if (!candidate.same_account) {
    return errorResponse("Use a code generated by the Discord account already linked in this browser.", 409);
  }
  return errorResponse("That LeetCode username is already linked to another Discord account.", 409);
}

async function readUnlinkToken(request, { legacyField = false } = {}) {
  const payload = await readJson(request);
  if (payload.error) return { response: errorResponse(payload.error, payload.status) };

  const token = valueOfString(payload.body.unlinkToken ?? (legacyField ? payload.body.linkToken : null));
  return TOKEN_PATTERN.test(token) ? { token } : { response: errorResponse(INVALID_LINK, 401) };
}

// A departed member may still have a valid unlink credential. Only discard it
// when the mapping itself is gone or the credential has been replaced.
function invalidLinkResponse() {
  return json({ ok: false, code: "INVALID_LINK", error: INVALID_LINK }, 401);
}

export async function handleLinkStatus(request, env, guildId) {
  const { token, response } = await readUnlinkToken(request);
  if (response) return response;

  const user = await env.DB.prepare(
    `SELECT 1 FROM users WHERE discord_user_id IN (${accountForUnlinkToken})`,
  ).bind(await hashToken(token), guildId).first();
  return user ? json({ ok: true }) : invalidLinkResponse();
}

export async function handleExtensionUnlink(request, env, guildId) {
  const { token, response } = await readUnlinkToken(request, { legacyField: true });
  if (response) return response;

  // Deleting the user also deletes the dependent rows via the migration's
  // trigger and the credentials table's foreign key.
  const user = await env.DB.prepare(
    `DELETE FROM users WHERE discord_user_id IN (${accountForUnlinkToken}) RETURNING leetcode_username`,
  ).bind(await hashToken(token), guildId).first();

  return user ? json({ ok: true, leetcodeUsername: user.leetcode_username }) : errorResponse(INVALID_LINK, 401);
}

export async function unlinkDiscordAccount(env, interactionId, discordUserId) {
  const nonce = generateToken();
  const [receipt, deletion] = await env.DB.batch([
    interactionReceipt(env, interactionId, nonce, unixNow()),
    env.DB.prepare(
      `DELETE FROM users WHERE discord_user_id = ?3 AND EXISTS (${processedInteraction})
       RETURNING discord_user_id`,
    ).bind(interactionId, nonce, discordUserId),
    env.DB.prepare(
      `DELETE FROM link_codes WHERE discord_user_id = ?3 AND EXISTS (${processedInteraction})`,
    ).bind(interactionId, nonce, discordUserId),
  ]);
  if (Number(receipt.meta?.changes) !== 1) return "duplicate";
  return deletion.results[0]?.discord_user_id === discordUserId ? "unlinked" : "no-link";
}

async function revokeDepartedMember(env, guildId, unlinkHash, userId) {
  const revocationHash = await hashToken(generateToken());
  // Retain the unlink credential, and change the heartbeat hash so an earlier
  // positive membership check cannot overwrite the revocation. For legacy
  // links, move the unlink credential into the new table in its revoked state.
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM activity WHERE discord_user_id = ?3 AND discord_user_id IN (${accountForUnlinkToken})`,
    ).bind(unlinkHash, guildId, userId),
    env.DB.prepare(
      `DELETE FROM link_codes WHERE discord_user_id = ?3 AND discord_user_id IN (${accountForUnlinkToken})`,
    ).bind(unlinkHash, guildId, userId),
    env.DB.prepare(
      `INSERT INTO link_credentials
         (discord_user_id, guild_id, heartbeat_token_hash, heartbeat_expires_at, unlink_token_hash, created_at)
       SELECT discord_user_id, ?2, ?4, 0, ?1, ?5 FROM users
       WHERE discord_user_id = ?3 AND discord_user_id IN (${accountForUnlinkToken})
       ON CONFLICT(discord_user_id) DO UPDATE SET
         heartbeat_token_hash = excluded.heartbeat_token_hash,
         heartbeat_expires_at = 0`,
    ).bind(unlinkHash, guildId, userId, revocationHash, unixNow()),
    removeUpgradedTokens(env, userId, revocationHash),
  ]);
}

function removeUpgradedTokens(env, userId, heartbeatHash) {
  return env.DB.prepare(
    `DELETE FROM link_tokens WHERE discord_user_id = ?1 AND EXISTS (
       SELECT 1 FROM link_credentials WHERE discord_user_id = ?1 AND heartbeat_token_hash = ?2
     )`,
  ).bind(userId, heartbeatHash);
}

export async function handleLinkRenew(request, env, guildId, checkMembership) {
  const { token, response } = await readUnlinkToken(request);
  if (response) return response;

  const unlinkHash = await hashToken(token);
  const user = await env.DB.prepare(
    `SELECT users.discord_user_id, users.leetcode_username, credentials.heartbeat_token_hash
     FROM users
     LEFT JOIN link_credentials AS credentials ON users.discord_user_id = credentials.discord_user_id
     WHERE users.discord_user_id IN (${accountForUnlinkToken})`,
  ).bind(unlinkHash, guildId).first();

  if (!user) return invalidLinkResponse();

  let membership;
  try {
    membership = await checkMembership(guildId, user.discord_user_id);
  } catch {
    return errorResponse("Could not check Discord membership. Try again shortly.", 503);
  }

  if (!membership) {
    await revokeDepartedMember(env, guildId, unlinkHash, user.discord_user_id);
    return errorResponse("This Discord account is no longer a member of the linked server.", 401);
  }

  const now = unixNow();
  const heartbeat = newHeartbeatCredential(now);
  const heartbeatHash = await hashToken(heartbeat.token);
  let result;

  if (user.heartbeat_token_hash) {
    result = await env.DB.prepare(
      `UPDATE link_credentials SET heartbeat_token_hash = ?1, heartbeat_expires_at = ?2
       WHERE discord_user_id = ?3 AND guild_id = ?4 AND unlink_token_hash = ?5 AND heartbeat_token_hash = ?6`,
    ).bind(heartbeatHash, heartbeat.expiresAt, user.discord_user_id, guildId, unlinkHash, user.heartbeat_token_hash).run();
  } else {
    [result] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO link_credentials
           (discord_user_id, guild_id, heartbeat_token_hash, heartbeat_expires_at, unlink_token_hash, created_at)
         SELECT users.discord_user_id, ?2, ?4, ?5, ?1, ?6 FROM users
         WHERE users.discord_user_id = ?3 AND users.discord_user_id IN (${accountForUnlinkToken})
         ON CONFLICT(discord_user_id) DO NOTHING`,
      ).bind(unlinkHash, guildId, user.discord_user_id, heartbeatHash, heartbeat.expiresAt, now),
      removeUpgradedTokens(env, user.discord_user_id, heartbeatHash),
    ]);
  }

  if (Number(result.meta?.changes) !== 1) {
    return errorResponse("The link changed during renewal. Try again with the current link.", 409);
  }

  return credentialResponse(user, heartbeat, token);
}

export function isProblemSlug(value) {
  return typeof value === "string" && PROBLEM_SLUG_PATTERN.test(value);
}

function boundedDisplayText(value, limit) {
  if (typeof value !== "string") return "";
  return value.slice(0, limit).replace(/[\p{C}\s]+/gu, " ").trim();
}

export function formatProblemTitle(value) {
  return boundedDisplayText(value, MAX_TITLE_LENGTH);
}

export function normalizeProblemTags(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_TAGS).flatMap((tag) => {
    const name = boundedDisplayText(tag?.name, MAX_TAG_LENGTH);
    if (!name) return [];
    const slug = valueOfString(tag?.slug);
    return [{ name, slug: slug.length <= MAX_TAG_LENGTH && isProblemSlug(slug) ? slug : "" }];
  });
}

export async function handleActivityHeartbeat(request, env, guildId) {
  const payload = await readJson(request, 8192);
  if (payload.error) return errorResponse(payload.error, payload.status);

  const { heartbeatToken, problemSlug, problemTitle, problemTags } = payload.body;
  const token = valueOfString(heartbeatToken);
  const slug = valueOfString(problemSlug);
  const title = formatProblemTitle(problemTitle);

  if (!TOKEN_PATTERN.test(token)) return errorResponse(INVALID_LINK, 401);
  if (!isProblemSlug(slug) || !title) return errorResponse("Invalid problem details.", 400);

  const tokenHash = await hashToken(token);
  const activity = await env.DB.prepare(
    `INSERT INTO activity (discord_user_id, leetcode_username, problem_slug, problem_title, problem_tags, last_seen)
     SELECT credentials.discord_user_id, users.leetcode_username, ?3, ?4, ?5, CAST(strftime('%s', 'now') AS INTEGER)
     FROM link_credentials AS credentials
     JOIN users ON users.discord_user_id = credentials.discord_user_id
     WHERE credentials.heartbeat_token_hash = ?1 AND credentials.guild_id = ?2
       AND credentials.heartbeat_expires_at > CAST(strftime('%s', 'now') AS INTEGER)
     ON CONFLICT(discord_user_id) DO UPDATE SET
       leetcode_username = excluded.leetcode_username,
       problem_slug = excluded.problem_slug,
       problem_title = excluded.problem_title,
       problem_tags = excluded.problem_tags,
       last_seen = excluded.last_seen
     RETURNING leetcode_username, last_seen`,
  ).bind(tokenHash, guildId, slug, title, JSON.stringify(normalizeProblemTags(problemTags))).first();

  return activity
    ? json({ ok: true, leetcodeUsername: activity.leetcode_username, lastSeen: activity.last_seen })
    : errorResponse(INVALID_LINK, 401);
}

export async function cleanEnrollmentData(env) {
  const now = unixNow();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM link_codes WHERE expires_at <= ?1").bind(now),
    env.DB.prepare("DELETE FROM discord_interactions WHERE expires_at <= ?1").bind(now),
    env.DB.prepare("DELETE FROM link_claim_rate_limits WHERE window_start < ?1").bind(now - CLAIM_WINDOW_SECONDS),
  ]);
}
