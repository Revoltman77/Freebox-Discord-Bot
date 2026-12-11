import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { config } from "../config.js";
import { extractSystemTemps, getHostMac, getHostPrimaryIpv4 } from "../freebox/client.js";
import type { FreeboxFullSnapshot, FreeboxLanHost } from "../freebox/types.js";
import type { CalmEvaluation, FirmwareCheckResult } from "../services/firmwareUpdater.js";
import type { McPortsSnapshot } from "../services/mcPortSync.js";
import type { DailyWanSummary, DeviceDailyRow, SwitchDailyRow } from "../storage/db.js";
import type { RuntimeConfig } from "../storage/runtimeSettings.js";
import {
  formatBandwidthBps,
  formatBytes,
  formatDateTimeFr,
  formatDbm,
  formatDurationSeconds,
  formatGo,
  formatRateMbps,
  hostTypeIcon,
  progressBar,
  truncateText,
} from "../utils/format.js";

export const V2_FLAGS = MessageFlags.IsComponentsV2 as const;
export const V2_EPHEMERAL_FLAGS = [
  MessageFlags.IsComponentsV2,
  MessageFlags.Ephemeral,
] as const;

export type NoticeTone = "success" | "info" | "warning" | "error";

const TONE_META: Record<NoticeTone, { color: number; emoji: string }> = {
  success: { color: 0x22c55e, emoji: "✅" },
  info: { color: 0x38bdf8, emoji: "ℹ️" },
  warning: { color: 0xf59e0b, emoji: "⚠️" },
  error: { color: 0xef4444, emoji: "❌" },
};

export function buildNoticeContainer(opts: {
  tone: NoticeTone;
  title: string;
  description: string;
  footer?: string;
  actionRows?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}): ContainerBuilder {
  const meta = TONE_META[opts.tone];
  const container = new ContainerBuilder()
    .setAccentColor(meta.color)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### ${meta.emoji} ${opts.title.slice(0, 200)}\n${opts.description.slice(0, 3500)}`,
      ),
    );

  if (opts.actionRows?.length) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    for (const row of opts.actionRows) {
      container.addActionRowComponents(row);
    }
  }
  if (opts.footer) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# ${opts.footer.slice(0, 250)}`),
      );
  }
  return container;
}

// ============================================================================
// 1. FREEBOX LIVE STATUS OVERVIEW
// ============================================================================

