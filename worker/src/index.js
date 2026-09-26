const LINK_CODE_TTL_SECONDS = 10 * 60;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const json = (body, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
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
      \`Your one-time code is **\${code}**.\`,
      "It expires in **10 minutes**.",
      "",
      "Use this code in the LeetMesh browser extension to connect your LeetCode account to this Discord account.",
    ].join("\n"),
  );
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

    return ephemeralMessage("That LeetMesh command is not implemented yet.");
  }

  return json({ error: "Unsupported interaction type" }, 400);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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

    if (request.method === "POST" && url.pathname === "/discord/interactions") {
      return handleDiscordInteraction(request, env);
    }

    return json({ error: "Not found" }, 404);
  },
};
