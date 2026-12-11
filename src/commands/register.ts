import { REST, Routes } from "discord.js";
import { config } from "../config.js";
import { buildSlashCommands } from "./definitions.js";

export async function registerSlashCommands(): Promise<void> {
  const rest = new REST({ version: "10" }).setToken(config.discord.token);
  const body = buildSlashCommands().map((c) => c.toJSON());

  if (config.discord.allowedGuildIds.length > 0) {
    // Clear global commands so there are no duplicate commands in allowed guilds
    await rest.put(Routes.applicationCommands(config.discord.clientId), { body: [] }).catch(() => {});
    for (const guildId of config.discord.allowedGuildIds) {
      await rest.put(Routes.applicationGuildCommands(config.discord.clientId, guildId), {
        body,
      });
      console.log(`[Commands] Registered ${body.length} slash command(s) for guild ${guildId}`);
    }
  } else {
    await rest.put(Routes.applicationCommands(config.discord.clientId), { body });
    console.log(`[Commands] Registered ${body.length} global slash command(s)`);
  }
}