export function buildStatusOverviewContainer(opts: {
  snapshot: FreeboxFullSnapshot;
  firmware: FirmwareCheckResult | null;
  todaySummary: DailyWanSummary;
  mcPorts: McPortsSnapshot | null;
  isLivePanel?: boolean;
}): ContainerBuilder {
  const { snapshot, firmware, todaySummary, mcPorts } = opts;
  const sys = snapshot.system;
  const conn = snapshot.connection;
  const temps = extractSystemTemps(sys);
  const modelName =
    sys.model_info?.pretty_name || snapshot.apiVersion?.box_model_name || sys.board_name;

  const activeHosts = snapshot.lanHosts.filter((h) => h.active);
  const wifiCount = activeHosts.filter(
    (h) => h.access_point?.connectivity_type === "wifi",
  ).length;
  const ethCount = activeHosts.length - wifiCount;

  const openRedirs = snapshot.portRedirs.filter((r) => r.enabled).length;
  const runningVms = snapshot.vms.filter((v) => v.status === "running").length;

  const fwBadge = firmware?.updateAvailable
    ? `🟠 **v${sys.firmware_version}** → 🆕 **v${firmware.latestVersion} disponible !**`
    : `🟢 **v${sys.firmware_version}** (à jour)`;

  const accentColor = firmware?.updateAvailable
    ? 0xf59e0b
    : conn.state === "up"
      ? 0x22c55e
      : 0xef4444;

  const ftthLine = snapshot.ftth
    ? `• **Fibre SFP** : ${snapshot.ftth.link ? "🟢 Synchronisée" : "🔴 Hors ligne"} • Rx \`${formatDbm(snapshot.ftth.sfp_pwr_rx)}\` / Tx \`${formatDbm(snapshot.ftth.sfp_pwr_tx)}\` (${snapshot.ftth.sfp_vendor ?? "SFP"})`
    : `• **Média** : \`${conn.media?.toUpperCase() ?? "WAN"}\``;

  const diskLines = snapshot.disks.map((d) => {
    const p = d.partitions?.[0];
    if (p && p.total_bytes) {
      const pct = Math.round(((p.used_bytes ?? 0) / p.total_bytes) * 100);
      return `• **${p.label || d.model || "Disque"}** (${d.type ?? "HDD"}) : \`${progressBar(pct, 10)}\` **${pct}%** (${formatBytes(p.used_bytes)} / ${formatBytes(p.total_bytes)})${d.temp ? ` • \`${d.temp}°C\`` : ""}`;
    }
    return `• **${d.model || "Disque"}** : ${d.state ?? "?"} (${formatBytes(d.total_bytes)})`;
  });

  const mcSummary = mcPorts?.enabled
    ? `🧱 **Ports Minecraft** : **${mcPorts.activeServerCount}/${mcPorts.servers.length}** serveurs actifs • **${mcPorts.totalOnlinePlayers}** joueur(s) • \`mc-router:${mcPorts.mcRouter.port}\` ${mcPorts.mcRouter.ruleEnabled ? "🟢 Ouvert" : "🔒 Fermé"}`
    : null;

  const headerBlock = [
    `## 📡 ${modelName} — Tableau de bord`,
    `> **État** : ${conn.state === "up" ? "🟢 En ligne" : "🔴 Déconnecté"} • **Firmware** : ${fwBadge}`,
    `> **Uptime** : \`${formatDurationSeconds(sys.uptime_val)}\` • **API** : \`v${snapshot.apiVersion?.api_version ?? "?"}\``,
  ].join("\n");

  const netBlock = [
    `### 🌐 Connexion & Trafic`,
    `• **IPv4** : \`${conn.ipv4 || "—"}\` • **Débit Max** : ↓ \`${formatBandwidthBps(conn.bandwidth_down)}\` / ↑ \`${formatBandwidthBps(conn.bandwidth_up)}\``,
    `• **Débit Live** : ↓ **${formatRateMbps(conn.rate_down)}** • ↑ **${formatRateMbps(conn.rate_up)}**`,
    `• **Volume Aujourd'hui** : ↓ **${formatGo(todaySummary.totalDownBytes)}** • ↑ **${formatGo(todaySummary.totalUpBytes)}** *(Total : ${formatGo(todaySummary.totalDownBytes + todaySummary.totalUpBytes)})*`,
    ftthLine,
  ].join("\n");

  const hwBlock = [
    `### 🖥️ Matériel, Réseau Local & Services`,
    `• **Capteurs** : CPU \`${temps.maxCpu ?? "—"}°C\` • Disque \`${temps.hddTemp ?? "—"}°C\` • Ventilateur \`${temps.fanRpm ?? "—"} RPM\``,
    `• **Appareils actifs** : **${activeHosts.length}** / ${snapshot.lanHosts.length} connus *(📶 ${wifiCount} Wi-Fi • 🔌 ${ethCount} Ethernet)*`,
    `• **Wi-Fi** : ${snapshot.wifiConfig?.enabled ? "🟢 Activé" : "🔴 Désactivé"} (${snapshot.wifiAps.map((a) => a.name).join(" / ") || "—"}) • **NAT** : **${openRedirs}/${snapshot.portRedirs.length}** ports ouverts`,
    `• **VMs** : **${runningVms}/${snapshot.vms.length}** actives • **Téléchargements** : ${snapshot.downloadStats?.nb_tasks_downloading ?? 0} en cours`,
    ...(diskLines.length ? diskLines : []),
    ...(mcSummary ? [mcSummary] : []),
  ].join("\n");

  const row1 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:refresh:status")
      .setLabel("Actualiser")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("fbx:view:config:all")
      .setLabel("Config complète")
      .setEmoji("⚙️")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:graph:debit:24h")
      .setLabel("Graph Débit")
      .setEmoji("📈")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:graph:temp:24h")
      .setLabel("Températures")
      .setEmoji("🌡️")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:report:today")
      .setLabel("Rapport du jour")
      .setEmoji("📊")
      .setStyle(ButtonStyle.Success),
  );

  const row2 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:devices:active:0")
      .setLabel("Appareils LAN")
      .setEmoji("💻")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:update:check")
      .setLabel("Vérif. Firmware")
      .setEmoji("🛡️")
      .setStyle(firmware?.updateAvailable ? ButtonStyle.Danger : ButtonStyle.Secondary),
    ...(mcPorts?.enabled
      ? [
          new ButtonBuilder()
            .setCustomId("mc:refresh")
            .setLabel("Ports Minecraft")
            .setEmoji("🧱")
            .setStyle(ButtonStyle.Secondary),
        ]
      : []),
  );

  return new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerBlock))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(netBlock))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(hwBlock))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(row1)
    .addActionRowComponents(row2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# ${opts.isLivePanel ? "Panneau live auto-actualisé" : "FreeBot Vision"} • Mis à jour le ${formatDateTimeFr()}`,
      ),
    );
}

// ============================================================================
// 2. COMPLETE FREEBOX CONFIG INSPECTOR (TABBED)
// ============================================================================

export type ConfigSection =
  | "all"
  | "system"
  | "network"
  | "wifi"
  | "dhcp"
  | "ports"
  | "storage"
  | "vpn";

