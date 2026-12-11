import { config } from "../config.js";
import type { FreeboxClient } from "../freebox/client.js";
import type { McPortSyncService } from "./mcPortSync.js";
import type { TelemetryCollector } from "./telemetry.js";
import { db } from "../storage/db.js";
import { runtimeSettings } from "../storage/runtimeSettings.js";
import { compareVersions, getLocalTimeParts, isTimeInWindow } from "../utils/format.js";

export interface FirmwareReleaseInfo {
  version: string;
  title: string;
  link: string;
  pubDate: string;
  summary: string;
}

export interface FirmwareCheckResult {
  checkedAt: number;
  boxModel: string;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  apiUpdateState: string | null;
  source: "rss" | "api" | "both" | "none";
  release: FirmwareReleaseInfo | null;
  ignored: boolean;
  snoozed: boolean;
}

export interface CalmEvaluation {
  isCalm: boolean;
  inQuietWindow: boolean;
  trafficKbs: number;
  maxTrafficKbs: number;
  activeDevices: number;
  deviceThreshold: number;
  mcPlayers: number;
  activeDownloads: number;
  calmStreak: number;
  requiredStreak: number;
  reasons: string[];
}

export interface FirmwareNotifier {
  onUpdateDetected: (check: FirmwareCheckResult, calm: CalmEvaluation) => Promise<void>;
  onRebootCountdownStart: (
    check: FirmwareCheckResult,
    calm: CalmEvaluation,
    countdownSec: number,
  ) => Promise<void>;
  onRebootResult: (opts: {
    success: boolean;
    previousVersion: string;
    newVersion: string | null;
    elapsedSec: number;
    error?: string;
  }) => Promise<void>;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&#8217;/g, "’")
    .replace(/&#8211;/g, "–")
    .replace(/&#8230;/g, "…")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchModelToken(boxModelName: string): string | null {
  const s = boxModelName.toLowerCase();
  if (s.includes("v9") || s.includes("ultra") || s.includes("gw9")) return "ultra";
  if (s.includes("v8") || s.includes("pop") || s.includes("gw8")) return "pop";
  if (s.includes("v7") || s.includes("delta") || s.includes("gw7")) return "delta";
  if (s.includes("v6") || s.includes("revolution") || s.includes("révolution") || s.includes("gw6")) {
    return "revolution";
  }
  if (s.includes("mini")) return "mini";
  if (s.includes("one")) return "one";
  return null;
}

export function parseFreeboxRssReleases(
  xml: string,
  boxModelName?: string,
): FirmwareReleaseInfo[] {
  const items: FirmwareReleaseInfo[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;

  const targetModel = boxModelName ? matchModelToken(boxModelName) : null;

  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const titleRaw = /<title>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? "";
    const linkRaw = /<link>([\s\S]*?)<\/link>/i.exec(block)?.[1] ?? "";
    const pubDateRaw = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1] ?? "";
    const descRaw = /<description>([\s\S]*?)<\/description>/i.exec(block)?.[1] ?? "";

    const title = decodeXmlEntities(titleRaw);
    const titleLower = title.toLowerCase();

    // Must be a Freebox Server firmware release (exclude Player / Pop Player / Devialet-only posts)
    if (!titleLower.includes("freebox server") && !titleLower.includes("freebox os")) {
      continue;
    }

    // Match version pattern like 4.13.11 or 4.9.10
    const verMatch = /\b(\d+\.\d+(?:\.\d+)?)\b/.exec(title);
    if (!verMatch) continue;

    // Filter by model if the title lists specific models in parentheses e.g. "(Revolution/Pop/Delta/Ultra)"
    if (targetModel) {
      const paren = /\(([^)]+)\)/.exec(titleLower)?.[1];
      if (paren) {
        const normalizedParen = paren.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (!normalizedParen.includes(targetModel)) {
          continue;
        }
      }
    }

    items.push({
      version: verMatch[1],
      title,
      link: decodeXmlEntities(linkRaw),
      pubDate: decodeXmlEntities(pubDateRaw),
      summary: decodeXmlEntities(descRaw).slice(0, 400),
    });
  }

  return items;
}

