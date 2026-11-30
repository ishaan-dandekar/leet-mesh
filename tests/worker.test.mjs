import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, createHash, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker/src/index.js";

const GUILD = "123456789012345678";
const OTHER_GUILD = "123456789012345679";
const APPLICATION = "123456789012345680";
const MEMBER = "123456789012345681";
const OTHER_MEMBER = "123456789012345682";
const CHANNEL = "123456789012345683";
const OTHER_CHANNEL = "123456789012345684";
const APPROVED_OTHER_GUILD_CHANNEL = "123456789012345685";
const ORIGIN = "https://worker.example";
const migrations = new URL("../worker/migrations/", import.meta.url);
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
const now = () => Math.floor(Date.now() / 1000);

let interactionId = 123456789012350000n;

function database(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of readdirSync(migrations).sort()) {
    sql.exec(readFileSync(new URL(name, migrations), "utf8"));
  }

  function statement(query, args = []) {
    const native = sql.prepare(query);
    return {
      bind: (...values) => statement(query, values),
      execute: () => native.columns().length
        ? { results: native.all(...args), meta: { changes: 0 } }
        : { results: [], meta: { changes: native.run(...args).changes } },
      first: async () => {
        await db.beforeFirst?.(query);
        return native.get(...args) ?? null;
      },
      all: async () => ({ results: native.all(...args) }),
      run: async () => ({ meta: { changes: native.run(...args).changes } }),
    };
  }

  const db = {
    prepare: statement,
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map((item) => item.execute());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db, sql };
}

function fixture(t) {
  const { db, sql } = database(t);
  const env = {
    DB: db,
    DISCORD_APPLICATION_ID: APPLICATION,
    DISCORD_PUBLIC_KEY: publicKey,
    DISCORD_GUILD_ID: GUILD,
    DISCORD_BOT_TOKEN: "synthetic-bot-secret",
    ACTIVITY_CHANNEL_IDS: `${CHANNEL}, ${APPROVED_OTHER_GUILD_CHANNEL}`,
    LINK_CODE_SECRET: randomBytes(32).toString("hex"),
  };
  const pending = [];
  const ctx = { waitUntil: (promise) => pending.push(promise) };

  function interaction(fields, timestamp = now()) {
    const body = JSON.stringify(fields);
    const time = String(timestamp);
    const signature = sign(null, Buffer.from(time + body), keys.privateKey).toString("hex");
    return worker.fetch(new Request(ORIGIN + "/discord/interactions", {
      method: "POST",
      headers: { "X-Signature-Ed25519": signature, "X-Signature-Timestamp": time },
      body,
    }), env, ctx);
  }

  function event(fields) {
    return {
      id: String(interactionId++),
      application_id: APPLICATION,
      guild_id: GUILD,
      channel_id: CHANNEL,
      member: { user: { id: MEMBER }, permissions: "0" },
      token: "synthetic-interaction-token",
      ...fields,
    };
  }

  function post(path, body, ip) {
    return worker.fetch(new Request(ORIGIN + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(ip ? { "CF-Connecting-IP": ip } : {}),
      },
      body: JSON.stringify(body),
    }), env, ctx);
  }

  function button(member = MEMBER) {
    return event({
      type: 3,
      member: { user: { id: member } },
      data: { custom_id: "leetmesh:generate_link" },
    });
  }

  async function issueCode(member) {
    const response = await interaction(button(member));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.data.flags, 64);
    const code = body.data.content.match(/\b[A-Z2-9]{8}\b/)?.[0];
    assert.ok(code, body.data.content);
    return code;
  }

  function claim(code, leetcodeUsername, unlinkToken) {
    return post("/api/link/claim", {
      code,
      leetcodeUsername,
      ...(unlinkToken ? { unlinkToken } : {}),
    });
  }

  async function link(leetcodeUsername = "linked_user", member) {
    const response = await claim(await issueCode(member), leetcodeUsername);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }

  function heartbeat(heartbeatToken) {
    return post("/api/activity/heartbeat", {
      heartbeatToken,
      leetcodeUsername: "ignored-client-input",
      problemSlug: "two-sum",
      problemTitle: "Two Sum",
      problemTags: [{ name: "Arrays", slug: "arrays" }],
    });
  }

  return { db, sql, env, pending, ctx, post, event, interaction, button, issueCode, claim, link, heartbeat };
}