export function buildFullConfigContainer(
  snapshot: FreeboxFullSnapshot,
  section: ConfigSection = "all",
): ContainerBuilder {
  const sys = snapshot.system;
  const conn = snapshot.connection;
  const temps = extractSystemTemps(sys);
  const modelName =
    sys.model_info?.pretty_name || snapshot.apiVersion?.box_model_name || sys.board_name;

  let body = "";

  if (section === "all" || section === "system") {
    const sensorList = (sys.sensors ?? [])
      .map((s) => `${s.name}: \`${s.value}°C\``)
      .join(" • ");
    const fanList = (sys.fans ?? [])
      .map((f) => `${f.name}: \`${f.value} RPM\``)
      .join(" • ");

    body += [
      `### 🖥️ Système & Matériel`,
      `• **Modèle** : \`${modelName}\` (\`${sys.board_name}\`) • **Firmware** : \`v${sys.firmware_version}\``,
      `• **Série** : \`${sys.serial}\` • **MAC** : \`${sys.mac}\``,
      `• **Uptime** : \`${formatDurationSeconds(sys.uptime_val)}\` • **Stockage principal** : \`${sys.user_main_storage || "—"}\` (${sys.disk_status || "—"})`,
      `• **Capteurs** : ${sensorList || `CPU ${temps.maxCpu ?? "—"}°C`}`,
      `• **Ventilation** : ${fanList || `${temps.fanRpm ?? "—"} RPM`}`,
      `• **API Freebox** : \`v${snapshot.apiVersion?.api_version ?? "?"}\` • Domaine HTTPS : \`${snapshot.apiVersion?.api_domain ?? "—"}\``,
    ].join("\n");
  }

  if (section === "all" || section === "network") {
    if (body) body += "\n\n";
    const cfg = snapshot.connectionConfig;
    const v6 = snapshot.ipv6;
    const portsSummary = snapshot.switchPorts
      .map((p) => {
        const hostCnt = Array.isArray(p.mac_list) ? p.mac_list.length : 0;
        return `${p.link === "up" ? "🟢" : "⚫"} **${p.name}** (${p.link === "up" ? `${p.speed}M ${p.duplex}` : "Down"}${hostCnt ? ` • ${hostCnt} hôte(s)` : ""})`;
      })
      .join("\n");

    body += [
      `### 🌐 Connexion WAN, Fibre & Switch`,
      `• **Statut** : \`${conn.state}\` (${conn.media?.toUpperCase()}) • **IPv4** : \`${conn.ipv4}\` (ports \`${conn.ipv4_port_range?.join("-") ?? "0-65535"}\`)`,
      `• **IPv6** : \`${conn.ipv6 || "—"}\` • Activé : ${v6?.ipv6_enabled ? "✅" : "❌"} • Pare-feu IPv6 : ${v6?.ipv6_firewall ? "🛡️ Actif" : "⚠️ Off"}`,
      `• **Bande passante** : ↓ \`${formatBandwidthBps(conn.bandwidth_down)}\` / ↑ \`${formatBandwidthBps(conn.bandwidth_up)}\``,
      `• **Depuis boot** : ↓ \`${formatGo(conn.bytes_down)}\` • ↑ \`${formatGo(conn.bytes_up)}\``,
      snapshot.ftth
        ? `• **SFP Fibre** : \`${snapshot.ftth.sfp_vendor ?? "?"} ${snapshot.ftth.sfp_model ?? ""}\` (\`${snapshot.ftth.link_type ?? "pon"}\`) • Rx \`${formatDbm(snapshot.ftth.sfp_pwr_rx)}\` / Tx \`${formatDbm(snapshot.ftth.sfp_pwr_tx)}\``
        : "",
      cfg
        ? `• **Options WAN** : Ping ${cfg.ping ? "✅" : "❌"} • WoL Proxy ${cfg.wol ? "✅" : "❌"} • Accès distant ${cfg.remote_access ? `✅ (:${cfg.remote_access_port})` : "❌"} • Adblock ${cfg.adblock ? "✅" : "❌"}`
        : "",
      section === "network" && portsSummary ? `\n**Ports Switch :**\n${portsSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (section === "all" || section === "wifi") {
    if (body) body += "\n\n";
    const apsText = snapshot.wifiAps
      .map(
        (ap) =>
          `• **${ap.name}** (\`${ap.config?.band ?? "?"}\`) : ${ap.status?.state === "active" ? "🟢" : "🔴"} Canal \`${ap.status?.primary_channel ?? "auto"}\` (${ap.status?.channel_width ?? "?"} MHz)`,
      )
      .join("\n");

    const ssids = [
      ...new Set(
        snapshot.wifiBss
          .map((b) => b.bss_params?.ssid || b.shared_bss_params?.ssid || b.config?.ssid)
          .filter(Boolean),
      ),
    ];

    body += [
      `### 📶 Wi-Fi`,
      `• **État** : ${snapshot.wifiConfig?.enabled ? "🟢 Activé" : "🔴 Désactivé"} • **Éco Wi-Fi** : ${snapshot.wifiConfig?.power_saving ? "✅" : "❌"} • **Filtre MAC** : \`${snapshot.wifiConfig?.mac_filter_state ?? "disabled"}\``,
      `• **SSIDs actifs** : ${ssids.length ? ssids.map((s) => `\`${s}\``).join(", ") : "—"}`,
      section === "wifi" && apsText ? apsText : `• **Radios** : ${snapshot.wifiAps.map((a) => a.name).join(" • ") || "—"}`,
    ].join("\n");
  }

  if (section === "dhcp") {
    const dhcp = snapshot.dhcpConfig;
    const leases = snapshot.staticLeases
      .slice(0, 18)
      .map((l) => `• \`${l.ip.padEnd(14)}\` → **${l.hostname || l.comment || l.mac}** (\`${l.mac}\`)`)
      .join("\n");
    body = [
      `### 🏷️ Configuration DHCP & Baux Statiques`,
      `• **Serveur DHCP** : ${dhcp?.enabled ? "🟢 Actif" : "🔴 Inactif"} • **Passerelle** : \`${dhcp?.gateway ?? "—"}\` (\`${dhcp?.netmask ?? "—"}\`)`,
      `• **Plage IP** : \`${dhcp?.ip_range_start ?? "—"} → ${dhcp?.ip_range_end ?? "—"}\``,
      `• **DNS** : ${(dhcp?.dns ?? []).filter(Boolean).map((d) => `\`${d}\``).join(", ") || "Freebox par défaut"}`,
      `\n**Baux statiques (${snapshot.staticLeases.length}) :**\n${leases || "_Aucun bail statique_"}`,
    ].join("\n");
  }

  if (section === "ports") {
    const dmz = snapshot.dmz;
    const list = snapshot.portRedirs
      .slice(0, 22)
      .map(
        (r) =>
          `${r.enabled ? "🟢" : "🔒"} \`#${r.id}\` **:${r.wan_port_start}${r.wan_port_end !== r.wan_port_start ? `-${r.wan_port_end}` : ""}** \`${r.ip_proto.toUpperCase()}\` → \`${r.lan_ip}:${r.lan_port}\` — *${r.comment || r.hostname || "Sans libellé"}*`,
      )
      .join("\n");
    body = [
      `### 🔀 Redirections de Ports (NAT) & DMZ`,
      `• **DMZ** : ${dmz?.enabled ? `⚠️ Activée (\`${dmz.ip}\`)` : "🔒 Désactivée"} • **Règles** : ${snapshot.portRedirs.filter((r) => r.enabled).length} actives / ${snapshot.portRedirs.length} total`,
      `\n${list || "_Aucune redirection de port configurée_"}`,
    ].join("\n");
  }

  if (section === "storage") {
    const disksTxt = snapshot.disks
      .map((d) => {
        const parts = (d.partitions ?? [])
          .map((p) => {
            const pct = p.total_bytes ? Math.round(((p.used_bytes ?? 0) / p.total_bytes) * 100) : 0;
            return `  └ **${p.label || p.path}** (\`${p.fstype ?? "?"}\`) : \`${progressBar(pct, 10)}\` ${pct}% (${formatBytes(p.used_bytes)} / ${formatBytes(p.total_bytes)})`;
          })
          .join("\n");
        return `• **${d.model || "Disque"}** (\`${d.type ?? "?"}\` • \`${d.connector ?? "?"}\`) — ${d.state} • \`${d.temp ?? "—"}°C\` • Err R/W: \`${d.read_error_requests ?? 0}/${d.write_error_requests ?? 0}\`\n${parts}`;
      })
      .join("\n");

    const vmsTxt = snapshot.vms
      .map(
        (v) =>
          `• ${v.status === "running" ? "🟢" : "⚫"} **#${v.id} ${v.name}** (\`${v.os ?? "linux"}\`) — \`${v.vcpus} vCPU\` • \`${v.memory} Mo RAM\` • État: \`${v.status}\``,
      )
      .join("\n");

    body = [
      `### 💾 Stockage & Machines Virtuelles`,
      disksTxt || "_Aucun disque détecté_",
      `\n**Freebox VMs (${snapshot.vms.length}) :**\n${vmsTxt || "_Aucune VM configurée_"}`,
    ].join("\n");
  }

  if (section === "vpn") {
    const vpnTxt = snapshot.vpnServers
      .map(
        (v) =>
          `• ${v.state === "started" ? "🟢" : "⚫"} **${v.name}** (\`${v.type}\`) — ${v.state} (${v.connection_count ?? 0} client(s))`,
      )
      .join("\n");
    const dl = snapshot.downloadStats;
    body = [
      `### 🔐 VPN & Freebox Downloader`,
      `**Serveurs VPN :**\n${vpnTxt || "_Non disponible_"}`,
      `• **Client VPN** : ${snapshot.vpnClient?.enabled ? `🟢 Actif (${snapshot.vpnClient.active_vpn ?? "?"})` : "⚫ Désactivé"}`,
      `\n**Téléchargements Freebox :**`,
      dl
        ? `• Actifs : **${dl.nb_tasks_active ?? 0}** (DL: ${dl.nb_tasks_downloading ?? 0}, Seed: ${dl.nb_tasks_seeding ?? 0}, Total: ${dl.nb_tasks ?? 0})\n• Débit : ↓ \`${formatRateMbps(dl.rx_rate)}\` • ↑ \`${formatRateMbps(dl.tx_rate)}\``
        : "_Non disponible_",
    ].join("\n");
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId("fbx:config:select")
    .setPlaceholder("Choisir une section de configuration…")
    .addOptions(
      { label: "Synthèse complète", value: "all", emoji: "📋", default: section === "all" },
      { label: "Système & Capteurs", value: "system", emoji: "🖥️", default: section === "system" },
      { label: "WAN, Fibre & Switch", value: "network", emoji: "🌐", default: section === "network" },
      { label: "Wi-Fi & Radios", value: "wifi", emoji: "📶", default: section === "wifi" },
      { label: "DHCP & Baux statiques", value: "dhcp", emoji: "🏷️", default: section === "dhcp" },
      { label: "Ports NAT & DMZ", value: "ports", emoji: "🔀", default: section === "ports" },
      { label: "Stockage & VMs", value: "storage", emoji: "💾", default: section === "storage" },
      { label: "VPN & Téléchargements", value: "vpn", emoji: "🔐", default: section === "vpn" },
    );

  return new ContainerBuilder()
    .setAccentColor(0x38bdf8)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ⚙️ Configuration Freebox — ${modelName}\n${body.slice(0, 3600)}`,
      ),
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(selectMenu),
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# FreeBot Vision • Snapshot du ${formatDateTimeFr()}`),
    );
}