export class FirmwareUpdateService {
  private readonly fbx: FreeboxClient;
  private readonly telemetry: TelemetryCollector;
  private readonly mcPorts: McPortSyncService;
  private notifier: FirmwareNotifier | null = null;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private lastCheck: FirmwareCheckResult | null = null;
  private lastMorningCheckDate: string | null = null;
  private lastEveningCheckDate: string | null = null;
  private lastNotifiedVersion: string | null = null;
  private calmStreak = 0;
  private pendingRebootTimer: NodeJS.Timeout | null = null;
  private rebootInProgress = false;

  constructor(
    fbx: FreeboxClient,
    telemetry: TelemetryCollector,
    mcPorts: McPortSyncService,
  ) {
    this.fbx = fbx;
    this.telemetry = telemetry;
    this.mcPorts = mcPorts;
  }

  public setNotifier(notifier: FirmwareNotifier): void {
    this.notifier = notifier;
  }

  public getLastCheck(): FirmwareCheckResult | null {
    return this.lastCheck;
  }

  public isRebootPending(): boolean {
    return this.pendingRebootTimer !== null;
  }

  public isRebootInProgress(): boolean {
    return this.rebootInProgress;
  }

  public cancelPendingReboot(): boolean {
    if (this.pendingRebootTimer) {
      clearTimeout(this.pendingRebootTimer);
      this.pendingRebootTimer = null;
      this.calmStreak = 0;
      console.log("[Firmware] Scheduled quiet-window reboot CANCELLED by user.");
      return true;
    }
    return false;
  }

  public start(): void {
    if (this.schedulerTimer) return;
    console.log(
      `[Firmware] Watcher started (checks at ${runtimeSettings.get().firmwareMorningTime} & ${runtimeSettings.get().firmwareEveningTime} ${config.timezone}).`,
    );
    // Run an initial silent check 15s after startup
    setTimeout(() => {
      void this.checkNow({ notifyIfAvailable: true, reason: "startup" });
    }, 15_000);

    // Tick every 60s for twice-daily checks & quiet-window calm evaluation
    this.schedulerTimer = setInterval(() => {
      void this.tick();
    }, 60_000);
  }

  public stop(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.cancelPendingReboot();
  }

  private async tick(): Promise<void> {
    const settings = runtimeSettings.get();
    const { dateStr, hhmm } = getLocalTimeParts(new Date(), config.timezone);

    // 1. Twice-daily scheduled checks (Morning & Evening)
    if (hhmm === settings.firmwareMorningTime && this.lastMorningCheckDate !== dateStr) {
      this.lastMorningCheckDate = dateStr;
      await this.checkNow({ notifyIfAvailable: true, reason: "morning" });
    } else if (hhmm === settings.firmwareEveningTime && this.lastEveningCheckDate !== dateStr) {
      this.lastEveningCheckDate = dateStr;
      await this.checkNow({ notifyIfAvailable: true, reason: "evening" });
    }

    // 2. If an update is currently pending & auto-update is enabled, monitor quiet conditions
    if (
      this.lastCheck?.updateAvailable &&
      !this.lastCheck.ignored &&
      !this.lastCheck.snoozed &&
      settings.autoUpdateEnabled &&
      !this.rebootInProgress &&
      !this.pendingRebootTimer
    ) {
      const calm = this.evaluateCalmConditions();
      if (calm.isCalm) {
        this.calmStreak++;
        console.log(
          `[Firmware] Calm condition tick ${this.calmStreak}/${calm.requiredStreak} (traffic=${calm.trafficKbs.toFixed(0)} KB/s, devices=${calm.activeDevices}/${calm.deviceThreshold})`,
        );
        if (this.calmStreak >= calm.requiredStreak) {
          this.calmStreak = 0;
          await this.scheduleQuietReboot(this.lastCheck, calm, 120);
        }
      } else {
        this.calmStreak = 0;
      }
    }
  }

