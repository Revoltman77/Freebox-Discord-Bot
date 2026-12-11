import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from "discord.js";
import { config } from "../config.js";
import { getHostMac, type FreeboxClient } from "../freebox/client.js";
import type { FirmwareUpdateService } from "../services/firmwareUpdater.js";
import type { GraphService } from "../services/graphService.js";
import type { McPortSyncService } from "../services/mcPortSync.js";
import { db } from "../storage/db.js";
import { runtimeSettings } from "../storage/runtimeSettings.js";
import {
  buildDevicesContainer,
  buildFirmwareContainer,
  buildFullConfigContainer,
  buildMcPortsContainer,
  buildNoticeContainer,
  buildSetupContainer,
  buildStatusOverviewContainer,
  V2_EPHEMERAL_FLAGS,
  V2_FLAGS,
  type ConfigSection,
  type DeviceFilter,
} from "../ui/componentsV2.js";
import { formatDateLocal, formatDateTimeFr } from "../utils/format.js";

export interface BotContext {
  fbx: FreeboxClient;
  mcPorts: McPortSyncService;
  firmware: FirmwareUpdateService;
  graphs: GraphService;
}

function isGuildAllowed(guildId: string | null): boolean {
  if (config.discord.allowedGuildIds.length === 0) return true;
  if (!guildId) return true; // DMs from admin allowed
  return config.discord.allowedGuildIds.includes(guildId);
}

function isAdminUser(interaction: {
  user: { id: string };
  memberPermissions?: Readonly<{ has(perm: bigint): boolean }> | null;
}): boolean {
  if (config.discord.adminUserIds.includes(interaction.user.id)) return true;
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  return false;
}

export async function handleInteraction(
  interaction: Interaction,
  ctx: BotContext,
): Promise<void> {
  if (!isGuildAllowed(interaction.guildId)) {
    if (interaction.isRepliable()) {
      await interaction
        .reply({
          flags: V2_EPHEMERAL_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "error",
              title: "Serveur non autorisé",
              description: "Cette instance FreeBot est restreinte à un serveur privé autorisé.",
            }),
          ],
        })
        .catch(() => {});
    }
    return;
  }

  try {
    if (interaction.isAutocomplete()) {
      await handleAutocomplete(interaction, ctx);
    } else if (interaction.isChatInputCommand()) {
      await handleSlashCommand(interaction, ctx);
    } else if (interaction.isButton()) {
      await handleButton(interaction, ctx);
    } else if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction, ctx);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Interaction] Error:", msg);
    if (interaction.isRepliable()) {
      const container = buildNoticeContainer({
        tone: "error",
        title: "Erreur lors de l'exécution",
        description: `\`${msg.slice(0, 500)}\``,
      });
      if (interaction.deferred || interaction.replied) {
        await interaction
          .editReply({ flags: V2_FLAGS, components: [container], files: [] })
          .catch(() => {});
      } else {
        await interaction
          .reply({ flags: V2_EPHEMERAL_FLAGS, components: [container] })
          .catch(() => {});
      }
    }
  }
}

async function handleAutocomplete(
  interaction: AutocompleteInteraction,
  ctx: BotContext,
): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const query = focused.value.toLowerCase();

  if (focused.name === "serveur") {
    const snap = ctx.mcPorts.getCachedSnapshot();
    const choices = snap.servers
      .filter(
        (s) =>
          s.name.toLowerCase().includes(query) || s.id.toLowerCase().includes(query),
      )
      .slice(0, 25)
      .map((s) => ({
        name: `${s.name} (:${s.port} • ${s.status})`.slice(0, 100),
        value: s.id,
      }));
    await interaction.respond(choices);
    return;
  }

  if (focused.name === "cible") {
    const action = interaction.options.getString("action");
    if (action === "wol") {
      const hosts = await ctx.fbx.getLanHosts("pub").catch(() => []);
      const choices = hosts
        .filter((h) => {
          const mac = getHostMac(h);
          return (
            (h.primary_name || "").toLowerCase().includes(query) ||
            mac.toLowerCase().includes(query)
          );
        })
        .slice(0, 25)
        .map((h) => {
          const mac = getHostMac(h);
          return {
            name: `${h.active ? "🟢" : "⚫"} ${h.primary_name || mac} (${mac})`.slice(0, 100),
            value: mac,
          };
        });
      await interaction.respond(choices);
      return;
    }
    if (action === "vm_start" || action === "vm_stop") {
      const vms = await ctx.fbx.getVms().catch(() => []);
      const choices = vms
        .filter((v) => v.name.toLowerCase().includes(query) || String(v.id).includes(query))
        .slice(0, 25)
        .map((v) => ({
          name: `#${v.id} ${v.name} (${v.status})`.slice(0, 100),
          value: String(v.id),
        }));
      await interaction.respond(choices);
      return;
    }
  }

  await interaction.respond([]);
}