// ============================================================================
// 3. LAN DEVICES PAGINATED VIEW
// ============================================================================

export type DeviceFilter = "active" | "wifi" | "ethernet" | "all";

export function buildDevicesContainer(opts: {
  hosts: FreeboxLanHost[];
  todayTrafficByMac: Map<string, DeviceDailyRow>;
  filter: DeviceFilter;
  page: number;
}): ContainerBuilder {
  const PAGE_SIZE = 10;
  let filtered = opts.hosts;
  if (opts.filter === "active") filtered = filtered.filter((h) => h.active);
  else if (opts.filter === "wifi") {
    filtered = filtered.filter(
      (h) => h.active && h.access_point?.connectivity_type === "wifi",
    );
  } else if (opts.filter === "ethernet") {
    filtered = filtered.filter(
      (h) => h.active && h.access_point?.connectivity_type !== "wifi",
    );
  }

  // Sort active first, then by today's traffic descending, then name
  filtered = [...filtered].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const ta = opts.todayTrafficByMac.get(getHostMac(a));
    const tb = opts.todayTrafficByMac.get(getHostMac(b));
    const volA = (ta?.rx_bytes ?? 0) + (ta?.tx_bytes ?? 0);
    const volB = (tb?.rx_bytes ?? 0) + (tb?.tx_bytes ?? 0);
    if (volB !== volA) return volB - volA;
    return (a.primary_name || "").localeCompare(b.primary_name || "");
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.max(0, Math.min(totalPages - 1, opts.page));
  const slice = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const lines = slice.map((h) => {
    const mac = getHostMac(h);
    const ip = getHostPrimaryIpv4(h) ?? "—";
    const icon = hostTypeIcon(h.host_type);
    const statusDot = h.active ? "🟢" : "⚫";
    const ap = h.access_point;
    let connTag = "LAN";
    if (ap?.connectivity_type === "wifi") {
      const band = (ap.wifi_information?.band ?? "").toUpperCase();
      const sig = ap.wifi_information?.signal;
      connTag = `📶 ${band}${sig ? ` ${sig}dBm` : ""}`;
    } else if (ap?.connectivity_type === "ethernet") {
      connTag = `🔌 ${ap.ethernet_information?.speed ? `${ap.ethernet_information.speed}M` : "ETH"}`;
    }

    const daily = opts.todayTrafficByMac.get(mac);
    const todayVol = daily ? daily.rx_bytes + daily.tx_bytes : 0;
    const volText = todayVol > 0 ? ` • 📊 **${formatGo(todayVol)}**` : "";
    return `${statusDot} ${icon} **${truncateText(h.primary_name || mac, 26)}** — \`${ip}\` • ${connTag}${volText}`;
  });

  const filterRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:devices:active:0")
      .setLabel("Actifs")
      .setStyle(opts.filter === "active" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:devices:wifi:0")
      .setLabel("Wi-Fi")
      .setEmoji("📶")
      .setStyle(opts.filter === "wifi" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:devices:ethernet:0")
      .setLabel("Ethernet")
      .setEmoji("🔌")
      .setStyle(opts.filter === "ethernet" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:devices:all:0")
      .setLabel("Tous")
      .setStyle(opts.filter === "all" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:graph:reseau:24h")
      .setLabel("Graph Réseau")
      .setEmoji("🗺️")
      .setStyle(ButtonStyle.Success),
  );

  const navRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`fbx:devices:${opts.filter}:${Math.max(0, safePage - 1)}`)
      .setLabel("Précédent")
      .setEmoji("◀️")
      .setDisabled(safePage <= 0)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`fbx:devices:${opts.filter}:${Math.min(totalPages - 1, safePage + 1)}`)
      .setLabel("Suivant")
      .setEmoji("▶️")
      .setDisabled(safePage >= totalPages - 1)
      .setStyle(ButtonStyle.Secondary),
  );

  return new ContainerBuilder()
    .setAccentColor(0x22c55e)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## 💻 Appareils du Réseau Local (${filtered.length})\n${lines.join("\n") || "_Aucun appareil dans ce filtre_"}`,
      ),
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(filterRow)
    .addActionRowComponents(navRow)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# Page ${safePage + 1}/${totalPages} • Triés par consommation du jour • ${formatDateTimeFr()}`,
      ),
    );
}