  public evaluateCalmConditions(): CalmEvaluation {
    const settings = runtimeSettings.get();
    const live = this.telemetry.getState();
    const { hhmm } = getLocalTimeParts(new Date(), config.timezone);
    const inQuietWindow = isTimeInWindow(
      hhmm,
      settings.autoUpdateQuietStart,
      settings.autoUpdateQuietEnd,
    );

    const trafficKbs = (live.rateDown + live.rateUp) / 1024;
    const mcPlayers = this.mcPorts.getTotalOnlinePlayers();
    const activeDownloads = live.activeDownloads;

    // Dynamic device threshold from 14-day history if user left maxActiveDevices == 0
    let deviceThreshold = settings.autoUpdateMaxActiveDevices;
    if (deviceThreshold <= 0) {
      const profile = db.getHistoricalCalmProfile();
      if (profile.p25Devices !== null) {
        deviceThreshold = Math.max(1, profile.p25Devices);
      } else {
        // Fallback before enough history is collected: allow during quiet hours if <= current devices
        deviceThreshold = Math.max(2, live.activeDevices);
      }
    }

    const reasons: string[] = [];
    if (!inQuietWindow) {
      // Outside the preferred night window, only allow auto-update if traffic is ultra-quiet (< 100 KB/s) AND devices <= minimum!
      const profile = db.getHistoricalCalmProfile();
      const ultraQuiet =
        trafficKbs <= Math.min(100, settings.autoUpdateMaxTrafficKbs) &&
        profile.minDevices !== null &&
        live.activeDevices <= profile.minDevices;
      if (!ultraQuiet) {
        reasons.push(
          `Hors fenêtre calme (${settings.autoUpdateQuietStart}–${settings.autoUpdateQuietEnd})`,
        );
      }
    }
    if (trafficKbs > settings.autoUpdateMaxTrafficKbs) {
      reasons.push(
        `Trafic actif (${trafficKbs.toFixed(0)} Ko/s > ${settings.autoUpdateMaxTrafficKbs} Ko/s)`,
      );
    }
    if (live.activeDevices > deviceThreshold) {
      reasons.push(`Appareils actifs (${live.activeDevices} > seuil ${deviceThreshold})`);
    }
    if (mcPlayers > 0) {
      reasons.push(`${mcPlayers} joueur(s) connecté(s) sur Minecraft`);
    }
    if (activeDownloads > 0) {
      reasons.push(`${activeDownloads} téléchargement(s) Freebox actif(s)`);
    }

    return {
      isCalm: reasons.length === 0,
      inQuietWindow,
      trafficKbs,
      maxTrafficKbs: settings.autoUpdateMaxTrafficKbs,
      activeDevices: live.activeDevices,
      deviceThreshold,
      mcPlayers,
      activeDownloads,
      calmStreak: this.calmStreak,
      requiredStreak: settings.autoUpdateCalmMinutes,
      reasons,
    };
  }