async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<void> {
  if (interaction.commandName === "freebox") {
    await handleFreeboxCommand(interaction, ctx);
  } else if (interaction.commandName === "mcports") {
    await handleMcPortsCommand(interaction, ctx);
  }
}

async function handleFreeboxCommand(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<void> {
  const sub = interaction.options.getSubcommand();

  if (sub === "status") {
    await interaction.deferReply();
    const snapshot = await ctx.fbx.getFullSnapshot();
    const todayStr = formatDateLocal(new Date(), config.timezone);
    const todaySummary = db.getDailyWanSummary(todayStr);
    const container = buildStatusOverviewContainer({
      snapshot,
      firmware: ctx.firmware.getLastCheck(),
      todaySummary,
      mcPorts: ctx.mcPorts.isEnabled() ? ctx.mcPorts.getCachedSnapshot() : null,
    });
    await interaction.editReply({ flags: V2_FLAGS, components: [container] });
    return;
  }

  if (sub === "config") {
    await interaction.deferReply();
    const section = (interaction.options.getString("section") || "all") as ConfigSection;
    const snapshot = await ctx.fbx.getFullSnapshot();
    const container = buildFullConfigContainer(snapshot, section);
    await interaction.editReply({ flags: V2_FLAGS, components: [container] });
    return;
  }

  if (sub === "devices") {
    await interaction.deferReply();
    const filter = (interaction.options.getString("filtre") || "active") as DeviceFilter;
    const hosts = await ctx.fbx.getLanHosts("pub");
    const todayStr = formatDateLocal(new Date(), config.timezone);
    const todayRows = db.getTopDevicesForDate(todayStr, 200);
    const byMac = new Map(todayRows.map((r) => [r.mac.toUpperCase(), r]));
    const container = buildDevicesContainer({
      hosts,
      todayTrafficByMac: byMac,
      filter,
      page: 0,
    });
    await interaction.editReply({ flags: V2_FLAGS, components: [container] });
    return;
  }

  if (sub === "graph") {
    await interaction.deferReply();
    const type = interaction.options.getString("type", true) as
      | "debit"
      | "temp"
      | "trafic"
      | "reseau";
    const periode = interaction.options.getString("periode");
    const { container, attachment } = await ctx.graphs.buildGraphResponse(type, periode);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [container],
      files: [attachment],
    });
    return;
  }

  if (sub === "rapport") {
    await interaction.deferReply();
    let dateInput = (interaction.options.getString("date") || "").trim().toLowerCase();
    let dateStr: string;
    if (!dateInput || dateInput === "aujourd'hui" || dateInput === "today") {
      dateStr = formatDateLocal(new Date(), config.timezone);
    } else if (dateInput === "hier" || dateInput === "yesterday") {
      dateStr = formatDateLocal(new Date(Date.now() - 86400_000), config.timezone);
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
      dateStr = dateInput;
    } else {
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Format de date invalide",
            description: "Utilisez `YYYY-MM-DD` (ex: `2026-12-11`), `hier`, ou laissez vide pour aujourd'hui.",
          }),
        ],
      });
      return;
    }

    const { container, attachment } = await ctx.graphs.buildDailyDigestResponse(dateStr);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [container],
      files: [attachment],
    });
    return;
  }

  if (sub === "update") {
    const action = interaction.options.getString("action") || "check";
    if (action === "reboot" || action === "toggle_auto" || action === "cancel") {
      if (!isAdminUser(interaction)) {
        await interaction.reply({
          flags: V2_EPHEMERAL_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "error",
              title: "Accès administrateur requis",
              description: "Seuls les administrateurs peuvent modifier ou déclencher les mises à jour de la Freebox.",
            }),
          ],
        });
        return;
      }
    }

    if (action === "cancel") {
      const cancelled = ctx.firmware.cancelPendingReboot();
      await interaction.reply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: cancelled ? "success" : "info",
            title: cancelled ? "Redémarrage annulé" : "Aucun redémarrage planifié",
            description: cancelled
              ? "Le redémarrage automatique planifié pour la mise à jour a été annulé."
              : "Aucun compte à rebours de mise à jour n'est actuellement actif.",
          }),
        ],
      });
      return;
    }

    if (action === "reboot") {
      const confirmRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId("fbx:update:reboot_confirm")
          .setLabel("Confirmer le redémarrage maintenant")
          .setEmoji("🔄")
          .setStyle(ButtonStyle.Danger),
      );
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Confirmation de redémarrage Freebox",
            description:
              "Le redémarrage va couper brièvement Internet, le Wi-Fi et les serveurs exposés pendant ~2–4 minutes afin d'installer la mise à jour firmware.",
            actionRows: [confirmRow],
          }),
        ],
      });
      return;
    }

    await interaction.deferReply();
    if (action === "toggle_auto") {
      const cur = runtimeSettings.get().autoUpdateEnabled;
      runtimeSettings.set("auto_update_enabled", !cur);
    }

    const check =
      action === "status" && ctx.firmware.getLastCheck()
        ? ctx.firmware.getLastCheck()!
        : await ctx.firmware.checkNow({ notifyIfAvailable: false, reason: "manual_cmd" });
    const calm = ctx.firmware.evaluateCalmConditions();
    const container = buildFirmwareContainer({
      check,
      calm,
      settings: runtimeSettings.get(),
      rebootPending: ctx.firmware.isRebootPending(),
    });
    await interaction.editReply({ flags: V2_FLAGS, components: [container] });
    return;
  }

  if (sub === "ports") {
    const action = interaction.options.getString("action", true);
    if (action !== "list" && !isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent modifier les redirections de ports NAT.",
          }),
        ],
      });
      return;
    }

    await interaction.deferReply();
    if (action === "list") {
      const snapshot = await ctx.fbx.getFullSnapshot();
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [buildFullConfigContainer(snapshot, "ports")],
      });
      return;
    }

    if (action === "enable" || action === "disable") {
      const ruleId = interaction.options.getInteger("rule_id");
      if (!ruleId) {
        await interaction.editReply({
          flags: V2_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "warning",
              title: "ID requis",
              description: "Spécifiez `rule_id` (visible dans `/freebox ports action:list`).",
            }),
          ],
        });
        return;
      }
      await ctx.fbx.setPortRedirEnabled(ruleId, action === "enable");
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: `Règle NAT #${ruleId} ${action === "enable" ? "activée" : "désactivée"}`,
            description: "La modification a été appliquée immédiatement sur la Freebox.",
          }),
        ],
      });
      return;
    }

    if (action === "delete") {
      const ruleId = interaction.options.getInteger("rule_id");
      if (!ruleId) {
        await interaction.editReply({
          flags: V2_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "warning",
              title: "ID requis",
              description: "Spécifiez `rule_id` à supprimer.",
            }),
          ],
        });
        return;
      }
      await ctx.fbx.deletePortRedir(ruleId);
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: `Règle NAT #${ruleId} supprimée`,
            description: "La règle de redirection a été supprimée de la Freebox.",
          }),
        ],
      });
      return;
    }

    if (action === "add") {
      const wanPort = interaction.options.getInteger("wan_port");
      const lanIp = interaction.options.getString("lan_ip")?.trim();
      const lanPort = interaction.options.getInteger("lan_port") ?? wanPort;
      const proto = (interaction.options.getString("proto") || "tcp") as "tcp" | "udp";
      const comment = interaction.options.getString("comment")?.trim() || `FreeBot ${wanPort}`;

      if (!wanPort || !lanIp || !lanPort) {
        await interaction.editReply({
          flags: V2_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "warning",
              title: "Paramètres incomplets",
              description: "Spécifiez au minimum `wan_port` et `lan_ip` (ex: `192.168.1.94`).",
            }),
          ],
        });
        return;
      }

      const created = await ctx.fbx.createPortRedir({
        enabled: true,
        ip_proto: proto,
        wan_port_start: wanPort,
        wan_port_end: wanPort,
        lan_ip: lanIp,
        lan_port: lanPort,
        comment,
      });
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: "Redirection NAT créée",
            description: `Règle \`#${created.id}\` active : **:${wanPort}/${proto.toUpperCase()}** → \`${lanIp}:${lanPort}\` (*${comment}*).`,
          }),
        ],
      });
      return;
    }
  }

  if (sub === "admin") {
    if (!isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent exécuter des actions système Freebox.",
          }),
        ],
      });
      return;
    }

    const action = interaction.options.getString("action", true);
    const target = interaction.options.getString("cible")?.trim();

    if (action === "reboot") {
      const confirmRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId("fbx:update:reboot_confirm")
          .setLabel("Confirmer le redémarrage Freebox")
          .setEmoji("🔄")
          .setStyle(ButtonStyle.Danger),
      );
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Confirmer le redémarrage de la Freebox ?",
            description:
              "La connexion Internet et le Wi-Fi seront interrompus pendant ~2 à 4 minutes.",
            actionRows: [confirmRow],
          }),
        ],
      });
      return;
    }

    await interaction.deferReply();
    if (action === "wifi_on" || action === "wifi_off") {
      await ctx.fbx.setWifiEnabled(action === "wifi_on");
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: action === "wifi_on" ? "Wi-Fi activé" : "Wi-Fi désactivé",
            description: `Le Wi-Fi de la Freebox vient d'être **${action === "wifi_on" ? "activé" : "coupé"}**.`,
          }),
        ],
      });
      return;
    }

    if (action === "wol") {
      if (!target) {
        await interaction.editReply({
          flags: V2_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "warning",
              title: "Adresse MAC requise",
              description: "Choisissez un appareil dans l'autocomplétion `cible` ou entrez son adresse MAC.",
            }),
          ],
        });
        return;
      }
      await ctx.fbx.wakeOnLan(target);
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: "Paquet Wake-on-LAN envoyé",
            description: `Un Magic Packet WoL a été envoyé vers \`${target}\` via la Freebox.`,
          }),
        ],
      });
      return;
    }

    if (action === "vm_start" || action === "vm_stop") {
      const vmId = Number.parseInt(target ?? "", 10);
      if (!Number.isFinite(vmId)) {
        await interaction.editReply({
          flags: V2_FLAGS,
          components: [
            buildNoticeContainer({
              tone: "warning",
              title: "ID VM requis",
              description: "Choisissez une VM Freebox via l'autocomplétion `cible`.",
            }),
          ],
        });
        return;
      }
      if (action === "vm_start") await ctx.fbx.startVm(vmId);
      else await ctx.fbx.stopVm(vmId);
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: `VM #${vmId} — ${action === "vm_start" ? "Démarrage lancé" : "Arrêt demandé"}`,
            description: "Commande envoyée à l'hyperviseur Freebox OS.",
          }),
        ],
      });
      return;
    }
  }

  if (sub === "panel") {
    if (!isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent déployer un panneau persistant.",
          }),
        ],
      });
      return;
    }

    const type = interaction.options.getString("type", true) as "overview" | "mc-ports";
    await interaction.deferReply();

    let container;
    if (type === "overview") {
      const snapshot = await ctx.fbx.getFullSnapshot();
      const todaySummary = db.getDailyWanSummary(formatDateLocal(new Date(), config.timezone));
      container = buildStatusOverviewContainer({
        snapshot,
        firmware: ctx.firmware.getLastCheck(),
        todaySummary,
        mcPorts: ctx.mcPorts.isEnabled() ? ctx.mcPorts.getCachedSnapshot() : null,
        isLivePanel: true,
      });
    } else {
      const snap = await ctx.mcPorts.syncNow();
      container = buildMcPortsContainer(snap, true);
    }

    const msg = await interaction.editReply({
      flags: V2_FLAGS,
      components: [container],
    });
    if (interaction.guildId) {
      db.saveLivePanel({
        message_id: msg.id,
        channel_id: interaction.channelId,
        guild_id: interaction.guildId,
        panel_type: type,
        created_at: Date.now(),
      });
    }
    return;
  }

  if (sub === "setup") {
    if (!isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent modifier la configuration de FreeBot.",
          }),
        ],
      });
      return;
    }

    const alertCh = interaction.options.getChannel("salon_alertes");
    const reportCh = interaction.options.getChannel("salon_rapport");
    const mcCh = interaction.options.getChannel("salon_mcports");
    const reportTime = interaction.options.getString("heure_rapport")?.trim();
    const fwMorning = interaction.options.getString("heure_fw_matin")?.trim();
    const fwEvening = interaction.options.getString("heure_fw_soir")?.trim();
    const quietWindow = interaction.options.getString("fenetre_calme")?.trim();
    const maxTraffic = interaction.options.getInteger("seuil_trafic_kos");
    const maxDevices = interaction.options.getInteger("seuil_appareils");
    const mcIdle = interaction.options.getInteger("mc_idle_minutes");

    const hhmmRe = /^([01]?\d|2[0-3]):[0-5]\d$/;
    const normalizeTime = (s: string) => {
      const [h, m] = s.split(":");
      return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
    };

    if (alertCh) runtimeSettings.set("alert_channel_id", alertCh.id);
    if (reportCh) runtimeSettings.set("report_channel_id", reportCh.id);
    if (mcCh) runtimeSettings.set("mcports_channel_id", mcCh.id);
    if (reportTime && hhmmRe.test(reportTime)) {
      runtimeSettings.set("daily_report_time", normalizeTime(reportTime));
    }
    if (fwMorning && hhmmRe.test(fwMorning)) {
      runtimeSettings.set("fw_morning_time", normalizeTime(fwMorning));
    }
    if (fwEvening && hhmmRe.test(fwEvening)) {
      runtimeSettings.set("fw_evening_time", normalizeTime(fwEvening));
    }
    if (quietWindow && quietWindow.includes("-")) {
      const [s, e] = quietWindow.split("-").map((x) => x.trim());
      if (hhmmRe.test(s) && hhmmRe.test(e)) {
        runtimeSettings.set("auto_update_quiet_start", normalizeTime(s));
        runtimeSettings.set("auto_update_quiet_end", normalizeTime(e));
      }
    }
    if (maxTraffic !== null) runtimeSettings.set("auto_update_max_traffic_kbs", maxTraffic);
    if (maxDevices !== null) runtimeSettings.set("auto_update_max_active_devices", maxDevices);
    if (mcIdle !== null) runtimeSettings.set("mc_idle_timeout_minutes", mcIdle);

    await interaction.reply({
      flags: V2_FLAGS,
      components: [buildSetupContainer(runtimeSettings.get())],
    });
  }
}