// ============================================================================
// 4. FIRMWARE UPDATE STATUS & SMART AUTO-UPDATER ALERT
// ============================================================================

export function buildFirmwareContainer(opts: {
  check: FirmwareCheckResult;
  calm: CalmEvaluation;
  settings: RuntimeConfig;
  rebootPending: boolean;
  isAlert?: boolean;
}): ContainerBuilder {
  const { check, calm, settings, rebootPending } = opts;
  const accent = check.updateAvailable ? 0xf59e0b : 0x22c55e;

  const title = check.updateAvailable
    ? `## 🆕 Mise à jour Freebox OS disponible !`
    : `## 🛡️ Freebox OS à jour`;

  const lines = [
    title,
    `• **Box** : \`${check.boxModel}\``,
    `• **Version installée** : \`v${check.currentVersion}\` • **Dernière version** : \`v${check.latestVersion}\``,
    `• **État API Freebox** : \`${check.apiUpdateState ?? "non communiqué"}\` • **Source** : \`${check.source}\``,
    `• **Vérifications auto** : 🌅 \`${settings.firmwareMorningTime}\` & 🌙 \`${settings.firmwareEveningTime}\` (${config.timezone})`,
  ];

  if (check.release) {
    lines.push(
      `\n### 📰 Note de version`,
      `**${check.release.title}**`,
      check.release.summary ? `> ${truncateText(check.release.summary, 320)}` : "",
      check.release.link ? `🔗 ${check.release.link}` : "",
    );
  }

  lines.push(
    `\n### 🌙 Mise à jour automatique intelligente`,
    `• **Mode auto** : ${settings.autoUpdateEnabled ? "🟢 Activé" : "⚫ Désactivé"} • **Fenêtre calme préférée** : \`${settings.autoUpdateQuietStart} → ${settings.autoUpdateQuietEnd}\``,
    `• **Conditions actuelles** : ${calm.isCalm ? "🟢 Réseau calme !" : "⏳ En attente de calme"} — Trafic \`${calm.trafficKbs.toFixed(0)}/${calm.maxTrafficKbs} Ko/s\` • Appareils \`${calm.activeDevices}/${calm.deviceThreshold}\` • Joueurs MC \`${calm.mcPlayers}\` • DL \`${calm.activeDownloads}\``,
  );

  if (calm.reasons.length > 0 && check.updateAvailable) {
    lines.push(`• **Raisons d'attente** : ${calm.reasons.join(" • ")}`);
  }
  if (rebootPending) {
    lines.push(`\n> ⏳ **Redémarrage automatique imminent !** Cliquez sur **Annuler** pour le stopper.`);
  }

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:update:check")
      .setLabel("Vérifier maintenant")
      .setEmoji("🔍")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("fbx:update:toggle_auto")
      .setLabel(settings.autoUpdateEnabled ? "Auto-Update : ON" : "Auto-Update : OFF")
      .setEmoji("🌙")
      .setStyle(settings.autoUpdateEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
    ...(check.updateAvailable
      ? [
          new ButtonBuilder()
            .setCustomId("fbx:update:reboot_ask")
            .setLabel("Mettre à jour (Reboot)")
            .setEmoji("🔄")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId("fbx:update:snooze")
            .setLabel("Reporter 24h")
            .setEmoji("⏰")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`fbx:update:ignore:${check.latestVersion}`)
            .setLabel("Ignorer")
            .setEmoji("🔇")
            .setStyle(ButtonStyle.Secondary),
        ]
      : []),
    ...(rebootPending
      ? [
          new ButtonBuilder()
            .setCustomId("fbx:update:cancel_reboot")
            .setLabel("Annuler le redémarrage")
            .setEmoji("🛑")
            .setStyle(ButtonStyle.Danger),
        ]
      : []),
  );

  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(lines.filter(Boolean).join("\n").slice(0, 3800)),
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(row)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# FreeBot Firmware Guard • Vérifié le ${formatDateTimeFr(check.checkedAt)}`,
      ),
    );
}

