import sharp from "sharp";
import { config } from "../config.js";
import type {
  DailyWanSummary,
  DeviceDailyRow,
  HourlyBucket,
  SwitchDailyRow,
} from "../storage/db.js";
import type { FreeboxLanHost, FreeboxSwitchPort } from "../freebox/types.js";
import {
  formatBytes,
  formatDateTimeFr,
  formatDbm,
  formatGo,
  formatRateMbps,
  truncateText,
} from "../utils/format.js";

const FONT = "DejaVu Sans, Liberation Sans, Segoe UI, Arial, sans-serif";
const WIDTH = 1440;

function esc(value: unknown): string {
  return String(value ?? "").replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case "'":
        return "&apos;";
      case '"':
        return "&quot;";
      default:
        return ch;
    }
  });
}

async function svgToPng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg, "utf-8")).png({ compressionLevel: 8 }).toBuffer();
}

function buildPolylinePath(
  points: Array<{ x: number; y: number }>,
): string {
  if (points.length === 0) return "";
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
}

function buildAreaPath(
  points: Array<{ x: number; y: number }>,
  baselineY: number,
): string {
  if (points.length === 0) return "";
  const line = buildPolylinePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${line} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

function formatAxisTime(tsMs: number, spanHours: number): string {
  const d = new Date(tsMs);
  try {
    if (spanHours <= 36) {
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: config.timezone,
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    }
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: config.timezone,
      day: "2-digit",
      month: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

function renderCard(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  sub: string,
  accent: string,
): string {
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#111827" stroke="#1f2937" stroke-width="1.5"/>
      <rect x="${x}" y="${y}" width="5" height="${h}" rx="2.5" fill="${accent}"/>
      <text x="${x + 20}" y="${y + 28}" fill="#94a3b8" font-family="${FONT}" font-size="13" font-weight="600" letter-spacing="0.6">${esc(label.toUpperCase())}</text>
      <text x="${x + 20}" y="${y + 64}" fill="#f8fafc" font-family="${FONT}" font-size="28" font-weight="700">${esc(value)}</text>
      <text x="${x + 20}" y="${y + 88}" fill="#64748b" font-family="${FONT}" font-size="13">${esc(truncateText(sub, 34))}</text>
    </g>
  `;
}

function niceMax(rawMax: number, floor = 10): number {
  const v = Math.max(floor, rawMax * 1.15);
  const mag = 10 ** Math.floor(Math.log10(v));
  const norm = v / mag;
  if (norm <= 1.2) return 1.2 * mag;
  if (norm <= 1.5) return 1.5 * mag;
  if (norm <= 2) return 2 * mag;
  if (norm <= 3) return 3 * mag;
  if (norm <= 5) return 5 * mag;
  if (norm <= 8) return 8 * mag;
  return 10 * mag;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeDonutArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  const clamped = Math.min(359.9, Math.max(0.1, endAngle - startAngle));
  const start = polarToCartesian(cx, cy, r, startAngle + clamped);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = clamped > 180 ? 1 : 0;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

// ============================================================================
// 1. BANDWIDTH GRAPH (1h / 6h / 24h / 7j / 30j)
// ============================================================================

export interface BandwidthPoint {
  tsMs: number;
  downBytesSec: number;
  upBytesSec: number;
}

export async function renderBandwidthChart(opts: {
  title: string;
  subtitle: string;
  periodLabel: string;
  points: BandwidthPoint[];
  totalDownBytes?: number;
  totalUpBytes?: number;
}): Promise<Buffer> {
  const H = 680;
  const pts = opts.points;

  const downMbps = pts.map((p) => (p.downBytesSec * 8) / 1_000_000);
  const upMbps = pts.map((p) => (p.upBytesSec * 8) / 1_000_000);

  const peakDown = downMbps.length ? Math.max(...downMbps) : 0;
  const peakUp = upMbps.length ? Math.max(...upMbps) : 0;
  const avgDown = downMbps.length
    ? downMbps.reduce((a, b) => a + b, 0) / downMbps.length
    : 0;
  const avgUp = upMbps.length
    ? upMbps.reduce((a, b) => a + b, 0) / upMbps.length
    : 0;

  // Estimate transferred volume if not supplied directly
  let totalDown = opts.totalDownBytes ?? 0;
  let totalUp = opts.totalUpBytes ?? 0;
  if (!opts.totalDownBytes && pts.length >= 2) {
    for (let i = 1; i < pts.length; i++) {
      const dt = Math.max(0, Math.min(3600, (pts[i].tsMs - pts[i - 1].tsMs) / 1000));
      totalDown += pts[i].downBytesSec * dt;
      totalUp += pts[i].upBytesSec * dt;
    }
  }

  const maxY = niceMax(Math.max(peakDown, peakUp), 10);
  const chartX = 92;
  const chartY = 230;
  const chartW = WIDTH - 140;
  const chartH = 365;
  const baseLineY = chartY + chartH;

  const minTs = pts.length ? pts[0].tsMs : Date.now() - 3600_000;
  const maxTs = pts.length ? pts[pts.length - 1].tsMs : Date.now();
  const tsSpan = Math.max(1, maxTs - minTs);
  const spanHours = tsSpan / 3600_000;

  const downCoords = pts.map((p, i) => ({
    x: chartX + ((p.tsMs - minTs) / tsSpan) * chartW,
    y: baseLineY - (downMbps[i] / maxY) * chartH,
  }));
  const upCoords = pts.map((p, i) => ({
    x: chartX + ((p.tsMs - minTs) / tsSpan) * chartW,
    y: baseLineY - (upMbps[i] / maxY) * chartH,
  }));

  // Grid Y lines
  const gridY: string[] = [];
  for (let i = 0; i <= 5; i++) {
    const frac = i / 5;
    const y = baseLineY - frac * chartH;
    const val = maxY * frac;
    const label = val >= 1000 ? `${(val / 1000).toFixed(1)}G` : `${val.toFixed(val < 10 ? 1 : 0)}`;
    gridY.push(
      `<line x1="${chartX}" y1="${y.toFixed(1)}" x2="${chartX + chartW}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${i === 0 ? "" : "4 4"}"/>`,
      `<text x="${chartX - 12}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="12">${esc(label)}</text>`,
    );
  }

  // X ticks
  const ticksX: string[] = [];
  const tickCount = 6;
  for (let i = 0; i <= tickCount; i++) {
    const frac = i / tickCount;
    const x = chartX + frac * chartW;
    const ts = minTs + frac * tsSpan;
    ticksX.push(
      `<line x1="${x.toFixed(1)}" y1="${baseLineY}" x2="${x.toFixed(1)}" y2="${baseLineY + 6}" stroke="#334155" stroke-width="1"/>`,
      `<text x="${x.toFixed(1)}" y="${baseLineY + 24}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="12">${esc(formatAxisTime(ts, spanHours))}</text>`,
    );
  }

  const cardW = 324;
  const gap = 18;
  const startX = 48;

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${H}" viewBox="0 0 ${WIDTH} ${H}">
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#090d16"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <linearGradient id="dlFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
      </linearGradient>
      <linearGradient id="ulFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#a855f7" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#a855f7" stop-opacity="0.02"/>
      </linearGradient>
    </defs>

    <rect width="${WIDTH}" height="${H}" fill="url(#bgGrad)"/>

    <!-- Header -->
    <text x="48" y="52" fill="#f8fafc" font-family="${FONT}" font-size="28" font-weight="700">${esc(opts.title)}</text>
    <text x="48" y="76" fill="#94a3b8" font-family="${FONT}" font-size="14">${esc(opts.subtitle)}</text>
    <rect x="${WIDTH - 220}" y="28" width="172" height="36" rx="18" fill="#1e293b" stroke="#38bdf8" stroke-width="1.2"/>
    <text x="${WIDTH - 134}" y="51" text-anchor="middle" fill="#38bdf8" font-family="${FONT}" font-size="14" font-weight="700">${esc(opts.periodLabel)}</text>

    <!-- KPI Cards -->
    ${renderCard(startX, 98, cardW, 102, "Pic Download", `${peakDown.toFixed(1)} Mbps`, `Moyenne : ${avgDown.toFixed(1)} Mbps`, "#38bdf8")}
    ${renderCard(startX + (cardW + gap), 98, cardW, 102, "Pic Upload", `${peakUp.toFixed(1)} Mbps`, `Moyenne : ${avgUp.toFixed(1)} Mbps`, "#a855f7")}
    ${renderCard(startX + (cardW + gap) * 2, 98, cardW, 102, "Volume Téléchargé", formatGo(totalDown), "Sur la période affichée", "#22d3ee")}
    ${renderCard(startX + (cardW + gap) * 3, 98, cardW, 102, "Volume Uploadé", formatGo(totalUp), `Total : ${formatGo(totalDown + totalUp)}`, "#c084fc")}

    <!-- Chart Frame -->
    <rect x="48" y="214" width="${WIDTH - 96}" height="422" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="242" fill="#94a3b8" font-family="${FONT}" font-size="12" font-weight="600">DÉBIT (Mbps)</text>

    <!-- Legend -->
    <circle cx="${WIDTH - 290}" cy="238" r="5" fill="#38bdf8"/>
    <text x="${WIDTH - 278}" y="242" fill="#e2e8f0" font-family="${FONT}" font-size="13">Download (↓)</text>
    <circle cx="${WIDTH - 165}" cy="238" r="5" fill="#a855f7"/>
    <text x="${WIDTH - 153}" y="242" fill="#e2e8f0" font-family="${FONT}" font-size="13">Upload (↑)</text>

    ${gridY.join("\n")}
    ${ticksX.join("\n")}

    ${
      pts.length >= 2
        ? `
      <path d="${buildAreaPath(downCoords, baseLineY)}" fill="url(#dlFill)"/>
      <path d="${buildAreaPath(upCoords, baseLineY)}" fill="url(#ulFill)"/>
      <path d="${buildPolylinePath(downCoords)}" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="${buildPolylinePath(upCoords)}" fill="none" stroke="#a855f7" stroke-width="2.2" stroke-linejoin="round"/>
    `
        : `<text x="${WIDTH / 2}" y="${chartY + chartH / 2}" text-anchor="middle" fill="#64748b" font-family="${FONT}" font-size="18">Collecte en cours — pas encore assez de points sur cette période</text>`
    }

    <!-- Footer -->
    <text x="48" y="${H - 16}" fill="#475569" font-family="${FONT}" font-size="12">FreeBot Vision • Généré le ${esc(formatDateTimeFr())}</text>
    <text x="${WIDTH - 48}" y="${H - 16}" text-anchor="end" fill="#475569" font-family="${FONT}" font-size="12">${pts.length} mesures</text>
  </svg>`;

  return svgToPng(svg);
}

// ============================================================================
// 2. THERMAL & FAN GRAPH
// ============================================================================

export interface ThermalPoint {
  tsMs: number;
  cpuTemp: number | null;
  hddTemp: number | null;
  boardTemp: number | null;
  fanRpm: number | null;
}

export async function renderThermalChart(opts: {
  title: string;
  subtitle: string;
  periodLabel: string;
  points: ThermalPoint[];
}): Promise<Buffer> {
  const H = 740;
  const pts = opts.points;

  const validCpu = pts.map((p) => p.cpuTemp).filter((v): v is number => v !== null && v > 0);
  const validHdd = pts.map((p) => p.hddTemp).filter((v): v is number => v !== null && v > 0);
  const validFan = pts.map((p) => p.fanRpm).filter((v): v is number => v !== null && v >= 0);

  const curCpu = validCpu.at(-1) ?? null;
  const maxCpu = validCpu.length ? Math.max(...validCpu) : null;
  const curHdd = validHdd.at(-1) ?? null;
  const maxHdd = validHdd.length ? Math.max(...validHdd) : null;
  const curFan = validFan.at(-1) ?? null;
  const avgFan = validFan.length
    ? Math.round(validFan.reduce((a, b) => a + b, 0) / validFan.length)
    : null;

  const healthLabel =
    maxCpu === null
      ? "Inconnu"
      : maxCpu < 68
        ? "Optimal"
        : maxCpu < 78
          ? "Chaud"
          : "Élevé";
  const healthColor =
    maxCpu === null
      ? "#94a3b8"
      : maxCpu < 68
        ? "#22c55e"
        : maxCpu < 78
          ? "#f59e0b"
          : "#ef4444";

  const minTs = pts.length ? pts[0].tsMs : Date.now() - 3600_000;
  const maxTs = pts.length ? pts[pts.length - 1].tsMs : Date.now();
  const tsSpan = Math.max(1, maxTs - minTs);
  const spanHours = tsSpan / 3600_000;

  // Temp chart area
  const chartX = 92;
  const tempY = 235;
  const tempH = 260;
  const tempBase = tempY + tempH;
  const chartW = WIDTH - 140;

  const minTemp = 25;
  const maxTemp = Math.max(85, Math.ceil(((maxCpu ?? 65) + 10) / 10) * 10);
  const tempSpan = maxTemp - minTemp;

  const mapTempCoords = (getter: (p: ThermalPoint) => number | null) =>
    pts
      .filter((p) => {
        const v = getter(p);
        return v !== null && v > 0;
      })
      .map((p) => ({
        x: chartX + ((p.tsMs - minTs) / tsSpan) * chartW,
        y: tempBase - ((Math.max(minTemp, getter(p)!) - minTemp) / tempSpan) * tempH,
      }));

  const cpuCoords = mapTempCoords((p) => p.cpuTemp);
  const hddCoords = mapTempCoords((p) => p.hddTemp);
  const boardCoords = mapTempCoords((p) => p.boardTemp);

  // Fan chart area
  const fanY = 540;
  const fanH = 125;
  const fanBase = fanY + fanH;
  const maxFan = niceMax(validFan.length ? Math.max(...validFan) : 1200, 1000);
  const fanCoords = pts
    .filter((p) => p.fanRpm !== null)
    .map((p) => ({
      x: chartX + ((p.tsMs - minTs) / tsSpan) * chartW,
      y: fanBase - ((p.fanRpm ?? 0) / maxFan) * fanH,
    }));

  const gridTemp: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = tempBase - frac * tempH;
    const val = Math.round(minTemp + frac * tempSpan);
    gridTemp.push(
      `<line x1="${chartX}" y1="${y.toFixed(1)}" x2="${chartX + chartW}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${i === 0 ? "" : "4 4"}"/>`,
      `<text x="${chartX - 12}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="12">${val}°C</text>`,
    );
  }

  const gridFan: string[] = [];
  for (let i = 0; i <= 2; i++) {
    const frac = i / 2;
    const y = fanBase - frac * fanH;
    const val = Math.round(frac * maxFan);
    gridFan.push(
      `<line x1="${chartX}" y1="${y.toFixed(1)}" x2="${chartX + chartW}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${i === 0 ? "" : "4 4"}"/>`,
      `<text x="${chartX - 12}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="11">${val}</text>`,
    );
  }

  const ticksX: string[] = [];
  for (let i = 0; i <= 6; i++) {
    const frac = i / 6;
    const x = chartX + frac * chartW;
    ticksX.push(
      `<text x="${x.toFixed(1)}" y="${fanBase + 22}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="12">${esc(formatAxisTime(minTs + frac * tsSpan, spanHours))}</text>`,
    );
  }

  const cardW = 324;
  const gap = 18;
  const startX = 48;

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${H}" viewBox="0 0 ${WIDTH} ${H}">
    <defs>
      <linearGradient id="bgT" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#090d16"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <linearGradient id="fanFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#22d3ee" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <rect width="${WIDTH}" height="${H}" fill="url(#bgT)"/>

    <text x="48" y="52" fill="#f8fafc" font-family="${FONT}" font-size="28" font-weight="700">${esc(opts.title)}</text>
    <text x="48" y="76" fill="#94a3b8" font-family="${FONT}" font-size="14">${esc(opts.subtitle)}</text>
    <rect x="${WIDTH - 220}" y="28" width="172" height="36" rx="18" fill="#1e293b" stroke="${healthColor}" stroke-width="1.2"/>
    <text x="${WIDTH - 134}" y="51" text-anchor="middle" fill="${healthColor}" font-family="${FONT}" font-size="14" font-weight="700">${esc(opts.periodLabel)}</text>

    ${renderCard(startX, 98, cardW, 102, "CPU Max Actuel", curCpu !== null ? `${curCpu.toFixed(0)} °C` : "—", `Pic période : ${maxCpu !== null ? `${maxCpu.toFixed(0)} °C` : "—"}`, "#f97316")}
    ${renderCard(startX + (cardW + gap), 98, cardW, 102, "Disque / NVMe", curHdd !== null ? `${curHdd.toFixed(0)} °C` : "—", `Pic période : ${maxHdd !== null ? `${maxHdd.toFixed(0)} °C` : "—"}`, "#facc15")}
    ${renderCard(startX + (cardW + gap) * 2, 98, cardW, 102, "Ventilateur", curFan !== null ? `${curFan} RPM` : "—", `Moyenne : ${avgFan !== null ? `${avgFan} RPM` : "—"}`, "#22d3ee")}
    ${renderCard(startX + (cardW + gap) * 3, 98, cardW, 102, "Santé Thermique", healthLabel, "Surveillance capteurs Freebox", healthColor)}

    <rect x="48" y="214" width="${WIDTH - 96}" height="486" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="236" fill="#94a3b8" font-family="${FONT}" font-size="12" font-weight="600">TEMPÉRATURES (°C)</text>

    <circle cx="${WIDTH - 380}" cy="232" r="5" fill="#f97316"/>
    <text x="${WIDTH - 368}" y="236" fill="#e2e8f0" font-family="${FONT}" font-size="12">CPU</text>
    <circle cx="${WIDTH - 290}" cy="232" r="5" fill="#facc15"/>
    <text x="${WIDTH - 278}" y="236" fill="#e2e8f0" font-family="${FONT}" font-size="12">Disque</text>
    <circle cx="${WIDTH - 190}" cy="232" r="5" fill="#38bdf8"/>
    <text x="${WIDTH - 178}" y="236" fill="#e2e8f0" font-family="${FONT}" font-size="12">Carte / T1</text>

    ${gridTemp.join("\n")}
    ${cpuCoords.length >= 2 ? `<path d="${buildPolylinePath(cpuCoords)}" fill="none" stroke="#f97316" stroke-width="2.6"/>` : ""}
    ${hddCoords.length >= 2 ? `<path d="${buildPolylinePath(hddCoords)}" fill="none" stroke="#facc15" stroke-width="2.2"/>` : ""}
    ${boardCoords.length >= 2 ? `<path d="${buildPolylinePath(boardCoords)}" fill="none" stroke="#38bdf8" stroke-width="2"/>` : ""}

    <text x="72" y="528" fill="#94a3b8" font-family="${FONT}" font-size="12" font-weight="600">VENTILATION (RPM)</text>
    ${gridFan.join("\n")}
    ${
      fanCoords.length >= 2
        ? `<path d="${buildAreaPath(fanCoords, fanBase)}" fill="url(#fanFill)"/>
           <path d="${buildPolylinePath(fanCoords)}" fill="none" stroke="#22d3ee" stroke-width="2.2"/>`
        : ""
    }
    ${ticksX.join("\n")}

    <text x="48" y="${H - 16}" fill="#475569" font-family="${FONT}" font-size="12">FreeBot Vision • Généré le ${esc(formatDateTimeFr())}</text>
  </svg>`;

  return svgToPng(svg);
}

// ============================================================================
// 3. FLAGSHIP DAILY NETWORK & TRAFFIC DIGEST INFOGRAPHIC (1440px HD)
// ============================================================================

export async function renderDailyDigestDashboard(opts: {
  dateStr: string;
  boxModel: string;
  firmwareVersion: string;
  uptimeText: string;
  ftthRxRaw?: number | null;
  summary: DailyWanSummary;
  hourly: HourlyBucket[];
  topDevices: DeviceDailyRow[];
  switchPorts: SwitchDailyRow[];
}): Promise<Buffer> {
  const devices = opts.topDevices.slice(0, 10);
  const switches = opts.switchPorts.filter((s) => s.rx_bytes + s.tx_bytes > 0).slice(0, 5);

  const devicesSectionH = Math.max(260, 76 + Math.max(1, devices.length) * 40);
  const switchSectionH = switches.length > 0 ? 74 + switches.length * 36 : 0;
  const H = 610 + devicesSectionH + (switchSectionH ? switchSectionH + 20 : 0) + 42;

  const s = opts.summary;
  const totalVol = s.totalDownBytes + s.totalUpBytes;

  // Map 24 hourly buckets (0..23)
  const byHour = new Map(opts.hourly.map((h) => [h.hour, h]));
  const hours = Array.from({ length: 24 }, (_, h) => {
    const b = byHour.get(h);
    return {
      hour: h,
      downMbps: b ? (b.avgDownRate * 8) / 1_000_000 : 0,
      upMbps: b ? (b.avgUpRate * 8) / 1_000_000 : 0,
      devices: b ? b.avgDevices : 0,
      volBytes: b ? b.totalDownBytes + b.totalUpBytes : 0,
    };
  });

  // 24h Hourly chart geometry (Left 880px)
  const cX = 92;
  const cY = 264;
  const cW = 830;
  const cH = 260;
  const cBase = cY + cH;
  const maxMbps = niceMax(
    Math.max(...hours.map((h) => Math.max(h.downMbps, h.upMbps))),
    10,
  );
  const dlPts = hours.map((h, i) => ({
    x: cX + (i / 23) * cW,
    y: cBase - (h.downMbps / maxMbps) * cH,
  }));
  const ulPts = hours.map((h, i) => ({
    x: cX + (i / 23) * cW,
    y: cBase - (h.upMbps / maxMbps) * cH,
  }));

  const grid24: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = cBase - frac * cH;
    const val = maxMbps * frac;
    grid24.push(
      `<line x1="${cX}" y1="${y.toFixed(1)}" x2="${cX + cW}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${i === 0 ? "" : "4 4"}"/>`,
      `<text x="${cX - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="11">${val.toFixed(val < 10 ? 1 : 0)}</text>`,
    );
  }
  const xHours: string[] = [];
  for (let h = 0; h < 24; h += 3) {
    const x = cX + (h / 23) * cW;
    xHours.push(
      `<text x="${x.toFixed(1)}" y="${cBase + 20}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="11">${String(h).padStart(2, "0")}h</text>`,
    );
  }

  // Right card: Donut DL vs UL + Calmest hour badge
  const donutCx = 1175;
  const donutCy = 376;
  const donutR = 76;
  const dlFrac = totalVol > 0 ? s.totalDownBytes / totalVol : 0.5;
  const dlAngle = dlFrac * 360;

  // Top devices bar rows
  const devCardY = 588;
  const maxDevBytes = Math.max(
    1,
    ...devices.map((d) => d.rx_bytes + d.tx_bytes),
  );
  const devRowsSvg =
    devices.length > 0
      ? devices
          .map((d, idx) => {
            const ry = devCardY + 62 + idx * 40;
            const total = d.rx_bytes + d.tx_bytes;
            const barMaxW = 640;
            const rxW = (d.rx_bytes / maxDevBytes) * barMaxW;
            const txW = (d.tx_bytes / maxDevBytes) * barMaxW;
            const connBadge =
              d.connectivity === "wifi"
                ? `Wi-Fi ${d.band ? d.band.toUpperCase() : ""}`.trim()
                : d.connectivity === "ethernet"
                  ? "Ethernet"
                  : "LAN";
            const badgeColor =
              d.connectivity === "wifi" ? "#38bdf8" : "#22c55e";

            return `
            <g>
              <text x="72" y="${ry + 18}" fill="#64748b" font-family="${FONT}" font-size="13" font-weight="700">#${idx + 1}</text>
              <text x="108" y="${ry + 18}" fill="#f1f5f9" font-family="${FONT}" font-size="14" font-weight="600">${esc(truncateText(d.hostname, 24))}</text>
              <text x="330" y="${ry + 18}" fill="#64748b" font-family="${FONT}" font-size="12">${esc(d.ip ?? d.mac)}</text>
              <rect x="444" y="${ry + 3}" width="84" height="22" rx="11" fill="#1e293b"/>
              <text x="486" y="${ry + 18}" text-anchor="middle" fill="${badgeColor}" font-family="${FONT}" font-size="11" font-weight="600">${esc(connBadge)}</text>

              <rect x="546" y="${ry + 5}" width="${barMaxW}" height="18" rx="9" fill="#172033"/>
              ${rxW > 1 ? `<rect x="546" y="${ry + 5}" width="${Math.max(4, rxW).toFixed(1)}" height="18" rx="9" fill="#38bdf8"/>` : ""}
              ${txW > 1 ? `<rect x="${(546 + rxW).toFixed(1)}" y="${ry + 5}" width="${Math.max(3, Math.min(barMaxW - rxW, txW)).toFixed(1)}" height="18" rx="4" fill="#a855f7"/>` : ""}

              <text x="${WIDTH - 72}" y="${ry + 19}" text-anchor="end" fill="#e2e8f0" font-family="${FONT}" font-size="13" font-weight="700">${esc(formatGo(total))}</text>
            </g>
          `;
          })
          .join("\n")
      : `<text x="${WIDTH / 2}" y="${devCardY + 130}" text-anchor="middle" fill="#64748b" font-family="${FONT}" font-size="16">Aucune consommation par appareil enregistrée pour cette date</text>`;

  // Switch ports breakdown (captures wired clusters behind switches/repeaters!)
  const swCardY = devCardY + devicesSectionH + 20;
  const maxSwBytes = Math.max(1, ...switches.map((p) => p.rx_bytes + p.tx_bytes));
  const swSectionSvg =
    switches.length > 0
      ? `
      <rect x="48" y="${swCardY}" width="${WIDTH - 96}" height="${switchSectionH}" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
      <text x="72" y="${swCardY + 34}" fill="#f8fafc" font-family="${FONT}" font-size="16" font-weight="700">TRAFIC PAR PORT ETHERNET (SWITCH FREEBOX)</text>
      <text x="${WIDTH - 72}" y="${swCardY + 34}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="12">Inclut les machines filaires derrière répéteurs / switchs</text>
      ${switches
        .map((p, idx) => {
          const ry = swCardY + 56 + idx * 36;
          const total = p.rx_bytes + p.tx_bytes;
          const barW = (total / maxSwBytes) * 520;
          return `
            <text x="72" y="${ry + 16}" fill="#22c55e" font-family="${FONT}" font-size="13" font-weight="700">${esc(p.port_name)}</text>
            <text x="200" y="${ry + 16}" fill="#94a3b8" font-family="${FONT}" font-size="12">${esc(truncateText(p.hosts_summary || "Port filaire", 44))}</text>
            <rect x="650" y="${ry + 4}" width="520" height="16" rx="8" fill="#172033"/>
            <rect x="650" y="${ry + 4}" width="${Math.max(4, barW).toFixed(1)}" height="16" rx="8" fill="#10b981"/>
            <text x="${WIDTH - 72}" y="${ry + 17}" text-anchor="end" fill="#e2e8f0" font-family="${FONT}" font-size="13" font-weight="700">${esc(formatGo(total))}</text>
          `;
        })
        .join("\n")}
    `
      : "";

  const kpiW = 256;
  const kpiGap = 16;

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${H}" viewBox="0 0 ${WIDTH} ${H}">
    <defs>
      <linearGradient id="bgD" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#090d16"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <linearGradient id="dlAreaD" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
      </linearGradient>
      <linearGradient id="ulAreaD" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#a855f7" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#a855f7" stop-opacity="0.02"/>
      </linearGradient>
    </defs>

    <rect width="${WIDTH}" height="${H}" fill="url(#bgD)"/>

    <!-- Header -->
    <text x="48" y="52" fill="#f8fafc" font-family="${FONT}" font-size="28" font-weight="700">Rapport Réseau Quotidien — ${esc(opts.dateStr)}</text>
    <text x="48" y="77" fill="#94a3b8" font-family="${FONT}" font-size="14">${esc(opts.boxModel)} • Firmware v${esc(opts.firmwareVersion)} • Uptime ${esc(opts.uptimeText)}${opts.ftthRxRaw ? ` • Fibre Rx ${esc(formatDbm(opts.ftthRxRaw))}` : ""}</text>
    <rect x="${WIDTH - 224}" y="28" width="176" height="36" rx="18" fill="#172554" stroke="#38bdf8" stroke-width="1.2"/>
    <text x="${WIDTH - 136}" y="51" text-anchor="middle" fill="#38bdf8" font-family="${FONT}" font-size="14" font-weight="700">TOTAL : ${esc(formatGo(totalVol))}</text>

    <!-- 5 KPI Cards -->
    ${renderCard(48, 98, kpiW, 100, "Téléchargé (DL)", formatGo(s.totalDownBytes), `Pic : ${formatRateMbps(s.peakDownRate)}`, "#38bdf8")}
    ${renderCard(48 + (kpiW + kpiGap), 98, kpiW, 100, "Uploadé (UL)", formatGo(s.totalUpBytes), `Pic : ${formatRateMbps(s.peakUpRate)}`, "#a855f7")}
    ${renderCard(48 + (kpiW + kpiGap) * 2, 98, kpiW, 100, "Débit Moyen", formatRateMbps(s.avgDownRate), `UL moy : ${formatRateMbps(s.avgUpRate)}`, "#22d3ee")}
    ${renderCard(48 + (kpiW + kpiGap) * 3, 98, kpiW, 100, "Appareils Actifs", `${s.peakDevices} max`, `Min ${s.minDevices} • Moy ${s.avgDevices.toFixed(1)}`, "#22c55e")}
    ${renderCard(48 + (kpiW + kpiGap) * 4, 98, kpiW, 100, "Température CPU", s.avgCpuTemp !== null ? `${s.avgCpuTemp.toFixed(0)} °C` : "—", `Max ${s.maxCpuTemp !== null ? `${s.maxCpuTemp.toFixed(0)}°C` : "—"} • HDD ${s.avgHddTemp !== null ? `${s.avgHddTemp.toFixed(0)}°C` : "—"}`, "#f97316")}

    <!-- Left Panel: 24h Traffic Curve -->
    <rect x="48" y="218" width="906" height="350" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="246" fill="#f8fafc" font-family="${FONT}" font-size="15" font-weight="700">ACTIVITÉ RÉSEAU SUR 24H (Mbps moyens par heure)</text>
    <circle cx="760" cy="242" r="5" fill="#38bdf8"/>
    <text x="772" y="246" fill="#cbd5e1" font-family="${FONT}" font-size="12">DL</text>
    <circle cx="820" cy="242" r="5" fill="#a855f7"/>
    <text x="832" y="246" fill="#cbd5e1" font-family="${FONT}" font-size="12">UL</text>

    ${grid24.join("\n")}
    ${xHours.join("\n")}
    <path d="${buildAreaPath(dlPts, cBase)}" fill="url(#dlAreaD)"/>
    <path d="${buildAreaPath(ulPts, cBase)}" fill="url(#ulAreaD)"/>
    <path d="${buildPolylinePath(dlPts)}" fill="none" stroke="#38bdf8" stroke-width="2.5"/>
    <path d="${buildPolylinePath(ulPts)}" fill="none" stroke="#a855f7" stroke-width="2.2"/>

    <!-- Right Panel: DL / UL Donut Breakdown -->
    <rect x="974" y="218" width="418" height="350" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="998" y="246" fill="#f8fafc" font-family="${FONT}" font-size="15" font-weight="700">RÉPARTITION DOWNLOAD / UPLOAD</text>

    <circle cx="${donutCx}" cy="${donutCy}" r="${donutR}" fill="none" stroke="#1e293b" stroke-width="24"/>
    ${totalVol > 0 ? `<path d="${describeDonutArc(donutCx, donutCy, donutR, 0, dlAngle)}" fill="none" stroke="#38bdf8" stroke-width="24"/>` : ""}
    ${totalVol > 0 && dlAngle < 359 ? `<path d="${describeDonutArc(donutCx, donutCy, donutR, dlAngle, 360)}" fill="none" stroke="#a855f7" stroke-width="24"/>` : ""}
    <text x="${donutCx}" y="${donutCy - 4}" text-anchor="middle" fill="#f8fafc" font-family="${FONT}" font-size="22" font-weight="700">${esc(formatGo(totalVol, 1))}</text>
    <text x="${donutCx}" y="${donutCy + 18}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="12">Volume 24h</text>

    <circle cx="1012" cy="500" r="6" fill="#38bdf8"/>
    <text x="1028" y="504" fill="#e2e8f0" font-family="${FONT}" font-size="13">Download : ${esc(formatGo(s.totalDownBytes))} (${(dlFrac * 100).toFixed(0)}%)</text>
    <circle cx="1012" cy="528" r="6" fill="#a855f7"/>
    <text x="1028" y="532" fill="#e2e8f0" font-family="${FONT}" font-size="13">Upload : ${esc(formatGo(s.totalUpBytes))} (${((1 - dlFrac) * 100).toFixed(0)}%)</text>

    <!-- Top Consuming Machines Card -->
    <rect x="48" y="${devCardY}" width="${WIDTH - 96}" height="${devicesSectionH}" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="${devCardY + 34}" fill="#f8fafc" font-family="${FONT}" font-size="16" font-weight="700">TOP APPAREILS CONSOMMATEURS</text>
    <text x="${WIDTH - 72}" y="${devCardY + 34}" text-anchor="end" fill="#64748b" font-family="${FONT}" font-size="12">Bleu = Download • Violet = Upload</text>
    ${devRowsSvg}

    ${swSectionSvg}

    <text x="48" y="${H - 14}" fill="#475569" font-family="${FONT}" font-size="12">FreeBot Vision • ${s.sampleCount} échantillons collectés • Généré le ${esc(formatDateTimeFr())}</text>
  </svg>`;

  return svgToPng(svg);
}

// ============================================================================
// 4. MULTI-DAY TRAFFIC & TOP CONSUMERS CHART
// ============================================================================

export async function renderTrafficBreakdownChart(opts: {
  title: string;
  periodLabel: string;
  dailyTotals: Array<{ dateStr: string; totalDownBytes: number; totalUpBytes: number }>;
  topDevices: Array<{
    hostname: string;
    ip: string | null;
    connectivity: string | null;
    rx_bytes: number;
    tx_bytes: number;
  }>;
}): Promise<Buffer> {
  const devs = opts.topDevices.slice(0, 10);
  const days = opts.dailyTotals.slice(-14);
  const H = 420 + Math.max(240, 74 + Math.max(1, devs.length) * 38) + 40;

  const totalDown = days.reduce((a, b) => a + b.totalDownBytes, 0);
  const totalUp = days.reduce((a, b) => a + b.totalUpBytes, 0);

  // Bar chart of daily volumes
  const cX = 88;
  const cY = 128;
  const cW = WIDTH - 140;
  const cH = 225;
  const cBase = cY + cH;
  const maxDayGb = niceMax(
    Math.max(1, ...days.map((d) => (d.totalDownBytes + d.totalUpBytes) / 1024 ** 3)),
    2,
  );

  const barGap = 14;
  const barW = days.length > 0 ? Math.min(72, (cW - barGap * (days.length + 1)) / days.length) : 40;
  const barsSvg = days
    .map((d, i) => {
      const dlGb = d.totalDownBytes / 1024 ** 3;
      const ulGb = d.totalUpBytes / 1024 ** 3;
      const dlH = (dlGb / maxDayGb) * cH;
      const ulH = (ulGb / maxDayGb) * cH;
      const x = cX + barGap + i * (barW + barGap);
      const label = d.dateStr.slice(5);
      return `
        <rect x="${x.toFixed(1)}" y="${(cBase - dlH).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, dlH).toFixed(1)}" rx="5" fill="#38bdf8"/>
        <rect x="${x.toFixed(1)}" y="${(cBase - dlH - ulH).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, ulH).toFixed(1)}" rx="4" fill="#a855f7"/>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(cBase - dlH - ulH - 6).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-family="${FONT}" font-size="11">${(dlGb + ulGb).toFixed(1)}G</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${cBase + 20}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="11">${esc(label)}</text>
      `;
    })
    .join("\n");

  const devY = 408;
  const devH = Math.max(240, 74 + Math.max(1, devs.length) * 38);
  const maxDev = Math.max(1, ...devs.map((d) => d.rx_bytes + d.tx_bytes));

  const devRows = devs
    .map((d, idx) => {
      const y = devY + 60 + idx * 38;
      const total = d.rx_bytes + d.tx_bytes;
      const barMax = 680;
      const rxW = (d.rx_bytes / maxDev) * barMax;
      const txW = (d.tx_bytes / maxDev) * barMax;
      return `
        <text x="72" y="${y + 16}" fill="#64748b" font-family="${FONT}" font-size="13" font-weight="700">#${idx + 1}</text>
        <text x="108" y="${y + 16}" fill="#f1f5f9" font-family="${FONT}" font-size="14" font-weight="600">${esc(truncateText(d.hostname, 26))}</text>
        <text x="360" y="${y + 16}" fill="#64748b" font-family="${FONT}" font-size="12">${esc(d.ip ?? "—")}</text>
        <rect x="490" y="${y + 4}" width="${barMax}" height="16" rx="8" fill="#172033"/>
        <rect x="490" y="${y + 4}" width="${Math.max(4, rxW).toFixed(1)}" height="16" rx="8" fill="#38bdf8"/>
        ${txW > 1 ? `<rect x="${(490 + rxW).toFixed(1)}" y="${y + 4}" width="${Math.max(3, Math.min(barMax - rxW, txW)).toFixed(1)}" height="16" rx="4" fill="#a855f7"/>` : ""}
        <text x="${WIDTH - 72}" y="${y + 17}" text-anchor="end" fill="#e2e8f0" font-family="${FONT}" font-size="13" font-weight="700">${esc(formatGo(total))}</text>
      `;
    })
    .join("\n");

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${H}" viewBox="0 0 ${WIDTH} ${H}">
    <rect width="${WIDTH}" height="${H}" fill="#0a0f1c"/>
    <text x="48" y="50" fill="#f8fafc" font-family="${FONT}" font-size="26" font-weight="700">${esc(opts.title)}</text>
    <text x="48" y="74" fill="#94a3b8" font-family="${FONT}" font-size="14">Total période : ${esc(formatGo(totalDown + totalUp))} (↓ ${esc(formatGo(totalDown))} / ↑ ${esc(formatGo(totalUp))})</text>
    <rect x="${WIDTH - 210}" y="26" width="162" height="34" rx="17" fill="#1e293b" stroke="#38bdf8" stroke-width="1.2"/>
    <text x="${WIDTH - 129}" y="48" text-anchor="middle" fill="#38bdf8" font-family="${FONT}" font-size="13" font-weight="700">${esc(opts.periodLabel)}</text>

    <rect x="48" y="96" width="${WIDTH - 96}" height="292" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="120" fill="#94a3b8" font-family="${FONT}" font-size="12" font-weight="600">VOLUME QUOTIDIEN (Go — Bleu = DL, Violet = UL)</text>
    <line x1="${cX}" y1="${cBase}" x2="${cX + cW}" y2="${cBase}" stroke="#334155" stroke-width="1"/>
    ${barsSvg}

    <rect x="48" y="${devY}" width="${WIDTH - 96}" height="${devH}" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="${devY + 34}" fill="#f8fafc" font-family="${FONT}" font-size="16" font-weight="700">CLASSEMENT DES MACHINES SUR LA PÉRIODE</text>
    ${devs.length > 0 ? devRows : `<text x="${WIDTH / 2}" y="${devY + 120}" text-anchor="middle" fill="#64748b" font-family="${FONT}" font-size="15">Pas encore assez de données appareils</text>`}

    <text x="48" y="${H - 14}" fill="#475569" font-family="${FONT}" font-size="12">FreeBot Vision • Généré le ${esc(formatDateTimeFr())}</text>
  </svg>`;

  return svgToPng(svg);
}