async function handleMcPortsCommand(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<void> {
  const sub = interaction.options.getSubcommand();

  if (sub === "status" || sub === "sync") {
    await interaction.deferReply();
    const snap =
      sub === "sync" ? await ctx.mcPorts.syncNow() : ctx.mcPorts.getCachedSnapshot();
    const finalSnap = snap.lastSyncAt ? snap : await ctx.mcPorts.syncNow();
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [buildMcPortsContainer(finalSnap)],
    });
    return;
  }

  if (sub === "history") {
    const events = db.getRecentPortEvents(20);
    const lines = events.map(
      (e) =>
        `• \`${formatDateTimeFr(e.ts)}\` — **${e.action.toUpperCase()}** ${e.port ? `\`:${e.port}/${e.proto}\`` : ""} — ${e.details}`,
    );
    await interaction.reply({
      flags: V2_FLAGS,
      components: [
        buildNoticeContainer({
          tone: "info",
          title: "Historique des ports Minecraft ↔ Freebox",
          description: lines.join("\n") || "_Aucun événement enregistré pour l'instant._",
        }),
      ],
    });
    return;
  }

  // Remaining subcommands require admin
  if (!isAdminUser(interaction)) {
    await interaction.reply({
      flags: V2_EPHEMERAL_FLAGS,
      components: [
        buildNoticeContainer({
          tone: "error",
          title: "Accès administrateur requis",
          description: "Seuls les administrateurs peuvent modifier les ports ou verrous Minecraft.",
        }),
      ],
    });
    return;
  }

  if (sub === "toggle") {
    await interaction.deferReply();
    const port = interaction.options.getInteger("port", true);
    const etat = interaction.options.getString("etat", true);
    const proto = (interaction.options.getString("proto") || "tcp") as "tcp" | "udp";
    const lockMin = interaction.options.getInteger("verrou_minutes") ?? undefined;
    await ctx.mcPorts.manualTogglePort(port, etat === "open", proto, lockMin);
    const snap = ctx.mcPorts.getCachedSnapshot();
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [buildMcPortsContainer(snap)],
    });
    return;
  }

  if (sub === "extra") {
    const action = interaction.options.getString("action", true);
    const serverId = interaction.options.getString("serveur")?.trim();
    const port = interaction.options.getInteger("port");
    const proto = (interaction.options.getString("proto") || "udp") as "tcp" | "udp";
    const label = interaction.options.getString("label")?.trim() || "";

    if (action === "list") {
      const extras = db.getExtraMcPorts(serverId || undefined);
      const lines = extras.map(
        (e) => `• Serveur \`${e.server_id}\` → **:${e.port}/${e.proto.toUpperCase()}** ${e.label ? `(*${e.label}*)` : ""}`,
      );
      await interaction.reply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "info",
            title: "Ports supplémentaires liés aux serveurs Minecraft",
            description:
              lines.join("\n") ||
              "_Aucun port supplémentaire configuré. Ajoutez-en un pour Simple Voice Chat (UDP 24454), Geyser (UDP 19132) ou BlueMap !_",
          }),
        ],
      });
      return;
    }

    if (!serverId || !port) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Paramètres requis",
            description: "Spécifiez `serveur` et `port`.",
          }),
        ],
      });
      return;
    }

    await interaction.deferReply();
    if (action === "add") {
      db.addExtraMcPort(serverId, port, proto, label);
      await ctx.mcPorts.syncNow();
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: "Port supplémentaire lié",
            description: `Le port **${port}/${proto.toUpperCase()}**${label ? ` (*${label}*)` : ""} suivra désormais automatiquement l'état du serveur \`${serverId}\` sur la Freebox !`,
          }),
        ],
      });
    } else {
      const removed = db.removeExtraMcPort(serverId, port, proto);
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: removed ? "success" : "warning",
            title: removed ? "Port supplémentaire retiré" : "Port introuvable",
            description: removed
              ? `Le port **${port}/${proto.toUpperCase()}** n'est plus synchronisé avec \`${serverId}\`.`
              : "Aucune association correspondante trouvée.",
          }),
        ],
      });
    }
    return;
  }

  if (sub === "lock") {
    await interaction.deferReply();
    const serverId = interaction.options.getString("serveur", true);
    const mode = interaction.options.getString("mode", true);
    const duration = interaction.options.getInteger("duree_minutes");

    if (mode === "protect") {
      db.setMcServerLock({
        serverId,
        lockAutoStop: true,
        expiresAt: duration ? Date.now() + duration * 60_000 : null,
      });
      await ctx.mcPorts.syncNow();
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: "Protection Anti-AutoStop activée",
            description: `Le serveur \`${serverId}\` ne sera **pas** arrêté automatiquement s'il est vide${duration ? ` pendant **${duration} min**` : " (jusqu'à déverrouillage)"}.`,
          }),
        ],
      });
    } else {
      db.setMcServerLock({
        serverId,
        lockAutoStop: false,
        forcePortState: null,
        expiresAt: null,
      });
      await ctx.mcPorts.syncNow();
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "success",
            title: "Mode automatique rétabli",
            description: `Tous les verrous sur \`${serverId}\` ont été levés.`,
          }),
        ],
      });
    }
  }
}