// ============================================================================
// 5. DAILY DIGEST & GRAPH CONTAINERS (WITH MEDIA GALLERY HD PNG)
// ============================================================================

export function buildDailyDigestContainer(opts: {
  dateStr: string;
  imageName: string;
  summary: DailyWanSummary;
  topDevices: DeviceDailyRow[];
  switchPorts: SwitchDailyRow[];
}): ContainerBuilder {
  const s = opts.summary;
  const totalVol = s.totalDownBytes + s.totalUpBytes;

  const topText = opts.topDevices
    .slice(0, 5)
    .map(
      (d, i) =>
        `${i + 1}. **${truncateText(d.hostname, 24)}** (\`${d.ip ?? d.mac}\`) — **${formatGo(d.rx_bytes + d.tx_bytes)}** *(↓ ${formatGo(d.rx_bytes)} • ↑ ${formatGo(d.tx_bytes)})*`,
    )
    .join("\n");

  const swText = opts.switchPorts
    .filter((p) => p.rx_bytes + p.tx_bytes > 0)
    .slice(0, 4)
    .map(
      (p) =>
        `• **${p.port_name}** : **${formatGo(p.rx_bytes + p.tx_bytes)}** *(${truncateText(p.hosts_summary || "Filaire", 40)})*`,
    )
    .join("\n");

  const header = [
    `## 📊 Résumé Quotidien du Trafic — ${opts.dateStr}`,
    `• **Volume Total** : **${formatGo(totalVol)}** *(↓ **${formatGo(s.totalDownBytes)}** téléchargés • ↑ **${formatGo(s.totalUpBytes)}** uploadés)*`,
    `• **Pics de débit** : ↓ \`${formatRateMbps(s.peakDownRate)}\` • ↑ \`${formatRateMbps(s.peakUpRate)}\` • **Appareils** : \`${s.minDevices}–${s.peakDevices}\` (moy. ${s.avgDevices.toFixed(1)})`,
    topText ? `\n**🏆 Top 5 Consommateurs :**\n${topText}` : "",
    swText ? `\n**🔌 Switch Ethernet :**\n${swText}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:graph:trafic:7j")
      .setLabel("Tendance 7 jours")
      .setEmoji("📅")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("fbx:graph:debit:24h")
      .setLabel("Débit 24h")
      .setEmoji("📈")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:graph:temp:24h")
      .setLabel("Températures")
      .setEmoji("🌡️")
      .setStyle(ButtonStyle.Secondary),
  );

  return new ContainerBuilder()
    .setAccentColor(0x38bdf8)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${opts.imageName}`)
          .setDescription(`Rapport réseau quotidien ${opts.dateStr}`),
      ),
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(row)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# FreeBot Daily Digest • ${formatDateTimeFr()}`),
    );
}

