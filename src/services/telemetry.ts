import { config } from "../config.js";
import {
  extractSystemTemps,
  getHostMac,
  getHostPrimaryIpv4,
  type FreeboxClient,
} from "../freebox/client.js";
import type { McPortSyncService } from "./mcPortSync.js";
import { db } from "../storage/db.js";
import { getLocalTimeParts } from "../utils/format.js";

export interface LiveTelemetryState {
  lastCollectedAt: number | null;
  lastError: string | null;
  rateDown: number;
  rateUp: number;
  activeDevices: number;
  wifiDevices: number;
  ethDevices: number;
  maxCpuTemp: number | null;
  hddTemp: number | null;
  fanRpm: number | null;
  ftthRxDbm: number | null;
  activeDownloads: number;
}

export class TelemetryCollector {
  private readonly fbx: FreeboxClient;
  private readonly mcPorts: McPortSyncService;
  private timer: NodeJS.Timeout | null = null;
  private pruneCounter = 0;
  private collecting = false;
  private state: LiveTelemetryState = {
    lastCollectedAt: null,
    lastError: null,
    rateDown: 0,
    rateUp: 0,
    activeDevices: 0,
    wifiDevices: 0,
    ethDevices: 0,
    maxCpuTemp: null,
    hddTemp: null,
    fanRpm: null,
    ftthRxDbm: null,
    activeDownloads: 0,
  };

  constructor(fbx: FreeboxClient, mcPorts: McPortSyncService) {
    this.fbx = fbx;
    this.mcPorts = mcPorts;
  }

  public getState(): LiveTelemetryState {
    return { ...this.state };
  }

  public start(): void {
    if (this.timer) return;
    console.log(
      `[Telemetry] Starting collector every ${Math.round(config.telemetry.intervalMs / 1000)}s...`,
    );
    void this.collectOnce();
    this.timer = setInterval(() => {
      void this.collectOnce();
    }, config.telemetry.intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async collectOnce(): Promise<LiveTelemetryState> {
    if (this.collecting) return this.getState();
    this.collecting = true;
    try {
      const [system, connection, ftth, lanHosts, switchPorts, downloadStats] =
        await Promise.all([
          this.fbx.getSystem(),
          this.fbx.getConnection(),
          this.fbx.getFtth(),
          this.fbx.getLanHosts("pub"),
          this.fbx.getSwitchPortsWithStats(),
          this.fbx.getDownloadStats(),
        ]);

      const now = Date.now();
      const { dateStr, hour } = getLocalTimeParts(new Date(now), config.timezone);
      const temps = extractSystemTemps(system);

      const activeHosts = lanHosts.filter((h) => h.active);
      let wifiDevices = 0;
      let ethDevices = 0;

      for (const h of lanHosts) {
        const ap = h.access_point;
        const connType = ap?.connectivity_type ?? null;
        if (h.active) {
          if (connType === "wifi") wifiDevices++;
          else ethDevices++;
        }

        // Persist per-device counters for active hosts or hosts with traffic counters
        const hasCounters =
          typeof ap?.rx_bytes === "number" || typeof ap?.tx_bytes === "number";
        if (h.active || hasCounters) {
          db.upsertDeviceSample({
            dateStr,
            mac: getHostMac(h),
            hostname: h.primary_name || h.default_name || getHostMac(h),
            ip: getHostPrimaryIpv4(h),
            vendor: h.vendor_name || null,
            hostType: h.host_type || null,
            connectivity: connType,
            band: ap?.wifi_information?.band ?? null,
            apType: ap?.type ?? null,
            rxCounter: typeof ap?.rx_bytes === "number" ? ap.rx_bytes : null,
            txCounter: typeof ap?.tx_bytes === "number" ? ap.tx_bytes : null,
            rxRate: typeof ap?.rx_rate === "number" ? ap.rx_rate : 0,
            txRate: typeof ap?.tx_rate === "number" ? ap.tx_rate : 0,
            isActive: h.active,
            nowMs: now,
          });
        }
      }

      // Persist switch port counters (captures wired clusters behind switches/repeaters!)
      for (const port of switchPorts) {
        if (!port.stats) continue;
        const rxCounter = port.stats.rx_good_bytes ?? 0;
        const txCounter = port.stats.tx_bytes ?? 0;
        const rxRate = port.stats.rx_bytes_rate ?? 0;
        const txRate = port.stats.tx_bytes_rate ?? 0;
        const macList = Array.isArray(port.mac_list) ? port.mac_list : [];
        const hostsSummary = macList
          .map((m) => m.hostname)
          .filter(Boolean)
          .slice(0, 6)
          .join(", ");

        db.upsertSwitchPortSample({
          dateStr,
          portId: port.id,
          portName: port.name || `Port ${port.id}`,
          rxCounter,
          txCounter,
          rxRate,
          txRate,
          hostsSummary,
        });
      }

      const ftthRxDbm =
        typeof ftth?.sfp_pwr_rx === "number"
          ? Math.abs(ftth.sfp_pwr_rx) > 100
            ? ftth.sfp_pwr_rx / 100
            : ftth.sfp_pwr_rx
          : null;

      const mcPlayers = this.mcPorts.getTotalOnlinePlayers();

      db.insertWanSample({
        ts: now,
        date_str: dateStr,
        hour,
        rate_down: connection.rate_down ?? 0,
        rate_up: connection.rate_up ?? 0,
        bytes_down: connection.bytes_down ?? 0,
        bytes_up: connection.bytes_up ?? 0,
        active_devices: activeHosts.length,
        wifi_devices: wifiDevices,
        eth_devices: ethDevices,
        max_cpu_temp: temps.maxCpu,
        hdd_temp: temps.hddTemp,
        board_temp: temps.boardTemp,
        fan_rpm: temps.fanRpm,
        ftth_rx_dbm: ftthRxDbm,
        mc_players: mcPlayers,
      });

      this.state = {
        lastCollectedAt: now,
        lastError: null,
        rateDown: connection.rate_down ?? 0,
        rateUp: connection.rate_up ?? 0,
        activeDevices: activeHosts.length,
        wifiDevices,
        ethDevices,
        maxCpuTemp: temps.maxCpu,
        hddTemp: temps.hddTemp,
        fanRpm: temps.fanRpm,
        ftthRxDbm,
        activeDownloads: downloadStats?.nb_tasks_downloading ?? 0,
      };

      // Prune old records once per ~6 hours
      this.pruneCounter++;
      if (this.pruneCounter >= 360) {
        this.pruneCounter = 0;
        db.pruneOldData();
      }
    } catch (err) {
      this.state.lastError = err instanceof Error ? err.message : String(err);
      console.error("[Telemetry] Collection error:", this.state.lastError);
    } finally {
      this.collecting = false;
    }
    return this.getState();
  }
}