async function handleSelectMenu(
  interaction: StringSelectMenuInteraction,
  ctx: BotContext,
): Promise<void> {
  if (interaction.customId === "fbx:config:select") {
    const section = (interaction.values[0] || "all") as ConfigSection;
    await interaction.deferUpdate();
    const snapshot = await ctx.fbx.getFullSnapshot();
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [buildFullConfigContainer(snapshot, section)],
    });
  }
}

async function handleButton(
  interaction: ButtonInteraction,
  ctx: BotContext,
): Promise<void> {
  const id = interaction.customId;

  if (id === "fbx:refresh:status") {
    await interaction.deferUpdate();
    const snapshot = await ctx.fbx.getFullSnapshot();
    const todaySummary = db.getDailyWanSummary(formatDateLocal(new Date(), config.timezone));
    const isPanel = db.getLivePanels().some((p) => p.message_id === interaction.message.id);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [
        buildStatusOverviewContainer({
          snapshot,
          firmware: ctx.firmware.getLastCheck(),
          todaySummary,
          mcPorts: ctx.mcPorts.isEnabled() ? ctx.mcPorts.getCachedSnapshot() : null,
          isLivePanel: isPanel,
        }),
      ],
    });
    return;
  }

  if (id.startsWith("fbx:view:config:")) {
    const section = (id.split(":")[3] || "all") as ConfigSection;
    await interaction.deferReply();
    const snapshot = await ctx.fbx.getFullSnapshot();
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [buildFullConfigContainer(snapshot, section)],
    });
    return;
  }

  if (id.startsWith("fbx:devices:")) {
    const [, , filterRaw, pageRaw] = id.split(":");
    const filter = (filterRaw || "active") as DeviceFilter;
    const page = Number.parseInt(pageRaw || "0", 10) || 0;
    const isSameView = interaction.message.components.some(
      (c) => JSON.stringify(c).includes("fbx:devices:"),
    );
    if (isSameView) await interaction.deferUpdate();
    else await interaction.deferReply();

    const hosts = await ctx.fbx.getLanHosts("pub");
    const todayRows = db.getTopDevicesForDate(formatDateLocal(new Date(), config.timezone), 200);
    const byMac = new Map(todayRows.map((r) => [r.mac.toUpperCase(), r]));
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [
        buildDevicesContainer({
          hosts,
          todayTrafficByMac: byMac,
          filter,
          page,
        }),
      ],
    });
    return;
  }

  if (id.startsWith("fbx:graph:")) {
    const [, , typeRaw, period] = id.split(":");
    const type = typeRaw as "debit" | "temp" | "trafic" | "reseau";
    const isUpdatingGraph = interaction.message.attachments.size > 0;
    if (isUpdatingGraph) await interaction.deferUpdate();
    else await interaction.deferReply();

    const { container, attachment } = await ctx.graphs.buildGraphResponse(type, period);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [container],
      files: [attachment],
    });
    return;
  }

  if (id === "fbx:report:today") {
    await interaction.deferReply();
    const dateStr = formatDateLocal(new Date(), config.timezone);
    const { container, attachment } = await ctx.graphs.buildDailyDigestResponse(dateStr);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [container],
      files: [attachment],
    });
    return;
  }

  if (id.startsWith("fbx:update:")) {
    const action = id.slice("fbx:update:".length);
    const adminRequired = action !== "check";
    if (adminRequired && !isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent exécuter cette action firmware.",
          }),
        ],
      });
      return;
    }

    if (action === "check") {
      await interaction.deferReply();
      const check = await ctx.firmware.checkNow({ notifyIfAvailable: false, reason: "button" });
      const calm = ctx.firmware.evaluateCalmConditions();
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildFirmwareContainer({
            check,
            calm,
            settings: runtimeSettings.get(),
            rebootPending: ctx.firmware.isRebootPending(),
          }),
        ],
      });
      return;
    }

    if (action === "toggle_auto") {
      await interaction.deferUpdate();
      const cur = runtimeSettings.get().autoUpdateEnabled;
      runtimeSettings.set("auto_update_enabled", !cur);
      const check =
        ctx.firmware.getLastCheck() ??
        (await ctx.firmware.checkNow({ notifyIfAvailable: false, reason: "toggle" }));
      await interaction.editReply({
        flags: V2_FLAGS,
        components: [
          buildFirmwareContainer({
            check,
            calm: ctx.firmware.evaluateCalmConditions(),
            settings: runtimeSettings.get(),
            rebootPending: ctx.firmware.isRebootPending(),
          }),
        ],
      });
      return;
    }

    if (action === "snooze") {
      runtimeSettings.set("snooze_firmware_until", Date.now() + 24 * 3600_000);
      ctx.firmware.cancelPendingReboot();
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "info",
            title: "Mise à jour reportée de 24h",
            description: "Les notifications et le redémarrage automatique sont suspendus pendant 24 heures.",
          }),
        ],
      });
      return;
    }

    if (action.startsWith("ignore:")) {
      const ver = action.slice("ignore:".length);
      runtimeSettings.set("ignored_firmware_version", ver);
      ctx.firmware.cancelPendingReboot();
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "info",
            title: `Version v${ver} ignorée`,
            description: "FreeBot ne vous notifiera plus pour cette version précise.",
          }),
        ],
      });
      return;
    }

    if (action === "cancel_reboot") {
      const ok = ctx.firmware.cancelPendingReboot();
      await interaction.reply({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: ok ? "success" : "info",
            title: ok ? "Redémarrage annulé" : "Aucun redémarrage en attente",
            description: ok
              ? "La Freebox ne redémarrera pas. Le mode auto-update réévaluera plus tard."
              : "Le redémarrage était déjà annulé ou déjà en cours.",
          }),
        ],
      });
      return;
    }

    if (action === "reboot_ask") {
      const confirmRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId("fbx:update:reboot_confirm")
          .setLabel("Oui, redémarrer la Freebox maintenant")
          .setEmoji("🔄")
          .setStyle(ButtonStyle.Danger),
      );
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Confirmer le redémarrage ?",
            description:
              "La Freebox va redémarrer pour appliquer le firmware (~2–4 minutes de coupure réseau).",
            actionRows: [confirmRow],
          }),
        ],
      });
      return;
    }

    if (action === "reboot_confirm") {
      await interaction.update({
        flags: V2_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "warning",
            title: "Redémarrage de la Freebox lancé…",
            description:
              "Ordre `POST /system/reboot/` envoyé ! FreeBot surveille le retour en ligne et vous préviendra dès que la Freebox sera de retour avec sa nouvelle version.",
          }),
        ],
      });
      void ctx.firmware.executeUpdateReboot();
      return;
    }
  }

  if (id.startsWith("fbx:setup:")) {
    if (!isAdminUser(interaction)) {
      await interaction.reply({
        flags: V2_EPHEMERAL_FLAGS,
        components: [
          buildNoticeContainer({
            tone: "error",
            title: "Accès administrateur requis",
            description: "Seuls les administrateurs peuvent modifier les réglages.",
          }),
        ],
      });
      return;
    }
    const cur = runtimeSettings.get();
    if (id === "fbx:setup:toggle_autoupdate") {
      runtimeSettings.set("auto_update_enabled", !cur.autoUpdateEnabled);
    } else if (id === "fbx:setup:toggle_daily") {
      runtimeSettings.set("daily_report_enabled", !cur.dailyReportEnabled);
    } else if (id === "fbx:setup:toggle_mcnotify") {
      runtimeSettings.set("mc_notify_events", !cur.mcNotifyEvents);
    } else if (id === "fbx:setup:toggle_dm") {
      runtimeSettings.set("dm_fallback_enabled", !cur.dmFallbackEnabled);
    }
    await interaction.update({
      flags: V2_FLAGS,
      components: [buildSetupContainer(runtimeSettings.get())],
    });
    return;
  }

  if (id === "mc:sync" || id === "mc:refresh") {
    const isMcMsg = JSON.stringify(interaction.message.components).includes("mc:sync");
    if (isMcMsg) await interaction.deferUpdate();
    else await interaction.deferReply();

    const snap = id === "mc:sync" ? await ctx.mcPorts.syncNow() : await ctx.mcPorts.syncNow();
    const isPanel = db.getLivePanels().some((p) => p.message_id === interaction.message.id);
    await interaction.editReply({
      flags: V2_FLAGS,
      components: [buildMcPortsContainer(snap, isPanel)],
    });
    return;
  }

  if (id === "mc:history") {
    const events = db.getRecentPortEvents(15);
    const lines = events.map(
      (e) =>
        `• \`${formatDateTimeFr(e.ts)}\` — **${e.action.toUpperCase()}** ${e.port ? `\`:${e.port}/${e.proto}\`` : ""} — ${e.details}`,
    );
    await interaction.reply({
      flags: V2_EPHEMERAL_FLAGS,
      components: [
        buildNoticeContainer({
          tone: "info",
          title: "Historique récent des ports Minecraft",
          description: lines.join("\n") || "_Aucun événement enregistré._",
        }),
      ],
    });
  }
}
