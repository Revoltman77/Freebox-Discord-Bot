import { config } from "../config.js";
import { db } from "./db.js";

export interface RuntimeConfig {
  alertChannelId: string | null;
  reportChannelId: string | null;
  mcPortsChannelId: string | null;
  dmFallbackEnabled: boolean;
  firmwareMorningTime: string;
  firmwareEveningTime: string;
  autoUpdateEnabled: boolean;
  autoUpdateQuietStart: string;
  autoUpdateQuietEnd: string;
  autoUpdateMaxTrafficKbs: number;
  autoUpdateMaxActiveDevices: number;
  autoUpdateCalmMinutes: number;
  ignoredFirmwareVersion: string | null;
  snoozeFirmwareUntil: number;
  dailyReportEnabled: boolean;
  dailyReportTime: string;
  mcIdleTimeoutMinutes: number;
  mcNotifyEvents: boolean;
}

function getStr(key: string, fallback: string | null): string | null {
  const v = db.getSetting(key);
  return v !== null ? v : fallback;
}

function getBool(key: string, fallback: boolean): boolean {
  const v = db.getSetting(key);
  if (v === null) return fallback;
  return v === "true" || v === "1";
}

function getNum(key: string, fallback: number): number {
  const v = db.getSetting(key);
  if (v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const runtimeSettings = {
  get(): RuntimeConfig {
    return {
      alertChannelId: getStr("alert_channel_id", config.discord.alertChannelId),
      reportChannelId: getStr("report_channel_id", config.discord.reportChannelId),
      mcPortsChannelId: getStr("mcports_channel_id", config.discord.mcPortsChannelId),
      dmFallbackEnabled: getBool("dm_fallback_enabled", config.discord.dmFallbackEnabled),
      firmwareMorningTime: getStr("fw_morning_time", config.firmware.morningTime) ?? "08:30",
      firmwareEveningTime: getStr("fw_evening_time", config.firmware.eveningTime) ?? "20:30",
      autoUpdateEnabled: getBool("auto_update_enabled", config.firmware.autoUpdateEnabled),
      autoUpdateQuietStart: getStr("auto_update_quiet_start", config.firmware.quietStart) ?? "02:00",
      autoUpdateQuietEnd: getStr("auto_update_quiet_end", config.firmware.quietEnd) ?? "06:30",
      autoUpdateMaxTrafficKbs: getNum("auto_update_max_traffic_kbs", config.firmware.maxTrafficKbs),
      autoUpdateMaxActiveDevices: getNum("auto_update_max_active_devices", config.firmware.maxActiveDevices),
      autoUpdateCalmMinutes: getNum("auto_update_calm_minutes", config.firmware.calmMinutes),
      ignoredFirmwareVersion: getStr("ignored_firmware_version", null),
      snoozeFirmwareUntil: getNum("snooze_firmware_until", 0),
      dailyReportEnabled: getBool("daily_report_enabled", config.dailyReport.enabled),
      dailyReportTime: getStr("daily_report_time", config.dailyReport.time) ?? "23:55",
      mcIdleTimeoutMinutes: getNum("mc_idle_timeout_minutes", config.minepanel.idleTimeoutMinutes),
      mcNotifyEvents: getBool("mc_notify_events", true),
    };
  },

  set(key: string, value: string | number | boolean | null): void {
    if (value === null) {
      db.setSetting(key, null);
    } else {
      db.setSetting(key, String(value));
    }
  },
};
