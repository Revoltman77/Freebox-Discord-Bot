import {
  ActionRowBuilder,
  ActivityType,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type AttachmentBuilder,
  type ContainerBuilder,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { config, validateStartupConfig } from "./config.js";
import { registerSlashCommands } from "./commands/register.js";
import { FreeboxClient } from "./freebox/client.js";
import { handleInteraction } from "./handlers/interactions.js";
import { MinePanelClient } from "./minepanel/client.js";
import { DailyReportScheduler } from "./services/dailyReport.js";
import { FirmwareUpdateService } from "./services/firmwareUpdater.js";
import { GraphService } from "./services/graphService.js";
import { McPortSyncService } from "./services/mcPortSync.js";
import { PanelRefresher } from "./services/panelRefresher.js";
import { TelemetryCollector } from "./services/telemetry.js";
import { db } from "./storage/db.js";
import { runtimeSettings } from "./storage/runtimeSettings.js";
import {
  buildFirmwareContainer,
  buildNoticeContainer,
  V2_FLAGS,
} from "./ui/componentsV2.js";
import { WebDashboardServer } from "./web/server.js";

validateStartupConfig();

const fbx = new FreeboxClient();
const minepanel = new MinePanelClient();
const mcPorts = new McPortSyncService(fbx, minepanel);
const telemetry = new TelemetryCollector(fbx, mcPorts);
const firmware = new FirmwareUpdateService(fbx, telemetry, mcPorts);
const graphs = new GraphService(fbx);

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

const panelRefresher = new PanelRefresher(client, fbx, mcPorts, firmware);
const webServer = new WebDashboardServer({
  mcPorts,
  telemetry,
  firmware,
  isDiscordReady: () => client.isReady(),
});

async function sendToChannelOrOwner(opts: {
  channelId: string | null;
  components: ContainerBuilder[];
  files?: AttachmentBuilder[];
  alsoDmOwner?: boolean;
}): Promise<void> {
  const settings = runtimeSettings.get();
  const payload = {
    flags: V2_FLAGS as MessageFlags.IsComponentsV2,
    components: opts.components,
    ...(opts.files?.length ? { files: opts.files } : {}),
  };

  let sentToChannel = false;
  if (opts.channelId) {
    try {
      const ch = await client.channels.fetch(opts.channelId);
      if (ch && ch.isTextBased() && "send" in ch) {
        await ch.send(payload);
        sentToChannel = true;
      }
    } catch (err) {
      console.error(`[Discord] Failed to send to channel ${opts.channelId}:`, err);
    }
  }

  const primaryOwnerId = config.discord.adminUserIds[0];
  if (primaryOwnerId && (opts.alsoDmOwner || (!sentToChannel && settings.dmFallbackEnabled))) {
    try {
      const user = await client.users.fetch(primaryOwnerId);
      await user.send(payload);
    } catch (err) {
      console.error(`[Discord] Failed to DM owner ${primaryOwnerId}:`, err);
    }
  }
}

// Wire Firmware Updater notifications to Discord
firmware.setNotifier({
  async onUpdateDetected(check, calm) {
    const settings = runtimeSettings.get();
    const container = buildFirmwareContainer({
      check,
      calm,
      settings,
      rebootPending: firmware.isRebootPending(),
      isAlert: true,
    });
    await sendToChannelOrOwner({
      channelId: settings.alertChannelId,
      components: [container],
      alsoDmOwner: true, // Important firmware updates always notify the owner directly!
    });
  },

  async onRebootCountdownStart(check, calm, countdownSec) {
    const settings = runtimeSettings.get();
    const cancelRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("fbx:update:cancel_reboot")
        .setLabel("🛑 Annuler le redémarrage")
        .setStyle(ButtonStyle.Danger),
    );
    const container = buildNoticeContainer({
      tone: "warning",
      title: `Mise à jour Freebox automatique dans ${countdownSec}s !`,
      description: [
        `Le réseau est actuellement calme — la Freebox va redémarrer pour passer de **v${check.currentVersion}** à **v${check.latestVersion}**.`,
        `• **Trafic** : \`${calm.trafficKbs.toFixed(0)} Ko/s\` • **Appareils actifs** : \`${calm.activeDevices}\` • **Joueurs MC** : \`${calm.mcPlayers}\``,
        `\nCliquez sur **Annuler** ci-dessous si vous utilisez la connexion en ce moment.`,
      ].join("\n"),
      actionRows: [cancelRow],
    });
    await sendToChannelOrOwner({
      channelId: settings.alertChannelId,
      components: [container],
      alsoDmOwner: true,
    });
  },

  async onRebootResult(outcome) {
    const settings = runtimeSettings.get();
    const upgraded =
      outcome.success &&
      outcome.newVersion &&
      outcome.newVersion !== outcome.previousVersion;
    const container = buildNoticeContainer({
      tone: outcome.success ? "success" : "error",
      title: upgraded
        ? `Freebox mise à jour avec succès (v${outcome.newVersion}) !`
        : outcome.success
          ? `Freebox de retour en ligne (v${outcome.newVersion})`
          : "Échec / délai dépassé après redémarrage Freebox",
      description: outcome.success
        ? [
            `• **Ancienne version** : \`v${outcome.previousVersion}\``,
            `• **Version actuelle** : \`v${outcome.newVersion}\``,
            `• **Durée de redémarrage** : \`${outcome.elapsedSec}s\``,
            upgraded ? "\n🎉 Votre Freebox Server est désormais parfaitement à jour !" : "",
          ]
            .filter(Boolean)
            .join("\n")
        : `Erreur : \`${outcome.error ?? "inconnue"}\` (après ${outcome.elapsedSec}s).`,
    });
    await sendToChannelOrOwner({
      channelId: settings.alertChannelId,
      components: [container],
      alsoDmOwner: true,
    });
  },
});