export function buildGraphContainer(opts: {
  title: string;
  description: string;
  graphType: "debit" | "temp" | "trafic" | "reseau";
  period: string;
  imageName: string;
}): ContainerBuilder {
  const periods =
    opts.graphType === "trafic"
      ? ["today", "7j", "30j"]
      : opts.graphType === "reseau"
        ? []
        : ["1h", "6h", "24h", "7j"];

  const container = new ContainerBuilder()
    .setAccentColor(0x38bdf8)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${opts.title}\n${opts.description}`),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${opts.imageName}`)
          .setDescription(opts.title),
      ),
    );

  if (periods.length > 0) {
    const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      ...periods.map((p) =>
        new ButtonBuilder()
          .setCustomId(`fbx:graph:${opts.graphType}:${p}`)
          .setLabel(p === "today" ? "Aujourd'hui" : p.toUpperCase())
          .setStyle(p === opts.period ? ButtonStyle.Primary : ButtonStyle.Secondary),
      ),
      new ButtonBuilder()
        .setCustomId(`fbx:graph:${opts.graphType}:${opts.period}`)
        .setLabel("Actualiser")
        .setEmoji("🔄")
        .setStyle(ButtonStyle.Success),
    );
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
      )
      .addActionRowComponents(row);
  }

  return container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# FreeBot Charts • Généré le ${formatDateTimeFr()}`),
  );
}

// ============================================================================
// 6. MINECRAFT <-> FREEBOX PORT ORCHESTRATOR DASHBOARD
// ============================================================================

export function buildMcPortsContainer(
  snap: McPortsSnapshot,
  isLivePanel = false,
): ContainerBuilder {
  if (!snap.enabled) {
    return buildNoticeContainer({
      tone: "info",
      title: "Module Ports Minecraft désactivé",
      description:
        "Configurez `MINEPANEL_URL`, `MINEPANEL_API_TOKEN` et `MC_TARGET_LAN_IP` pour activer la synchronisation automatique des ports MinePanel ↔ Freebox.",
    });
  }

  const accent = snap.activeServerCount > 0 ? 0x22c55e : 0x64748b;

  const routerBadge = snap.mcRouter.ruleEnabled
    ? `🟢 **Ouvert** (\`:${snap.mcRouter.port}\`${snap.publicDomain ? ` • \`*.${snap.publicDomain}\`` : ""})`
    : `🔒 **Fermé (Sécurisé)** (\`:${snap.mcRouter.port}\`)`;

  const srvLines = snap.servers.map((s) => {
    const mcState =
      s.status === "running"
        ? `🟢 En ligne (**${s.online ?? 0} j**)`
        : s.status === "starting"
          ? "🟡 Démarrage…"
          : "⚫ Éteint";
    const portState = s.ruleEnabled
      ? `🔓 \`:${s.port}\` Ouvert`
      : s.ruleExists
        ? `🔒 \`:${s.port}\` Fermé`
        : `⚪ \`:${s.port}\` Non créé`;
    const idleTxt =
      s.idleRemainingSec !== null
        ? ` • ⏱️ Auto-stop \`${formatDurationSeconds(s.idleRemainingSec)}\``
        : "";
    const lockTxt = [
      s.lockAutoStop ? "🛡️ Anti-AutoStop" : "",
      s.forcePortState ? `📌 Forcé ${s.forcePortState.toUpperCase()}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const extrasTxt =
      s.extraPorts.length > 0
        ? `\n  └ Extras : ${s.extraPorts.map((e) => `${e.ruleEnabled ? "🟢" : "🔒"} \`${e.port}/${e.proto.toUpperCase()}\`${e.label ? ` (${e.label})` : ""}`).join(" • ")}`
        : "";

    return `• **${s.name}** — ${mcState} | ${portState}${idleTxt}${lockTxt ? ` | ${lockTxt}` : ""}${extrasTxt}`;
  });

  const recentLogs = snap.logs.slice(-5).join("\n");

  const content = [
    `## 🧱 Ports Minecraft ↔ Freebox Auto-Sync`,
    `• **mc-router** : ${routerBadge} • **LAN Cible** : \`${snap.targetLanIp}\``,
    `• **Serveurs actifs** : **${snap.activeServerCount}/${snap.servers.length}** • **Joueurs** : **${snap.totalOnlinePlayers}** • **Auto-stop** : \`${snap.idleTimeoutMinutes} min\``,
    snap.lastError ? `> ⚠️ Dernière erreur : \`${truncateText(snap.lastError, 160)}\`` : "",
    `\n### 📋 Serveurs & Règles Freebox`,
    srvLines.join("\n") || "_Aucun serveur MinePanel détecté_",
    recentLogs ? `\n**📜 Derniers événements :**\n\`\`\`\n${recentLogs.slice(0, 700)}\n\`\`\`` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("mc:sync")
      .setLabel("Forcer la synchro")
      .setEmoji("⚡")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("mc:refresh")
      .setLabel("Actualiser")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("mc:history")
      .setLabel("Historique")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:view:config:ports")
      .setLabel("Tous les ports NAT")
      .setEmoji("🔀")
      .setStyle(ButtonStyle.Secondary),
  );

  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content.slice(0, 3850)))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(row)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# ${isLivePanel ? "Panneau live auto-actualisé" : "FreeBot MC Ports"} • Synchro : ${snap.lastSyncAt ? formatDateTimeFr(snap.lastSyncAt) : "jamais"}`,
      ),
    );
}