  public async checkNow(opts?: {
    notifyIfAvailable?: boolean;
    forceNotify?: boolean;
    reason?: string;
  }): Promise<FirmwareCheckResult> {
    const [apiInfo, system, apiUpdate] = await Promise.all([
      this.fbx.detectApiVersion(),
      this.fbx.getSystem(),
      this.fbx.getUpdateStatus(),
    ]);

    const boxModel =
      system.model_info?.pretty_name || apiInfo?.box_model_name || system.board_name || "Freebox Server";
    const currentVersion = system.firmware_version || "0.0.0";
    const apiUpdateState = apiUpdate?.state ?? null;

    let latestRelease: FirmwareReleaseInfo | null = null;
    try {
      const res = await fetch(config.firmware.rssUrl, {
        headers: { "User-Agent": "FreeBot-Discord/1.0 (+https://github.com/Revoltman77/Freebox-Discord-Bot)" },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const xml = await res.text();
        const releases = parseFreeboxRssReleases(xml, boxModel);
        if (releases.length > 0) {
          // Pick highest semver release
          releases.sort((a, b) => compareVersions(b.version, a.version));
          latestRelease = releases[0];
        }
      }
    } catch (err) {
      console.error("[Firmware] Failed to fetch RSS feed:", err instanceof Error ? err.message : String(err));
    }

    const rssNewer = latestRelease
      ? compareVersions(latestRelease.version, currentVersion) > 0
      : false;
    const apiSaysAvailable = Boolean(
      apiUpdateState &&
        !["up_to_date", "checking", "none", "idle"].includes(apiUpdateState.toLowerCase()),
    );

    const updateAvailable = rssNewer || apiSaysAvailable;
    const latestVersion =
      latestRelease && compareVersions(latestRelease.version, currentVersion) >= 0
        ? latestRelease.version
        : currentVersion;

    const source: FirmwareCheckResult["source"] =
      rssNewer && apiSaysAvailable
        ? "both"
        : rssNewer
          ? "rss"
          : apiSaysAvailable
            ? "api"
            : "none";

    const settings = runtimeSettings.get();
    const ignored = Boolean(
      settings.ignoredFirmwareVersion && settings.ignoredFirmwareVersion === latestVersion,
    );
    const snoozed = settings.snoozeFirmwareUntil > Date.now();

    const result: FirmwareCheckResult = {
      checkedAt: Date.now(),
      boxModel,
      currentVersion,
      latestVersion,
      updateAvailable,
      apiUpdateState,
      source,
      release: latestRelease,
      ignored,
      snoozed,
    };

    this.lastCheck = result;
    if (!updateAvailable) {
      this.calmStreak = 0;
    }

    db.logFirmwareCheck({
      checked_at: result.checkedAt,
      current_version: currentVersion,
      latest_version: latestVersion,
      update_available: updateAvailable ? 1 : 0,
      source,
      release_title: latestRelease?.title ?? null,
      release_url: latestRelease?.link ?? null,
      release_date: latestRelease?.pubDate ?? null,
      notes: opts?.reason ?? "manual",
    });

    if (
      updateAvailable &&
      opts?.notifyIfAvailable &&
      !ignored &&
      !snoozed &&
      this.notifier &&
      (opts.forceNotify || this.lastNotifiedVersion !== latestVersion || opts.reason === "morning" || opts.reason === "evening")
    ) {
      this.lastNotifiedVersion = latestVersion;
      const calm = this.evaluateCalmConditions();
      await this.notifier.onUpdateDetected(result, calm).catch((e) => {
        console.error("[Firmware] Failed to dispatch Discord update notification:", e);
      });
    }

    return result;
  }

  private async scheduleQuietReboot(
    check: FirmwareCheckResult,
    calm: CalmEvaluation,
    countdownSec: number,
  ): Promise<void> {
    if (this.pendingRebootTimer || this.rebootInProgress) return;
    console.log(
      `[Firmware] Quiet window met! Scheduling reboot for v${check.latestVersion} in ${countdownSec}s...`,
    );
    if (this.notifier) {
      await this.notifier.onRebootCountdownStart(check, calm, countdownSec).catch(() => {});
    }
    this.pendingRebootTimer = setTimeout(() => {
      this.pendingRebootTimer = null;
      void this.executeUpdateReboot(check.currentVersion);
    }, countdownSec * 1000);
  }

  public async executeUpdateReboot(previousVersionHint?: string): Promise<{
    success: boolean;
    previousVersion: string;
    newVersion: string | null;
    elapsedSec: number;
    error?: string;
  }> {
    if (this.rebootInProgress) {
      return {
        success: false,
        previousVersion: previousVersionHint ?? "unknown",
        newVersion: null,
        elapsedSec: 0,
        error: "Un redémarrage est déjà en cours.",
      };
    }

    this.cancelPendingReboot();
    this.rebootInProgress = true;
    const startedAt = Date.now();
    let previousVersion = previousVersionHint ?? "unknown";

    try {
      if (!previousVersionHint) {
        const sys = await this.fbx.getSystem();
        previousVersion = sys.firmware_version;
      }
      console.log(`[Firmware] Triggering Freebox reboot (current v${previousVersion})...`);
      await this.fbx.reboot();

      // Wait for box to go down, then poll up to 10 minutes until it responds again
      await new Promise((r) => setTimeout(r, 25_000));
      let newVersion: string | null = null;
      const maxWaitMs = 10 * 60_000;

      while (Date.now() - startedAt < maxWaitMs) {
        await new Promise((r) => setTimeout(r, 15_000));
        try {
          const sys = await this.fbx.getSystem();
          if (sys?.firmware_version) {
            newVersion = sys.firmware_version;
            break;
          }
        } catch {
          // Still rebooting...
        }
      }

      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const outcome = {
        success: Boolean(newVersion),
        previousVersion,
        newVersion,
        elapsedSec,
        error: newVersion ? undefined : "La Freebox n'a pas répondu dans les 10 minutes.",
      };

      // Refresh firmware check state
      if (newVersion) {
        await this.checkNow({ notifyIfAvailable: false, reason: "post_reboot" }).catch(() => {});
      }

      if (this.notifier) {
        await this.notifier.onRebootResult(outcome).catch(() => {});
      }
      return outcome;
    } catch (err) {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const outcome = {
        success: false,
        previousVersion,
        newVersion: null,
        elapsedSec,
        error: err instanceof Error ? err.message : String(err),
      };
      if (this.notifier) {
        await this.notifier.onRebootResult(outcome).catch(() => {});
      }
      return outcome;
    } finally {
      this.rebootInProgress = false;
    }
  }
}