test("signed PING works during setup and stale or unsigned interactions fail", async (t) => {
  const f = fixture(t);
  delete f.env.DISCORD_GUILD_ID;
  const ping = await f.interaction({ type: 1 });
  assert.equal(ping.status, 200);
  assert.deepEqual(await ping.json(), { type: 1 });

  assert.equal((await f.interaction({ type: 1 }, now() - 600)).status, 401);
  const unsigned = await worker.fetch(new Request(ORIGIN + "/discord/interactions", {
    method: "POST",
    body: '{"type":1}',
  }), f.env, f.ctx);
  assert.equal(unsigned.status, 401);
});

test("foreign guilds, direct messages, and invalid guild config cannot enroll or create panels", async (t) => {
  const f = fixture(t);
  for (const guild_id of [undefined, OTHER_GUILD]) {
    const reply = await f.interaction({ ...f.button(), guild_id });
    const body = await reply.json();
    assert.ok(reply.status >= 400 || body.data?.flags === 64);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM link_codes").get().count, 0);
    await f.interaction(f.event({ type: 2, guild_id, data: { name: "activity" } }));
    assert.equal(f.pending.length, 0);
  }

  for (const badGuild of [undefined, 123, "not-a-snowflake"]) {
    f.env.DISCORD_GUILD_ID = badGuild;
    const denied = await f.interaction(f.button());
    const body = await denied.json();
    assert.ok(denied.status >= 400 || body.data?.flags === 64);
    assert.equal((await f.post("/api/link/claim", {})).status, 503);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM link_codes").get().count, 0);
  }
});

test("activity panel publication requires an approved channel and cron filters both guild and channel", async (t) => {
  const f = fixture(t);
  const edited = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    edited.push([String(url), options]);
    return Response.json({ id: "123456789012345686" });
  });
  const activity = f.event({ type: 2, channel_id: OTHER_CHANNEL, data: { name: "activity" } });
  const blocked = await f.interaction(activity);
  assert.equal((await blocked.json()).data.flags, 64);
  assert.equal(f.pending.length, 0);

  const allowed = f.event({ type: 2, data: { name: "activity" } });
  assert.equal((await (await f.interaction(allowed)).json()).type, 5);
  await Promise.all(f.pending);
  assert.equal(edited.length, 1);
  assert.equal(f.sql.prepare("SELECT guild_id FROM activity_panels WHERE channel_id = ?").get(CHANNEL).guild_id, GUILD);

  await f.interaction(allowed);
  await Promise.all(f.pending);
  assert.equal(edited.length, 1);

  const insert = f.sql.prepare("INSERT INTO activity_panels VALUES (?, ?, ?, 0)");
  insert.run(OTHER_CHANNEL, GUILD, "123456789012345687");
  insert.run(APPROVED_OTHER_GUILD_CHANNEL, OTHER_GUILD, "123456789012345688");
  await worker.scheduled({}, f.env, f.ctx);
  assert.equal(edited.length, 2);
  assert.match(edited[1][0], new RegExp(`/channels/${CHANNEL}/messages/`));
  assert.deepEqual(JSON.parse(edited[1][1].body).allowed_mentions.parse, []);
});

test("relink preserves the identity row, requires the same member, and rotates credentials", async (t) => {
  const f = fixture(t);
  const original = await f.link("before");
  await f.link("occupied", OTHER_MEMBER);
  f.sql.prepare("UPDATE users SET id = ?, created_at = ? WHERE discord_user_id = ?").run("legacy-internal-id", 11, MEMBER);
  assert.equal((await f.heartbeat(original.heartbeatToken)).status, 200);

  const otherMemberCode = await f.issueCode(OTHER_MEMBER);
  assert.equal((await f.claim(otherMemberCode, "available", original.unlinkToken)).status, 409);
  const code = await f.issueCode();
  assert.equal((await f.claim(code, "OCCUPIED", original.unlinkToken)).status, 409);
  assert.equal((await f.heartbeat(original.heartbeatToken)).status, 200);

  const result = await f.claim(code, "after", original.unlinkToken);
  assert.equal(result.status, 200, await result.clone().text());
  const updated = await result.json();
  assert.notEqual(updated.unlinkToken, original.unlinkToken);
  assert.notEqual(updated.heartbeatToken, original.heartbeatToken);
  const stored = f.sql.prepare("SELECT * FROM users WHERE discord_user_id = ?").get(MEMBER);
  assert.equal(stored.id, "legacy-internal-id");
  assert.equal(stored.created_at, 11);
  assert.equal(stored.leetcode_username, "after");
  assert.ok(stored.updated_at > 11);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM activity WHERE discord_user_id = ?").get(MEMBER).count, 0);
  assert.equal((await f.heartbeat(original.heartbeatToken)).status, 401);
  const heartbeat = await f.heartbeat(updated.heartbeatToken);
  assert.equal(heartbeat.status, 200);
  assert.equal((await heartbeat.json()).leetcodeUsername, "after");
});