// ============================================================================
// 7. BOT RUNTIME SETUP PANEL
// ============================================================================

export function buildSetupContainer(settings: RuntimeConfig): ContainerBuilder {
  const ch = (id: string | null) => (id ? `<#${id}>` : "*Non défini (DM proprio si actif)*");

  const text = [
    `## 🛠️ Configuration Live de FreeBot`,
    `### 📣 Salons & Notifications`,
    `• **Alertes & Firmware** : ${ch(settings.alertChannelId)}`,
    `• **Rapport Quotidien** : ${ch(settings.reportChannelId)} — ${settings.dailyReportEnabled ? `🟢 Actif à \`${settings.dailyReportTime}\`` : "⚫ Désactivé"}`,
    `• **Événements Ports Minecraft** : ${ch(settings.mcPortsChannelId)} — ${settings.mcNotifyEvents ? "🟢 Notifications actives" : "🔇 Silencieux"}`,
    `• **Secours DM Propriétaire** : ${settings.dmFallbackEnabled ? "🟢 Activé" : "⚫ Désactivé"}`,
    `\n### 🛡️ Surveillance Firmware & Mise à jour Auto`,
    `• **Vérifications 2x/jour** : 🌅 \`${settings.firmwareMorningTime}\` & 🌙 \`${settings.firmwareEveningTime}\` (${config.timezone})`,
    `• **Mise à jour auto fenêtre calme** : ${settings.autoUpdateEnabled ? "🟢 Activée" : "⚫ Désactivée"}`,
    `• **Fenêtre calme** : \`${settings.autoUpdateQuietStart} → ${settings.autoUpdateQuietEnd}\` • Trafic max \`${settings.autoUpdateMaxTrafficKbs} Ko/s\` • Seuil appareils : \`${settings.autoUpdateMaxActiveDevices === 0 ? "Auto (P25 historique)" : settings.autoUpdateMaxActiveDevices}\``,
    `• **Version ignorée** : \`${settings.ignoredFirmwareVersion ?? "Aucune"}\``,
    `\n### 🧱 MinePanel Auto-Stop`,
    `• **Délai d'inactivité (0 joueur)** : \`${settings.mcIdleTimeoutMinutes} min\``,
    `\n-# Utilisez \`/freebox setup\` avec ses options pour modifier n'importe quel paramètre instantanément.`,
  ].join("\n");

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("fbx:setup:toggle_autoupdate")
      .setLabel(settings.autoUpdateEnabled ? "Auto-Update : ON" : "Auto-Update : OFF")
      .setEmoji("🌙")
      .setStyle(settings.autoUpdateEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:setup:toggle_daily")
      .setLabel(settings.dailyReportEnabled ? "Rapport 24h : ON" : "Rapport 24h : OFF")
      .setEmoji("📊")
      .setStyle(settings.dailyReportEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:setup:toggle_mcnotify")
      .setLabel(settings.mcNotifyEvents ? "Alertes MC : ON" : "Alertes MC : OFF")
      .setEmoji("🧱")
      .setStyle(settings.mcNotifyEvents ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("fbx:setup:toggle_dm")
      .setLabel(settings.dmFallbackEnabled ? "DM Secours : ON" : "DM Secours : OFF")
      .setEmoji("📩")
      .setStyle(settings.dmFallbackEnabled ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  return new ContainerBuilder()
    .setAccentColor(0x6366f1)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addActionRowComponents(row);
}
