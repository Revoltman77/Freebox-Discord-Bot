import { config } from "../config.js";

export function formatBytes(bytes: number | null | undefined, decimals = 2): string {
  const b = Number(bytes ?? 0);
  if (!Number.isFinite(b) || b <= 0) return "0 o";
  const units = ["o", "Ko", "Mo", "Go", "To", "Po"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  const value = b / 1024 ** idx;
  return `${value.toFixed(idx === 0 ? 0 : decimals)} ${units[idx]}`;
}

export function formatGo(bytes: number | null | undefined, decimals = 2): string {
  const b = Number(bytes ?? 0);
  if (!Number.isFinite(b) || b <= 0) return "0.00 Go";
  const gb = b / (1024 ** 3);
  if (gb < 0.01) {
    return `${(b / (1024 ** 2)).toFixed(1)} Mo`;
  }
  return `${gb.toFixed(decimals)} Go`;
}

/**
 * Formats Freebox byte/s rate into human-readable Mbps / Gbps / Kbps.
 */
export function formatRateMbps(bytesPerSec: number | null | undefined): string {
  const bps = Number(bytesPerSec ?? 0) * 8;
  if (!Number.isFinite(bps) || bps <= 0) return "0 Mbps";
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(0)} Kbps`;
  return `${bps.toFixed(0)} bps`;
}

export function formatRateBytes(bytesPerSec: number | null | undefined): string {
  const b = Number(bytesPerSec ?? 0);
  if (!Number.isFinite(b) || b <= 0) return "0 Ko/s";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} Go/s`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(2)} Mo/s`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} Ko/s`;
  return `${b.toFixed(0)} o/s`;
}

export function formatBandwidthBps(bitsPerSec: number | null | undefined): string {
  const bps = Number(bitsPerSec ?? 0);
  if (!Number.isFinite(bps) || bps <= 0) return "—";
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(1)} Gbps`;
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(0)} Mbps`;
  return `${(bps / 1_000).toFixed(0)} Kbps`;
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor(Number(seconds ?? 0)));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}j`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  if (m > 0 || h > 0 || d > 0) parts.push(`${m}m`);
  if (d === 0 && h === 0) parts.push(`${s}s`);
  return parts.join(" ");
}

export function progressBar(percent: number, size = 12): string {
  const p = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const filled = Math.round((p / 100) * size);
  return `${"█".repeat(filled)}${"░".repeat(Math.max(0, size - filled))}`;
}

export function formatDateLocal(date: Date = new Date(), tz = config.timezone): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function formatDateTimeFr(date: Date | number = new Date(), tz = config.timezone): string {
  const d = typeof date === "number" ? new Date(date) : date;
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: tz,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function getLocalTimeParts(date: Date = new Date(), tz = config.timezone): {
  dateStr: string;
  hhmm: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const h = Number.parseInt(get("hour"), 10) % 24;
  const m = Number.parseInt(get("minute"), 10);
  const hh = String(h).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return {
    dateStr: `${get("year")}-${get("month")}-${get("day")}`,
    hhmm: `${hh}:${mm}`,
    hour: h,
    minute: m,
  };
}

export function isTimeInWindow(currentHHMM: string, startHHMM: string, endHHMM: string): boolean {
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map((n) => Number.parseInt(n, 10) || 0);
    return h * 60 + m;
  };
  const cur = toMin(currentHHMM);
  const start = toMin(startHHMM);
  const end = toMin(endHHMM);
  if (start === end) return true;
  if (start < end) return cur >= start && cur <= end;
  // Overnight window (e.g., 23:00 to 06:30)
  return cur >= start || cur <= end;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function hostTypeIcon(hostType?: string): string {
  switch ((hostType ?? "").toLowerCase()) {
    case "smartphone":
      return "📱";
    case "tablet":
      return "📲";
    case "laptop":
      return "💻";
    case "workstation":
      return "🖥️";
    case "tv":
    case "multimedia_device":
    case "freebox_player":
    case "freebox_mini":
      return "📺";
    case "gaming_console":
      return "🎮";
    case "nas":
      return "🗄️";
    case "printer":
      return "🖨️";
    case "ip_camera":
      return "📷";
    case "light":
    case "home_automation":
      return "💡";
    case "networking_device":
    case "repeater":
      return "📡";
    case "watch":
      return "⌚";
    case "car":
      return "🚗";
    default:
      return "🔌";
  }
}

export function truncateText(str: string, maxLen: number): string {
  const s = (str ?? "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function formatDbm(rawValue: number | null | undefined): string {
  if (rawValue === null || rawValue === undefined || !Number.isFinite(rawValue)) return "—";
  // Freebox FTTH sfp_pwr_rx/tx is expressed in 1/100 dBm (e.g. -1795 -> -17.95 dBm)
  const dbm = Math.abs(rawValue) > 100 ? rawValue / 100 : rawValue;
  return `${dbm >= 0 ? "+" : ""}${dbm.toFixed(2)} dBm`;
}
