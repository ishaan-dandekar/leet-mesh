import { readFile } from "node:fs/promises";

const required = ["DISCORD_APPLICATION_ID", "DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID"];

for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing ${name}`);
    process.exit(1);
  }
}

const applicationId = process.env.DISCORD_APPLICATION_ID;
const botToken = process.env.DISCORD_BOT_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!/^[1-9][0-9]{16,19}$/.test(guildId) || BigInt(guildId) > 18446744073709551615n) {
  console.error("DISCORD_GUILD_ID must be a Discord server ID.");
  process.exit(1);
}

const commands = JSON.parse(
  await readFile(new URL("../commands.json", import.meta.url), "utf8"),
);

const response = await fetch(
  `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
      "User-Agent": "DiscordBot (https://github.com/ishaan-dandekar/leet-mesh, 1.0.1)",
    },
    body: JSON.stringify(commands),
  },
);

const body = await response.text();

if (!response.ok) {
  console.error(`Discord returned ${response.status}: ${body}`);
  process.exit(1);
}

console.log("Registered guild commands:");
console.log(body);