test("concurrent claims for the same code leave only the winning identity and credentials", async (t) => {
  const f = fixture(t);
  const code = await f.issueCode();
  const results = await Promise.all([f.claim(code, "first"), f.claim(code, "second")]);
  const successes = results.filter((response) => response.status === 200);
  assert.equal(successes.length, 1);
  assert.ok(results.some((response) => response.status >= 400));
  const winner = await successes[0].json();
  assert.equal(f.sql.prepare("SELECT leetcode_username FROM users").get().leetcode_username, winner.leetcodeUsername);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM link_credentials").get().count, 1);
  assert.equal((await f.heartbeat(winner.heartbeatToken)).status, 200);
});

test("unlink invalidates a heartbeat that was queued before it reached the database", async (t) => {
  const f = fixture(t);
  const linked = await f.link();
  await f.issueCode();
  await f.heartbeat(linked.heartbeatToken);
  const { promise, resolve } = Promise.withResolvers();
  const { promise: release, resolve: proceed } = Promise.withResolvers();
  f.db.beforeFirst = (query) => {
    if (!/INSERT INTO activity/.test(query)) return;
    resolve();
    return release;
  };
  const heartbeat = f.heartbeat(linked.heartbeatToken);
  await Promise.race([promise, heartbeat.then(() => assert.fail("Heartbeat completed before its write could be held"))]);
  try {
    assert.equal((await f.post("/api/link/unlink", { unlinkToken: linked.unlinkToken })).status, 200);
  } finally {
    proceed();
  }
  assert.equal((await heartbeat).status, 401);
  for (const table of ["users", "activity", "link_tokens", "link_credentials", "link_codes"]) {
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0);
  }
});

test("expired heartbeat can be renewed after membership check, and renewal invalidates the old token", async (t) => {
  const f = fixture(t);
  const legacy = randomBytes(32).toString("hex");
  const legacyHash = createHash("sha256").update(legacy).digest("hex");
  f.sql.prepare("INSERT INTO users VALUES (?, ?, ?, 1, 1)").run("original-id", MEMBER, "existing");
  f.sql.prepare("INSERT INTO link_tokens VALUES (?, ?, 1)").run(legacyHash, MEMBER);
  const checks = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    checks.push(String(url));
    return Response.json({ user: { id: MEMBER } });
  });

  const renew = () => f.post("/api/link/renew", { unlinkToken: legacy });
  const first = await renew();
  assert.equal(first.status, 200, await first.clone().text());
  const upgraded = await first.json();
  assert.equal(upgraded.unlinkToken, legacy);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM link_tokens").get().count, 0);
  assert.equal(f.sql.prepare("SELECT id FROM users").get().id, "original-id");
  assert.equal((await f.heartbeat(upgraded.heartbeatToken)).status, 200);

  f.sql.prepare("UPDATE link_credentials SET heartbeat_expires_at = 0").run();
  assert.equal((await f.heartbeat(upgraded.heartbeatToken)).status, 401);
  const second = await renew();
  assert.equal(second.status, 200);
  const rotated = await second.json();
  assert.notEqual(rotated.heartbeatToken, upgraded.heartbeatToken);
  assert.equal((await f.heartbeat(rotated.heartbeatToken)).status, 200);
  assert.equal((await f.heartbeat(upgraded.heartbeatToken)).status, 401);
  assert.deepEqual(checks, Array(2).fill(`https://discord.com/api/v10/guilds/${GUILD}/members/${MEMBER}`));
});

