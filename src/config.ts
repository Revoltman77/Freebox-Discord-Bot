import "dotenv/config";
import path from "node:path";

function parseCsvList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseIntSafe(value: string | undefined, fallback: number, min = 0): number {
  const n = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

function parseTimeHHMM(value: string | undefined, fallback: string): string {
  const s = (value ?? "").trim();
  if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(s)) {
    const [h, m] = s.split(":");
    return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  }
  return fallback;
}

const dataDir = path.resolve(process.env.DATA_DIR?.trim() || "./data");

export const config = {
  discord: {
    token: (process.env.DISCORD_TOKEN ?? "").trim(),
    clientId: (process.env.DISCORD_CLIENT_ID ?? "").trim(),
    allowedGuildIds: parseCsvList(process.env.ALLOWED_GUILD_IDS),
    adminUserIds: parseCsvList(process.env.ADMIN_USER_IDS),
    alertChannelId: (process.env.ALERT_CHANNEL_ID ?? "").trim() || null,
    reportChannelId: (process.env.REPORT_CHANNEL_ID ?? "").trim() || null,
    mcPortsChannelId: (process.env.MCPORTS_CHANNEL_ID ?? "").trim() || null,
    dmFallbackEnabled: parseBool(process.env.DM_FALLBACK_ENABLED, true),
    botName: (process.env.BOT_NAME ?? "FreeBot").trim(),
    botActivity: (process.env.BOT_ACTIVITY ?? "la Freebox 📡").trim(),
  },
  timezone: (process.env.TIMEZONE ?? "Europe/Paris").trim(),
  freebox: {
    url: (process.env.FREEBOX_URL ?? "http://192.168.1.254").trim().replace(/\/+$/, ""),
    appId: (process.env.FREEBOX_APP_ID ?? "freebot.discord").trim(),
    appToken: (process.env.FREEBOX_APP_TOKEN ?? "").trim(),
    apiVersionOverride: (process.env.FREEBOX_API_VERSION ?? "").trim() || null,
  },
  storage: {
    dataDir,
    dbPath: path.join(dataDir, "freebot.sqlite"),
    retentionDays: parseIntSafe(process.env.RETENTION_DAYS, 45, 7),
  },
  telemetry: {
    intervalMs: parseIntSafe(process.env.TELEMETRY_INTERVAL_MS, 60_000, 15_000),
    panelRefreshIntervalMs: parseIntSafe(process.env.PANEL_REFRESH_INTERVAL_MS, 120_000, 30_000),
  },
  firmware: {
    rssUrl: (process.env.FIRMWARE_RSS_URL ?? "https://dev.freebox.fr/blog/?cat=5&feed=rss2").trim(),
    morningTime: parseTimeHHMM(process.env.FIRMWARE_CHECK_MORNING, "08:30"),
    eveningTime: parseTimeHHMM(process.env.FIRMWARE_CHECK_EVENING, "20:30"),
    autoUpdateEnabled: parseBool(process.env.AUTO_UPDATE_ENABLED, true),
    quietStart: parseTimeHHMM(process.env.AUTO_UPDATE_QUIET_START, "02:00"),
    quietEnd: parseTimeHHMM(process.env.AUTO_UPDATE_QUIET_END, "06:30"),
    maxTrafficKbs: parseIntSafe(process.env.AUTO_UPDATE_MAX_TRAFFIC_KBS, 512, 10),
    maxActiveDevices: parseIntSafe(process.env.AUTO_UPDATE_MAX_ACTIVE_DEVICES, 0, 0),
    calmMinutes: parseIntSafe(process.env.AUTO_UPDATE_CALM_MINUTES, 5, 1),
  },
  dailyReport: {
    enabled: parseBool(process.env.DAILY_REPORT_ENABLED, true),
    time: parseTimeHHMM(process.env.DAILY_REPORT_TIME, "23:55"),
  },
  minepanel: {
    url: (process.env.MINEPANEL_URL ?? "").trim().replace(/\/+$/, ""),
    apiToken: (process.env.MINEPANEL_API_TOKEN ?? "").trim(),
    targetLanIp: (process.env.MC_TARGET_LAN_IP ?? "").trim(),
    routerPort: parseIntSafe(process.env.MC_ROUTER_PORT, 25565, 1),
    publicDomain: (process.env.MC_PUBLIC_DOMAIN ?? "").trim(),
    syncIntervalMs: parseIntSafe(process.env.MC_SYNC_INTERVAL_MS, 20_000, 5_000),
    idleTimeoutMinutes: parseIntSafe(process.env.MC_IDLE_TIMEOUT_MINUTES, 15, 0),
    get enabled(): boolean {
      return Boolean(this.url && this.apiToken && this.targetLanIp);
    },
  },
  web: {
    enabled: parseBool(process.env.WEB_ENABLED, true),
    port: parseIntSafe(process.env.WEB_PORT, 8080, 1),
    apiToken: (process.env.WEB_API_TOKEN ?? "").trim() || null,
  },
};

export function validateStartupConfig(): void {
  const missing: string[] = [];
  if (!config.discord.token) missing.push("DISCORD_TOKEN");
  if (!config.discord.clientId) missing.push("DISCORD_CLIENT_ID");
  if (!config.freebox.appToken) missing.push("FREEBOX_APP_TOKEN");
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}