// ============================================================================
// 5. NETWORK & WI-FI TOPOLOGY OVERVIEW CHART
// ============================================================================

export async function renderNetworkTopologyChart(opts: {
  boxModel: string;
  hosts: FreeboxLanHost[];
  switchPorts: FreeboxSwitchPort[];
}): Promise<Buffer> {
  const H = 640;
  const active = opts.hosts.filter((h) => h.active);
  const wifi6g = active.filter((h) => h.access_point?.wifi_information?.band === "6g").length;
  const wifi5g = active.filter((h) => h.access_point?.wifi_information?.band === "5g").length;
  const wifi24 = active.filter(
    (h) =>
      h.access_point?.connectivity_type === "wifi" &&
      h.access_point?.wifi_information?.band !== "6g" &&
      h.access_point?.wifi_information?.band !== "5g",
  ).length;
  const ethCount = active.filter((h) => h.access_point?.connectivity_type !== "wifi").length;

  const slices = [
    { label: "Ethernet", count: ethCount, color: "#22c55e" },
    { label: "Wi-Fi 5 GHz", count: wifi5g, color: "#38bdf8" },
    { label: "Wi-Fi 2.4 GHz", count: wifi24, color: "#f59e0b" },
    { label: "Wi-Fi 6 GHz", count: wifi6g, color: "#a855f7" },
  ].filter((s) => s.count > 0);

  const cx = 250;
  const cy = 350;
  const r = 108;
  let startA = 0;
  const totalAct = Math.max(1, active.length);
  const arcs = slices
    .map((sl) => {
      const span = (sl.count / totalAct) * 360;
      const d = describeDonutArc(cx, cy, r, startA, startA + span);
      startA += span;
      return `<path d="${d}" fill="none" stroke="${sl.color}" stroke-width="30"/>`;
    })
    .join("\n");

  const legend = slices
    .map((sl, i) => {
      const y = 505 + i * 26;
      return `
        <circle cx="92" cy="${y}" r="6" fill="${sl.color}"/>
        <text x="108" y="${y + 4}" fill="#e2e8f0" font-family="${FONT}" font-size="13">${esc(sl.label)} : ${sl.count} (${Math.round((sl.count / totalAct) * 100)}%)</text>
      `;
    })
    .join("\n");

  // Wi-Fi Signal quality list (top 10 active wifi hosts)
  const wifiHosts = active
    .filter((h) => typeof h.access_point?.wifi_information?.signal === "number")
    .sort((a, b) => (b.access_point?.wifi_information?.signal ?? -99) - (a.access_point?.wifi_information?.signal ?? -99))
    .slice(0, 10);

  const wifiRows = wifiHosts
    .map((h, i) => {
      const y = 174 + i * 38;
      const sig = h.access_point?.wifi_information?.signal ?? -90;
      const pct = Math.max(5, Math.min(100, Math.round(((sig + 90) / 55) * 100)));
      const col = sig >= -60 ? "#22c55e" : sig >= -72 ? "#f59e0b" : "#ef4444";
      const band = (h.access_point?.wifi_information?.band ?? "wifi").toUpperCase();
      return `
        <text x="530" y="${y + 15}" fill="#f1f5f9" font-family="${FONT}" font-size="13" font-weight="600">${esc(truncateText(h.primary_name || "Appareil", 22))}</text>
        <text x="735" y="${y + 15}" fill="#94a3b8" font-family="${FONT}" font-size="11">${esc(band)}</text>
        <rect x="795" y="${y + 4}" width="175" height="14" rx="7" fill="#172033"/>
        <rect x="795" y="${y + 4}" width="${((pct / 100) * 175).toFixed(1)}" height="14" rx="7" fill="${col}"/>
        <text x="982" y="${y + 15}" fill="${col}" font-family="${FONT}" font-size="12" font-weight="700">${sig} dBm</text>
      `;
    })
    .join("\n");

  // Switch ports panel (right)
  const sortedPorts = [...opts.switchPorts].sort((a, b) => a.id - b.id).slice(0, 8);
  const portRows = sortedPorts
    .map((p, i) => {
      const y = 174 + i * 52;
      const up = p.link === "up";
      const col = up ? "#22c55e" : "#475569";
      const hostCount = Array.isArray(p.mac_list) ? p.mac_list.length : 0;
      return `
        <rect x="1084" y="${y}" width="286" height="42" rx="10" fill="#111827" stroke="${up ? "#1e3a2f" : "#1e293b"}" stroke-width="1.2"/>
        <circle cx="1104" cy="${y + 21}" r="5" fill="${col}"/>
        <text x="1120" y="${y + 18}" fill="#f1f5f9" font-family="${FONT}" font-size="13" font-weight="700">${esc(p.name)}</text>
        <text x="1120" y="${y + 34}" fill="#94a3b8" font-family="${FONT}" font-size="11">${up ? `${p.speed ?? "?"} Mbps • ${hostCount} hôte(s)` : "Déconnecté"}</text>
      `;
    })
    .join("\n");

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${H}" viewBox="0 0 ${WIDTH} ${H}">
    <rect width="${WIDTH}" height="${H}" fill="#0a0f1c"/>
    <text x="48" y="52" fill="#f8fafc" font-family="${FONT}" font-size="26" font-weight="700">Topologie Réseau LAN &amp; Wi-Fi — ${esc(opts.boxModel)}</text>
    <text x="48" y="76" fill="#94a3b8" font-family="${FONT}" font-size="14">${active.length} appareils actifs sur ${opts.hosts.length} connus • ${sortedPorts.filter((p) => p.link === "up").length}/${sortedPorts.length} ports switch actifs</text>

    <!-- Left: Interface Donut -->
    <rect x="48" y="102" width="430" height="502" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="72" y="136" fill="#f8fafc" font-family="${FONT}" font-size="15" font-weight="700">RÉPARTITION DES CONNEXIONS</text>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#1e293b" stroke-width="30"/>
    ${arcs}
    <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#f8fafc" font-family="${FONT}" font-size="34" font-weight="700">${active.length}</text>
    <text x="${cx}" y="${cy + 20}" text-anchor="middle" fill="#94a3b8" font-family="${FONT}" font-size="13">Actifs</text>
    ${legend}

    <!-- Middle: Wi-Fi Signal Strength -->
    <rect x="502" y="102" width="540" height="502" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="526" y="136" fill="#f8fafc" font-family="${FONT}" font-size="15" font-weight="700">QUALITÉ SIGNAL WI-FI (dBm)</text>
    ${wifiHosts.length > 0 ? wifiRows : `<text x="772" y="340" text-anchor="middle" fill="#64748b" font-family="${FONT}" font-size="15">Aucun client Wi-Fi actif</text>`}

    <!-- Right: Switch Ports -->
    <rect x="1062" y="102" width="330" height="502" rx="16" fill="#0b1220" stroke="#1e293b" stroke-width="1.5"/>
    <text x="1084" y="136" fill="#f8fafc" font-family="${FONT}" font-size="15" font-weight="700">PORTS SWITCH ETHERNET</text>
    ${portRows}

    <text x="48" y="${H - 14}" fill="#475569" font-family="${FONT}" font-size="12">FreeBot Vision • Généré le ${esc(formatDateTimeFr())}</text>
  </svg>`;

  return svgToPng(svg);
}
