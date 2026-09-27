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

const commands = [
  {
    name: "link",
    description: "Post the LeetCode account linking panel",
    default_member_permissions: "8",
  },
  {
    name: "activity",
    description: "See who is actively solving LeetCode problems",
  },

];

const response = await fetch(
  `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
      "User-Agent": "LeetMesh/0.1 (https://github.com/ishaan-dandekar/leet-mesh)",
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