// Wire Minecraft port events to optional Discord notifications channel
mcPorts.onAlert(async (ev) => {
  const settings = runtimeSettings.get();
  if (!settings.mcPortsChannelId) return;
  const tone =
    ev.action === "auto_stop"
      ? "warning"
      : ev.action === "close"
        ? "info"
        : "success";
  await sendToChannelOrOwner({
    channelId: settings.mcPortsChannelId,
    components: [
      buildNoticeContainer({
        tone,
        title: `Ports Minecraft — ${ev.serverName}`,
        description: ev.details,
      }),
    ],
  });
});

// Wire Daily Traffic Digest scheduler
const dailyReport = new DailyReportScheduler(async (dateStr) => {
  const settings = runtimeSettings.get();
  const { container, attachment } = await graphs.buildDailyDigestResponse(dateStr);
  await sendToChannelOrOwner({
    channelId: settings.reportChannelId,
    components: [container],
    files: [attachment],
  });
});

// Strict Allowed Guilds Guard
async function enforceGuildAllowlist(): Promise<void> {
  if (config.discord.allowedGuildIds.length === 0) return;
  for (const guild of client.guilds.cache.values()) {
    if (!config.discord.allowedGuildIds.includes(guild.id)) {
      console.log(`[Security] Leaving unauthorized guild: ${guild.name} (${guild.id})`);
      await guild.leave().catch((err) => {
        console.error(`[Security] Failed to leave guild ${guild.id}:`, err);
      });
    }
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(
    `[Discord] Logged in as ${readyClient.user.tag} (${readyClient.user.id}) — Guilds: ${readyClient.guilds.cache.size}`,
  );
  readyClient.user.setActivity(config.discord.botActivity, {
    type: ActivityType.Watching,
  });

  await enforceGuildAllowlist();
  await registerSlashCommands().catch((err) => {
    console.error("[Commands] Failed to register slash commands:", err);
  });

  // Start background services
  mcPorts.start();
  telemetry.start();
  firmware.start();
  dailyReport.start();
  panelRefresher.start();
  webServer.start();
});

client.on(Events.GuildCreate, async (guild) => {
  if (
    config.discord.allowedGuildIds.length > 0 &&
    !config.discord.allowedGuildIds.includes(guild.id)
  ) {
    console.log(`[Security] Auto-leaving newly joined unauthorized guild: ${guild.name} (${guild.id})`);
    await guild.leave().catch(() => {});
  }
});

client.on(Events.InteractionCreate, (interaction) => {
  void handleInteraction(interaction, {
    fbx,
    mcPorts,
    firmware,
    graphs,
  });
});

function shutdown(signal: string): void {
  console.log(`\n[FreeBot] Received ${signal}, shutting down cleanly...`);
  mcPorts.stop();
  telemetry.stop();
  firmware.stop();
  dailyReport.stop();
  panelRefresher.stop();
  webServer.stop();
  void client.destroy();
  db.close();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

client.login(config.discord.token).catch((err) => {
  console.error("[Discord] Login failed:", err);
  process.exit(1);
});
