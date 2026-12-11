import { AttachmentBuilder } from "discord.js";
import {
  renderBandwidthChart,
  renderDailyDigestDashboard,
  renderNetworkTopologyChart,
  renderThermalChart,
  renderTrafficBreakdownChart,
  type BandwidthPoint,
  type ThermalPoint,
} from "../charts/renderer.js";
import { config } from "../config.js";
import type { FreeboxClient } from "../freebox/client.js";
import { db } from "../storage/db.js";
import {
  buildDailyDigestContainer,
  buildGraphContainer,
} from "../ui/componentsV2.js";
import { formatDateLocal, formatDurationSeconds, formatGo } from "../utils/format.js";

const PERIOD_HOURS: Record<string, { hours: number; label: string }> = {
  "1h": { hours: 1, label: "1 heure" },
  "6h": { hours: 6, label: "6 heures" },
  "24h": { hours: 24, label: "24 heures" },
  "7j": { hours: 24 * 7, label: "7 jours" },
  "30j": { hours: 24 * 30, label: "30 jours" },
};

export class GraphService {
  private readonly fbx: FreeboxClient;

  constructor(fbx: FreeboxClient) {
    this.fbx = fbx;
  }

  public async buildGraphResponse(
    type: "debit" | "temp" | "trafic" | "reseau",
    rawPeriod?: string | null,
  ) {
    const period = rawPeriod || (type === "trafic" ? "today" : "24h");

    if (type === "debit") {
      const meta = PERIOD_HOURS[period] ?? PERIOD_HOURS["24h"];
      const nowSec = Math.floor(Date.now() / 1000);
      const startSec = nowSec - meta.hours * 3600;

      // Prefer Freebox RRD for immediate full history even on day 1; fallback to SQLite
      const rrd = await this.fbx.fetchRrd("net", startSec, nowSec, ["rate_down", "rate_up"]);
      let points: BandwidthPoint[] = [];

      if (rrd && rrd.data.length >= 2) {
        points = rrd.data.map((d) => ({
          tsMs: d.time * 1000,
          downBytesSec: Number(d.rate_down ?? 0),
          upBytesSec: Number(d.rate_up ?? 0),
        }));
      } else {
        const samples = db.getWanSamplesSince(Date.now() - meta.hours * 3600_000);
        points = samples.map((s) => ({
          tsMs: s.ts,
          downBytesSec: s.rate_down,
          upBytesSec: s.rate_up,
        }));
      }

      const sys = await this.fbx.getSystem().catch(() => null);
      const model = sys?.model_info?.pretty_name || "Freebox Server";
      const png = await renderBandwidthChart({
        title: `Débit Réseau — ${model}`,
        subtitle: "Téléchargement (Download) & Envoi (Upload) en temps réel",
        periodLabel: meta.label,
        points,
      });

      const imageName = `freebox-debit-${period}.png`;
      return {
        container: buildGraphContainer({
          title: `📈 Débit Freebox (${meta.label})`,
          description: `Analyse Download / Upload sur les dernières **${meta.label}** (${points.length} mesures).`,
          graphType: "debit",
          period,
          imageName,
        }),
        attachment: new AttachmentBuilder(png, { name: imageName }),
      };
    }

    if (type === "temp") {
      const meta = PERIOD_HOURS[period] ?? PERIOD_HOURS["24h"];
      const nowSec = Math.floor(Date.now() / 1000);
      const startSec = nowSec - meta.hours * 3600;

      const rrd = await this.fbx.fetchRrd("temp", startSec, nowSec);
      let points: ThermalPoint[] = [];

      if (rrd && rrd.data.length >= 2) {
        points = rrd.data.map((d) => {
          const cpuVals = Object.entries(d)
            .filter(([k, v]) => k.toLowerCase().includes("cpu") && typeof v === "number" && v > 0)
            .map(([, v]) => v);
          const hdd =
            typeof d.temp_hdd === "number"
              ? d.temp_hdd
              : typeof d.hdd === "number"
                ? d.hdd
                : null;
          const board =
            typeof d.temp_t1 === "number"
              ? d.temp_t1
              : typeof d.temp_sw === "number"
                ? d.temp_sw
                : null;
          const fan =
            typeof d.fan0_speed === "number"
              ? d.fan0_speed
              : typeof d.fan_speed === "number"
                ? d.fan_speed
                : null;
          return {
            tsMs: d.time * 1000,
            cpuTemp: cpuVals.length ? Math.max(...cpuVals) : null,
            hddTemp: hdd,
            boardTemp: board,
            fanRpm: fan,
          };
        });
      } else {
        const samples = db.getWanSamplesSince(Date.now() - meta.hours * 3600_000);
        points = samples.map((s) => ({
          tsMs: s.ts,
          cpuTemp: s.max_cpu_temp,
          hddTemp: s.hdd_temp,
          boardTemp: s.board_temp,
          fanRpm: s.fan_rpm,
        }));
      }

      const sys = await this.fbx.getSystem().catch(() => null);
      const model = sys?.model_info?.pretty_name || "Freebox Server";
      const png = await renderThermalChart({
        title: `Températures & Ventilation — ${model}`,
        subtitle: "Capteurs CPU, Disque/NVMe, Carte & Vitesse ventilateur (RPM)",
        periodLabel: meta.label,
        points,
      });

      const imageName = `freebox-temp-${period}.png`;
      return {
        container: buildGraphContainer({
          title: `🌡️ Températures & Ventilateur (${meta.label})`,
          description: `Suivi thermique des sondes internes de la Freebox sur **${meta.label}**.`,
          graphType: "temp",
          period,
          imageName,
        }),
        attachment: new AttachmentBuilder(png, { name: imageName }),
      };
    }

    if (type === "trafic") {
      if (period === "today" || period === "24h") {
        return this.buildDailyDigestResponse(formatDateLocal(new Date(), config.timezone));
      }
      const days = period === "30j" ? 30 : 7;
      const dailyTotals = db.getDailyTotalsRange(days);
      const topDevices = db.getTopDevicesForDays(days, 10);
      const png = await renderTrafficBreakdownChart({
        title: `Consommation Réseau — ${days} derniers jours`,
        periodLabel: `${days} jours`,
        dailyTotals,
        topDevices,
      });
      const totalBytes = dailyTotals.reduce(
        (acc, d) => acc + d.totalDownBytes + d.totalUpBytes,
        0,
      );
      const imageName = `freebox-trafic-${days}j.png`;
      return {
        container: buildGraphContainer({
          title: `📊 Trafic & Top Consommateurs (${days} jours)`,
          description: `Volume cumulé sur les ${days} derniers jours : **${formatGo(totalBytes)}**.`,
          graphType: "trafic",
          period,
          imageName,
        }),
        attachment: new AttachmentBuilder(png, { name: imageName }),
      };
    }

    // type === "reseau"
    const [sys, hosts, switchPorts] = await Promise.all([
      this.fbx.getSystem(),
      this.fbx.getLanHosts("pub"),
      this.fbx.getSwitchStatus(),
    ]);
    const model = sys.model_info?.pretty_name || "Freebox Server";
    const png = await renderNetworkTopologyChart({
      boxModel: model,
      hosts,
      switchPorts,
    });
    const activeCount = hosts.filter((h) => h.active).length;
    const imageName = "freebox-reseau-topology.png";
    return {
      container: buildGraphContainer({
        title: `🗺️ Topologie LAN, Wi-Fi & Switch`,
        description: `**${activeCount}** appareils actifs sur **${hosts.length}** connus — répartition par interface et qualité du signal Wi-Fi.`,
        graphType: "reseau",
        period: "live",
        imageName,
      }),
      attachment: new AttachmentBuilder(png, { name: imageName }),
    };
  }

  public async buildDailyDigestResponse(dateStr: string) {
    const [sys, ftth] = await Promise.all([
      this.fbx.getSystem().catch(() => null),
      this.fbx.getFtth().catch(() => null),
    ]);

    const summary = db.getDailyWanSummary(dateStr);
    const hourly = db.getHourlyBreakdownForDate(dateStr);
    const topDevices = db.getTopDevicesForDate(dateStr, 10);
    const switchPorts = db.getSwitchTrafficForDate(dateStr);

    const png = await renderDailyDigestDashboard({
      dateStr,
      boxModel: sys?.model_info?.pretty_name || "Freebox Server",
      firmwareVersion: sys?.firmware_version || "?",
      uptimeText: sys ? formatDurationSeconds(sys.uptime_val) : "—",
      ftthRxRaw: ftth?.sfp_pwr_rx ?? null,
      summary,
      hourly,
      topDevices,
      switchPorts,
    });

    const imageName = `freebox-rapport-${dateStr}.png`;
    return {
      container: buildDailyDigestContainer({
        dateStr,
        imageName,
        summary,
        topDevices,
        switchPorts,
      }),
      attachment: new AttachmentBuilder(png, { name: imageName }),
    };
  }
}