test("Discord outage preserves access, and a confirmed departure revokes sharing", async (t) => {
  const f = fixture(t);
  const linked = await f.link();
  let discord = { status: 404, code: 10004 };
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: discord.code }, { status: discord.status }));

  const renew = () => f.post("/api/link/renew", { unlinkToken: linked.unlinkToken });
  assert.equal((await renew()).status, 503);
  assert.equal((await f.heartbeat(linked.heartbeatToken)).status, 200);
  discord = { status: 404, code: 10007 };
  assert.equal((await renew()).status, 401);
  assert.equal((await f.heartbeat(linked.heartbeatToken)).status, 401);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM activity").get().count, 0);
  assert.equal((await f.post("/api/link/unlink", { unlinkToken: linked.unlinkToken })).status, 200);
});

test("duplicate Discord interactions cannot regenerate a link code or delete a later link", async (t) => {
  const f = fixture(t);
  const button = f.button();
  const first = await f.interaction(button);
  assert.equal((await first.json()).data.flags, 64);
  const saved = f.sql.prepare("SELECT code_hash FROM link_codes").get().code_hash;
  await f.interaction(button);
  assert.equal(f.sql.prepare("SELECT code_hash FROM link_codes").get().code_hash, saved);
  await f.link();
  await f.link("other", OTHER_MEMBER);

  const unlink = f.event({ type: 2, data: { name: "unlink" } });
  await f.interaction(unlink);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM users WHERE discord_user_id = ?").get(MEMBER).count, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM users WHERE discord_user_id = ?").get(OTHER_MEMBER).count, 1);
  await f.link("reconnected");
  await f.interaction(unlink);
  assert.equal(f.sql.prepare("SELECT leetcode_username FROM users WHERE discord_user_id = ?").get(MEMBER).leetcode_username, "reconnected");
});

test("enrollment bounds request sizes and limits claim attempts per client", async (t) => {
  const f = fixture(t);
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  assert.equal((await f.post("/api/link/claim", { code: "x".repeat(5000) })).status, 413);
  assert.equal((await f.post("/api/link/claim", null)).status, 400);

  const attempt = (ip) => f.post("/api/link/claim", { code: "ABCDEFGH", leetcodeUsername: "test_user" }, ip);
  for (let count = 0; count < 10; count++) {
    assert.equal((await attempt("192.0.2.1")).status, 404);
  }
  const rejected = await attempt("192.0.2.1");
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get("Retry-After"), "60");
  assert.equal((await attempt("192.0.2.2")).status, 404);
  const bucket = f.sql.prepare("SELECT bucket FROM link_claim_rate_limits").get().bucket;
  assert.match(bucket, /^[0-9a-f]{64}$/);
});

test("activity panels escape problem text and bound tags", async (t) => {
  const f = fixture(t);
  const linked = await f.link();
  const messageId = "123456789012345686";
  f.sql.prepare("INSERT INTO activity_panels VALUES (?, ?, ?, 0)").run(CHANNEL, GUILD, messageId);
  const payload = {
    heartbeatToken: linked.heartbeatToken,
    problemSlug: "two-sum",
    problemTitle: "[Two Sum]",
    problemTags: [{ name: "_Arrays_", slug: "arrays" }, ...Array(12).fill({ name: "a".repeat(70) })],
  };
  assert.equal((await f.post("/api/activity/heartbeat", { ...payload, problemSlug: "/two-sum" })).status, 400);
  assert.equal((await f.post("/api/activity/heartbeat", payload)).status, 200);
  const tags = JSON.parse(f.sql.prepare("SELECT problem_tags FROM activity").get().problem_tags);
  assert.equal(tags.length, 10);
  assert.equal(tags[1].name.length, 64);

  let panel;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    panel = JSON.parse(options.body);
    return Response.json({ id: messageId });
  });
  await worker.scheduled({}, f.env, f.ctx);
  assert.ok(panel.content.includes("[**\\[Two Sum\\]**](https://leetcode.com/problems/two-sum/)"));
  assert.ok(panel.content.includes("\\_Arrays\\_"));
  assert.deepEqual(panel.allowed_mentions.parse, []);
});

test("the former public identity export has no route", async (t) => {
  const f = fixture(t);
  const removed = await worker.fetch(new Request(ORIGIN + "/api/identity"), f.env, f.ctx);
  assert.equal(removed.status, 404);
});
