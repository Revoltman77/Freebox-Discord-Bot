import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config.js";

export interface WanSampleRow {
  ts: number;
  date_str: string;
  hour: number;
  rate_down: number;
  rate_up: number;
  bytes_down: number;
  bytes_up: number;
  delta_down: number;
  delta_up: number;
  active_devices: number;
  wifi_devices: number;
  eth_devices: number;
  max_cpu_temp: number | null;
  hdd_temp: number | null;
  board_temp: number | null;
  fan_rpm: number | null;
  ftth_rx_dbm: number | null;
  mc_players: number;
}

export interface DeviceDailyRow {
  date_str: string;
  mac: string;
  hostname: string;
  ip: string | null;
  vendor: string | null;
  host_type: string | null;
  connectivity: string | null;
  band: string | null;
  ap_type: string | null;
  rx_bytes: number;
  tx_bytes: number;
  last_rx_counter: number;
  last_tx_counter: number;
  peak_rx_rate: number;
  peak_tx_rate: number;
  active_samples: number;
  last_seen: number;
}

export interface SwitchDailyRow {
  date_str: string;
  port_id: number;
  port_name: string;
  rx_bytes: number;
  tx_bytes: number;
  last_rx_counter: number;
  last_tx_counter: number;
  peak_rx_rate: number;
  peak_tx_rate: number;
  hosts_summary: string;
}

export interface FirmwareCheckRow {
  id: number;
  checked_at: number;
  current_version: string;
  latest_version: string;
  update_available: number;
  source: string;
  release_title: string | null;
  release_url: string | null;
  release_date: string | null;
  notes: string | null;
}

export interface PortEventRow {
  id: number;
  ts: number;
  server_id: string | null;
  server_name: string | null;
  port: number | null;
  proto: string;
  action: string;
  details: string;
}

export interface ExtraMcPortRow {
  id: number;
  server_id: string;
  port: number;
  proto: "tcp" | "udp";
  label: string;
  created_at: number;
}

export interface LivePanelRow {
  message_id: string;
  channel_id: string;
  guild_id: string;
  panel_type: "overview" | "traffic" | "mc-ports";
  created_at: number;
}

export interface DailyWanSummary {
  dateStr: string;
  totalDownBytes: number;
  totalUpBytes: number;
  peakDownRate: number;
  peakUpRate: number;
  avgDownRate: number;
  avgUpRate: number;
  peakDevices: number;
  minDevices: number;
  avgDevices: number;
  avgCpuTemp: number | null;
  maxCpuTemp: number | null;
  avgHddTemp: number | null;
  avgFanRpm: number | null;
  sampleCount: number;
}

export interface HourlyBucket {
  hour: number;
  avgDownRate: number;
  avgUpRate: number;
  maxDownRate: number;
  maxUpRate: number;
  totalDownBytes: number;
  totalUpBytes: number;
  avgDevices: number;
  avgCpuTemp: number | null;
  avgHddTemp: number | null;
  sampleCount: number;
}

class FreebotDatabase {
  private db: DatabaseSync;

  constructor(dbPath = config.storage.dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS wan_samples (
        ts INTEGER PRIMARY KEY,
        date_str TEXT NOT NULL,
        hour INTEGER NOT NULL,
        rate_down REAL NOT NULL DEFAULT 0,
        rate_up REAL NOT NULL DEFAULT 0,
        bytes_down INTEGER NOT NULL DEFAULT 0,
        bytes_up INTEGER NOT NULL DEFAULT 0,
        delta_down INTEGER NOT NULL DEFAULT 0,
        delta_up INTEGER NOT NULL DEFAULT 0,
        active_devices INTEGER NOT NULL DEFAULT 0,
        wifi_devices INTEGER NOT NULL DEFAULT 0,
        eth_devices INTEGER NOT NULL DEFAULT 0,
        max_cpu_temp REAL,
        hdd_temp REAL,
        board_temp REAL,
        fan_rpm REAL,
        ftth_rx_dbm REAL,
        mc_players INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_wan_samples_date ON wan_samples(date_str);

      CREATE TABLE IF NOT EXISTS device_daily_traffic (
        date_str TEXT NOT NULL,
        mac TEXT NOT NULL,
        hostname TEXT NOT NULL,
        ip TEXT,
        vendor TEXT,
        host_type TEXT,
        connectivity TEXT,
        band TEXT,
        ap_type TEXT,
        rx_bytes INTEGER NOT NULL DEFAULT 0,
        tx_bytes INTEGER NOT NULL DEFAULT 0,
        last_rx_counter INTEGER NOT NULL DEFAULT 0,
        last_tx_counter INTEGER NOT NULL DEFAULT 0,
        peak_rx_rate REAL NOT NULL DEFAULT 0,
        peak_tx_rate REAL NOT NULL DEFAULT 0,
        active_samples INTEGER NOT NULL DEFAULT 0,
        last_seen INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (date_str, mac)
      );
      CREATE INDEX IF NOT EXISTS idx_device_daily_date ON device_daily_traffic(date_str);

      CREATE TABLE IF NOT EXISTS switch_daily_traffic (
        date_str TEXT NOT NULL,
        port_id INTEGER NOT NULL,
        port_name TEXT NOT NULL,
        rx_bytes INTEGER NOT NULL DEFAULT 0,
        tx_bytes INTEGER NOT NULL DEFAULT 0,
        last_rx_counter INTEGER NOT NULL DEFAULT 0,
        last_tx_counter INTEGER NOT NULL DEFAULT 0,
        peak_rx_rate REAL NOT NULL DEFAULT 0,
        peak_tx_rate REAL NOT NULL DEFAULT 0,
        hosts_summary TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (date_str, port_id)
      );

      CREATE TABLE IF NOT EXISTS firmware_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        checked_at INTEGER NOT NULL,
        current_version TEXT NOT NULL,
        latest_version TEXT NOT NULL,
        update_available INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        release_title TEXT,
        release_url TEXT,
        release_date TEXT,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS port_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        server_id TEXT,
        server_name TEXT,
        port INTEGER,
        proto TEXT NOT NULL DEFAULT 'tcp',
        action TEXT NOT NULL,
        details TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_port_events_ts ON port_events(ts DESC);

      CREATE TABLE IF NOT EXISTS extra_mc_ports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        port INTEGER NOT NULL,
        proto TEXT NOT NULL DEFAULT 'tcp',
        label TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        UNIQUE(server_id, port, proto)
      );

      CREATE TABLE IF NOT EXISTS mc_server_locks (
        server_id TEXT PRIMARY KEY,
        lock_auto_stop INTEGER NOT NULL DEFAULT 0,
        force_port_state TEXT, -- 'open' | 'closed' | NULL
        expires_at INTEGER,    -- ms epoch or NULL for permanent
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS live_panels (
        message_id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        panel_type TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bot_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  // --- Settings KV ---

  public getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM bot_settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  public setSetting(key: string, value: string | null): void {
    if (value === null || value === "") {
      this.db.prepare("DELETE FROM bot_settings WHERE key = ?").run(key);
    } else {
      this.db
        .prepare("INSERT INTO bot_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(key, value);
    }
  }

  public getAllSettings(): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM bot_settings").all() as Array<{
      key: string;
      value: string;
    }>;
    const out: Record<string, string> = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  // --- WAN Telemetry ---

  public getLastWanSample(): WanSampleRow | null {
    const row = this.db.prepare("SELECT * FROM wan_samples ORDER BY ts DESC LIMIT 1").get() as
      | WanSampleRow
      | undefined;
    return row ?? null;
  }

  public insertWanSample(sample: Omit<WanSampleRow, "delta_down" | "delta_up">): {
    deltaDown: number;
    deltaUp: number;
  } {
    const prev = this.getLastWanSample();
    let deltaDown = 0;
    let deltaUp = 0;
    if (prev && sample.ts > prev.ts && sample.ts - prev.ts <= 3600_000) {
      deltaDown =
        sample.bytes_down >= prev.bytes_down
          ? sample.bytes_down - prev.bytes_down
          : Math.max(0, Math.round(sample.rate_down * ((sample.ts - prev.ts) / 1000)));
      deltaUp =
        sample.bytes_up >= prev.bytes_up
          ? sample.bytes_up - prev.bytes_up
          : Math.max(0, Math.round(sample.rate_up * ((sample.ts - prev.ts) / 1000)));
    } else {
      // First sample or gap > 1h: estimate delta for 1 interval from rate
      const intervalSec = Math.round(config.telemetry.intervalMs / 1000);
      deltaDown = Math.max(0, Math.round(sample.rate_down * intervalSec));
      deltaUp = Math.max(0, Math.round(sample.rate_up * intervalSec));
    }

    this.db
      .prepare(
        `INSERT OR REPLACE INTO wan_samples (
          ts, date_str, hour, rate_down, rate_up, bytes_down, bytes_up,
          delta_down, delta_up, active_devices, wifi_devices, eth_devices,
          max_cpu_temp, hdd_temp, board_temp, fan_rpm, ftth_rx_dbm, mc_players
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sample.ts,
        sample.date_str,
        sample.hour,
        sample.rate_down,
        sample.rate_up,
        sample.bytes_down,
        sample.bytes_up,
        deltaDown,
        deltaUp,
        sample.active_devices,
        sample.wifi_devices,
        sample.eth_devices,
        sample.max_cpu_temp,
        sample.hdd_temp,
        sample.board_temp,
        sample.fan_rpm,
        sample.ftth_rx_dbm,
        sample.mc_players,
      );

    return { deltaDown, deltaUp };
  }

  public getWanSamplesSince(sinceMs: number): WanSampleRow[] {
    return this.db
      .prepare("SELECT * FROM wan_samples WHERE ts >= ? ORDER BY ts ASC")
      .all(sinceMs) as unknown as WanSampleRow[];
  }

  public getWanSamplesForDate(dateStr: string): WanSampleRow[] {
    return this.db
      .prepare("SELECT * FROM wan_samples WHERE date_str = ? ORDER BY ts ASC")
      .all(dateStr) as unknown as WanSampleRow[];
  }

  public getDailyWanSummary(dateStr: string): DailyWanSummary {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) as sampleCount,
          COALESCE(SUM(delta_down), 0) as totalDownBytes,
          COALESCE(SUM(delta_up), 0) as totalUpBytes,
          COALESCE(MAX(rate_down), 0) as peakDownRate,
          COALESCE(MAX(rate_up), 0) as peakUpRate,
          COALESCE(AVG(rate_down), 0) as avgDownRate,
          COALESCE(AVG(rate_up), 0) as avgUpRate,
          COALESCE(MAX(active_devices), 0) as peakDevices,
          COALESCE(MIN(active_devices), 0) as minDevices,
          COALESCE(AVG(active_devices), 0) as avgDevices,
          AVG(max_cpu_temp) as avgCpuTemp,
          MAX(max_cpu_temp) as maxCpuTemp,
          AVG(hdd_temp) as avgHddTemp,
          AVG(fan_rpm) as avgFanRpm
        FROM wan_samples
        WHERE date_str = ?`,
      )
      .get(dateStr) as Record<string, number | null>;

    return {
      dateStr,
      sampleCount: Number(row.sampleCount ?? 0),
      totalDownBytes: Number(row.totalDownBytes ?? 0),
      totalUpBytes: Number(row.totalUpBytes ?? 0),
      peakDownRate: Number(row.peakDownRate ?? 0),
      peakUpRate: Number(row.peakUpRate ?? 0),
      avgDownRate: Number(row.avgDownRate ?? 0),
      avgUpRate: Number(row.avgUpRate ?? 0),
      peakDevices: Number(row.peakDevices ?? 0),
      minDevices: Number(row.minDevices ?? 0),
      avgDevices: Number(row.avgDevices ?? 0),
      avgCpuTemp: row.avgCpuTemp !== null ? Number(row.avgCpuTemp) : null,
      maxCpuTemp: row.maxCpuTemp !== null ? Number(row.maxCpuTemp) : null,
      avgHddTemp: row.avgHddTemp !== null ? Number(row.avgHddTemp) : null,
      avgFanRpm: row.avgFanRpm !== null ? Number(row.avgFanRpm) : null,
    };
  }

  public getHourlyBreakdownForDate(dateStr: string): HourlyBucket[] {
    const rows = this.db
      .prepare(
        `SELECT
          hour,
          AVG(rate_down) as avgDownRate,
          AVG(rate_up) as avgUpRate,
          MAX(rate_down) as maxDownRate,
          MAX(rate_up) as maxUpRate,
          SUM(delta_down) as totalDownBytes,
          SUM(delta_up) as totalUpBytes,
          AVG(active_devices) as avgDevices,
          AVG(max_cpu_temp) as avgCpuTemp,
          AVG(hdd_temp) as avgHddTemp,
          COUNT(*) as sampleCount
        FROM wan_samples
        WHERE date_str = ?
        GROUP BY hour
        ORDER BY hour ASC`,
      )
      .all(dateStr) as Array<Record<string, number | null>>;

    return rows.map((r) => ({
      hour: Number(r.hour ?? 0),
      avgDownRate: Number(r.avgDownRate ?? 0),
      avgUpRate: Number(r.avgUpRate ?? 0),
      maxDownRate: Number(r.maxDownRate ?? 0),
      maxUpRate: Number(r.maxUpRate ?? 0),
      totalDownBytes: Number(r.totalDownBytes ?? 0),
      totalUpBytes: Number(r.totalUpBytes ?? 0),
      avgDevices: Number(r.avgDevices ?? 0),
      avgCpuTemp: r.avgCpuTemp !== null ? Number(r.avgCpuTemp) : null,
      avgHddTemp: r.avgHddTemp !== null ? Number(r.avgHddTemp) : null,
      sampleCount: Number(r.sampleCount ?? 0),
    }));
  }

  public getDailyTotalsRange(days: number): Array<{
    dateStr: string;
    totalDownBytes: number;
    totalUpBytes: number;
    avgDevices: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT
          date_str as dateStr,
          COALESCE(SUM(delta_down), 0) as totalDownBytes,
          COALESCE(SUM(delta_up), 0) as totalUpBytes,
          COALESCE(AVG(active_devices), 0) as avgDevices
        FROM wan_samples
        GROUP BY date_str
        ORDER BY date_str DESC
        LIMIT ?`,
      )
      .all(days) as Array<Record<string, unknown>>;

    return rows
      .map((r) => ({
        dateStr: String(r.dateStr),
        totalDownBytes: Number(r.totalDownBytes ?? 0),
        totalUpBytes: Number(r.totalUpBytes ?? 0),
        avgDevices: Number(r.avgDevices ?? 0),
      }))
      .reverse();
  }

  /**
   * Computes the historical calm threshold for active devices from the last 14 days
   * so the smart firmware updater knows what "fewest connected devices" means in this home.
   */
  public getHistoricalCalmProfile(): {
    p25Devices: number | null;
    minDevices: number | null;
    calmestHour: number | null;
    sampleCount: number;
  } {
    const sinceMs = Date.now() - 14 * 86400_000;
    const counts = this.db
      .prepare("SELECT active_devices FROM wan_samples WHERE ts >= ? ORDER BY active_devices ASC")
      .all(sinceMs) as Array<{ active_devices: number }>;

    if (counts.length < 20) {
      return { p25Devices: null, minDevices: null, calmestHour: null, sampleCount: counts.length };
    }

    const p25Index = Math.floor(counts.length * 0.25);
    const p25Devices = counts[p25Index]?.active_devices ?? counts[0].active_devices;
    const minDevices = counts[0].active_devices;

    const quietRow = this.db
      .prepare(
        `SELECT hour, AVG(active_devices) as avg_dev, AVG(rate_down + rate_up) as avg_rate
         FROM wan_samples
         WHERE ts >= ?
         GROUP BY hour
         ORDER BY avg_dev ASC, avg_rate ASC
         LIMIT 1`,
      )
      .get(sinceMs) as { hour: number } | undefined;

    return {
      p25Devices,
      minDevices,
      calmestHour: quietRow ? quietRow.hour : null,
      sampleCount: counts.length,
    };
  }

  // --- Per-Device Daily Traffic ---

  public upsertDeviceSample(params: {
    dateStr: string;
    mac: string;
    hostname: string;
    ip: string | null;
    vendor: string | null;
    hostType: string | null;
    connectivity: string | null;
    band: string | null;
    apType: string | null;
    rxCounter: number | null;
    txCounter: number | null;
    rxRate: number;
    txRate: number;
    isActive: boolean;
    nowMs: number;
  }): void {
    const mac = params.mac.toUpperCase();
    const existing = this.db
      .prepare("SELECT * FROM device_daily_traffic WHERE date_str = ? AND mac = ?")
      .get(params.dateStr, mac) as DeviceDailyRow | undefined;

    const rxCounter = params.rxCounter ?? 0;
    const txCounter = params.txCounter ?? 0;

    if (!existing) {
      // Check yesterday's counter to avoid losing continuity across midnight
      const prevRow = this.db
        .prepare(
          "SELECT last_rx_counter, last_tx_counter FROM device_daily_traffic WHERE mac = ? ORDER BY date_str DESC LIMIT 1",
        )
        .get(mac) as { last_rx_counter: number; last_tx_counter: number } | undefined;

      let initRx = 0;
      let initTx = 0;
      if (prevRow && params.rxCounter !== null && params.txCounter !== null) {
        initRx = rxCounter >= prevRow.last_rx_counter ? rxCounter - prevRow.last_rx_counter : 0;
        initTx = txCounter >= prevRow.last_tx_counter ? txCounter - prevRow.last_tx_counter : 0;
        // Guard against stale gap jumps (> 50 GB in 1 tick is counter anomaly)
        if (initRx > 50 * 1024 ** 3) initRx = 0;
        if (initTx > 50 * 1024 ** 3) initTx = 0;
      }

      this.db
        .prepare(
          `INSERT INTO device_daily_traffic (
            date_str, mac, hostname, ip, vendor, host_type, connectivity, band, ap_type,
            rx_bytes, tx_bytes, last_rx_counter, last_tx_counter,
            peak_rx_rate, peak_tx_rate, active_samples, last_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.dateStr,
          mac,
          params.hostname,
          params.ip,
          params.vendor,
          params.hostType,
          params.connectivity,
          params.band,
          params.apType,
          initRx,
          initTx,
          rxCounter,
          txCounter,
          params.rxRate,
          params.txRate,
          params.isActive ? 1 : 0,
          params.nowMs,
        );
      return;
    }

    let deltaRx = 0;
    let deltaTx = 0;
    if (params.rxCounter !== null && params.txCounter !== null) {
      deltaRx =
        rxCounter >= existing.last_rx_counter
          ? rxCounter - existing.last_rx_counter
          : rxCounter;
      deltaTx =
        txCounter >= existing.last_tx_counter
          ? txCounter - existing.last_tx_counter
          : txCounter;
      if (deltaRx > 50 * 1024 ** 3) deltaRx = 0;
      if (deltaTx > 50 * 1024 ** 3) deltaTx = 0;
    }

    this.db
      .prepare(
        `UPDATE device_daily_traffic SET
          hostname = ?,
          ip = COALESCE(?, ip),
          vendor = COALESCE(?, vendor),
          host_type = COALESCE(?, host_type),
          connectivity = COALESCE(?, connectivity),
          band = COALESCE(?, band),
          ap_type = COALESCE(?, ap_type),
          rx_bytes = rx_bytes + ?,
          tx_bytes = tx_bytes + ?,
          last_rx_counter = CASE WHEN ? > 0 THEN ? ELSE last_rx_counter END,
          last_tx_counter = CASE WHEN ? > 0 THEN ? ELSE last_tx_counter END,
          peak_rx_rate = MAX(peak_rx_rate, ?),
          peak_tx_rate = MAX(peak_tx_rate, ?),
          active_samples = active_samples + ?,
          last_seen = ?
        WHERE date_str = ? AND mac = ?`,
      )
      .run(
        params.hostname,
        params.ip,
        params.vendor,
        params.hostType,
        params.connectivity,
        params.band,
        params.apType,
        deltaRx,
        deltaTx,
        rxCounter,
        rxCounter,
        txCounter,
        txCounter,
        params.rxRate,
        params.txRate,
        params.isActive ? 1 : 0,
        params.nowMs,
        params.dateStr,
        mac,
      );
  }

  public getTopDevicesForDate(dateStr: string, limit = 12): DeviceDailyRow[] {
    return this.db
      .prepare(
        `SELECT * FROM device_daily_traffic
         WHERE date_str = ?
         ORDER BY (rx_bytes + tx_bytes) DESC, active_samples DESC
         LIMIT ?`,
      )
      .all(dateStr, limit) as unknown as DeviceDailyRow[];
  }

  public getTopDevicesForDays(days: number, limit = 12): Array<{
    mac: string;
    hostname: string;
    ip: string | null;
    host_type: string | null;
    connectivity: string | null;
    band: string | null;
    rx_bytes: number;
    tx_bytes: number;
    active_samples: number;
  }> {
    const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    return this.db
      .prepare(
        `SELECT
          mac,
          MAX(hostname) as hostname,
          MAX(ip) as ip,
          MAX(host_type) as host_type,
          MAX(connectivity) as connectivity,
          MAX(band) as band,
          SUM(rx_bytes) as rx_bytes,
          SUM(tx_bytes) as tx_bytes,
          SUM(active_samples) as active_samples
        FROM device_daily_traffic
        WHERE date_str >= ?
        GROUP BY mac
        ORDER BY (SUM(rx_bytes) + SUM(tx_bytes)) DESC, SUM(active_samples) DESC
        LIMIT ?`,
      )
      .all(cutoff, limit) as Array<{
      mac: string;
      hostname: string;
      ip: string | null;
      host_type: string | null;
      connectivity: string | null;
      band: string | null;
      rx_bytes: number;
      tx_bytes: number;
      active_samples: number;
    }>;
  }

  // --- Per-Switch-Port Daily Traffic ---

  public upsertSwitchPortSample(params: {
    dateStr: string;
    portId: number;
    portName: string;
    rxCounter: number;
    txCounter: number;
    rxRate: number;
    txRate: number;
    hostsSummary: string;
  }): void {
    const existing = this.db
      .prepare("SELECT * FROM switch_daily_traffic WHERE date_str = ? AND port_id = ?")
      .get(params.dateStr, params.portId) as SwitchDailyRow | undefined;

    if (!existing) {
      const prevRow = this.db
        .prepare(
          "SELECT last_rx_counter, last_tx_counter FROM switch_daily_traffic WHERE port_id = ? ORDER BY date_str DESC LIMIT 1",
        )
        .get(params.portId) as { last_rx_counter: number; last_tx_counter: number } | undefined;

      let initRx = 0;
      let initTx = 0;
      if (prevRow) {
        initRx = params.rxCounter >= prevRow.last_rx_counter ? params.rxCounter - prevRow.last_rx_counter : 0;
        initTx = params.txCounter >= prevRow.last_tx_counter ? params.txCounter - prevRow.last_tx_counter : 0;
        if (initRx > 100 * 1024 ** 3) initRx = 0;
        if (initTx > 100 * 1024 ** 3) initTx = 0;
      }

      this.db
        .prepare(
          `INSERT INTO switch_daily_traffic (
            date_str, port_id, port_name, rx_bytes, tx_bytes,
            last_rx_counter, last_tx_counter, peak_rx_rate, peak_tx_rate, hosts_summary
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.dateStr,
          params.portId,
          params.portName,
          initRx,
          initTx,
          params.rxCounter,
          params.txCounter,
          params.rxRate,
          params.txRate,
          params.hostsSummary,
        );
      return;
    }

    let deltaRx =
      params.rxCounter >= existing.last_rx_counter
        ? params.rxCounter - existing.last_rx_counter
        : params.rxCounter;
    let deltaTx =
      params.txCounter >= existing.last_tx_counter
        ? params.txCounter - existing.last_tx_counter
        : params.txCounter;
    if (deltaRx > 100 * 1024 ** 3) deltaRx = 0;
    if (deltaTx > 100 * 1024 ** 3) deltaTx = 0;

    this.db
      .prepare(
        `UPDATE switch_daily_traffic SET
          port_name = ?,
          rx_bytes = rx_bytes + ?,
          tx_bytes = tx_bytes + ?,
          last_rx_counter = ?,
          last_tx_counter = ?,
          peak_rx_rate = MAX(peak_rx_rate, ?),
          peak_tx_rate = MAX(peak_tx_rate, ?),
          hosts_summary = ?
        WHERE date_str = ? AND port_id = ?`,
      )
      .run(
        params.portName,
        deltaRx,
        deltaTx,
        params.rxCounter,
        params.txCounter,
        params.rxRate,
        params.txRate,
        params.hostsSummary,
        params.dateStr,
        params.portId,
      );
  }

  public getSwitchTrafficForDate(dateStr: string): SwitchDailyRow[] {
    return this.db
      .prepare("SELECT * FROM switch_daily_traffic WHERE date_str = ? ORDER BY (rx_bytes + tx_bytes) DESC")
      .all(dateStr) as unknown as SwitchDailyRow[];
  }

  // --- Firmware Check History ---

  public logFirmwareCheck(row: Omit<FirmwareCheckRow, "id">): void {
    this.db
      .prepare(
        `INSERT INTO firmware_checks (
          checked_at, current_version, latest_version, update_available,
          source, release_title, release_url, release_date, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.checked_at,
        row.current_version,
        row.latest_version,
        row.update_available,
        row.source,
        row.release_title,
        row.release_url,
        row.release_date,
        row.notes,
      );
  }

  public getRecentFirmwareChecks(limit = 10): FirmwareCheckRow[] {
    return this.db
      .prepare("SELECT * FROM firmware_checks ORDER BY checked_at DESC LIMIT ?")
      .all(limit) as unknown as FirmwareCheckRow[];
  }

  // --- Minecraft Port Events, Extra Ports & Locks ---

  public logPortEvent(event: Omit<PortEventRow, "id">): void {
    this.db
      .prepare(
        `INSERT INTO port_events (ts, server_id, server_name, port, proto, action, details)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.ts,
        event.server_id,
        event.server_name,
        event.port,
        event.proto,
        event.action,
        event.details,
      );
  }

  public getRecentPortEvents(limit = 30): PortEventRow[] {
    return this.db
      .prepare("SELECT * FROM port_events ORDER BY ts DESC LIMIT ?")
      .all(limit) as unknown as PortEventRow[];
  }

  public addExtraMcPort(serverId: string, port: number, proto: "tcp" | "udp", label: string): void {
    this.db
      .prepare(
        `INSERT INTO extra_mc_ports (server_id, port, proto, label, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(server_id, port, proto) DO UPDATE SET label = excluded.label`,
      )
      .run(serverId, port, proto, label, Date.now());
  }

  public removeExtraMcPort(serverId: string, port: number, proto: "tcp" | "udp"): boolean {
    const res = this.db
      .prepare("DELETE FROM extra_mc_ports WHERE server_id = ? AND port = ? AND proto = ?")
      .run(serverId, port, proto);
    return Number(res.changes ?? 0) > 0;
  }

  public getExtraMcPorts(serverId?: string): ExtraMcPortRow[] {
    if (serverId) {
      return this.db
        .prepare("SELECT * FROM extra_mc_ports WHERE server_id = ? ORDER BY port ASC")
        .all(serverId) as unknown as ExtraMcPortRow[];
    }
    return this.db
      .prepare("SELECT * FROM extra_mc_ports ORDER BY server_id ASC, port ASC")
      .all() as unknown as ExtraMcPortRow[];
  }

  public setMcServerLock(params: {
    serverId: string;
    lockAutoStop?: boolean;
    forcePortState?: "open" | "closed" | null;
    expiresAt?: number | null;
  }): void {
    const existing = this.getMcServerLock(params.serverId);
    const lockAutoStop =
      params.lockAutoStop !== undefined ? (params.lockAutoStop ? 1 : 0) : existing?.lockAutoStop ? 1 : 0;
    const forcePortState =
      params.forcePortState !== undefined ? params.forcePortState : existing?.forcePortState ?? null;
    const expiresAt = params.expiresAt !== undefined ? params.expiresAt : existing?.expiresAt ?? null;

    if (!lockAutoStop && !forcePortState) {
      this.db.prepare("DELETE FROM mc_server_locks WHERE server_id = ?").run(params.serverId);
      return;
    }

    this.db
      .prepare(
        `INSERT INTO mc_server_locks (server_id, lock_auto_stop, force_port_state, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(server_id) DO UPDATE SET
           lock_auto_stop = excluded.lock_auto_stop,
           force_port_state = excluded.force_port_state,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      )
      .run(params.serverId, lockAutoStop, forcePortState, expiresAt, Date.now());
  }

  public getMcServerLock(serverId: string): {
    serverId: string;
    lockAutoStop: boolean;
    forcePortState: "open" | "closed" | null;
    expiresAt: number | null;
  } | null {
    const row = this.db
      .prepare("SELECT * FROM mc_server_locks WHERE server_id = ?")
      .get(serverId) as
      | {
          server_id: string;
          lock_auto_stop: number;
          force_port_state: "open" | "closed" | null;
          expires_at: number | null;
        }
      | undefined;

    if (!row) return null;
    if (row.expires_at && row.expires_at < Date.now()) {
      this.db.prepare("DELETE FROM mc_server_locks WHERE server_id = ?").run(serverId);
      return null;
    }
    return {
      serverId: row.server_id,
      lockAutoStop: Boolean(row.lock_auto_stop),
      forcePortState: row.force_port_state,
      expiresAt: row.expires_at,
    };
  }

  // --- Live Persistent Panels ---

  public saveLivePanel(panel: LivePanelRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO live_panels (message_id, channel_id, guild_id, panel_type, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(panel.message_id, panel.channel_id, panel.guild_id, panel.panel_type, panel.created_at);
  }

  public removeLivePanel(messageId: string): boolean {
    const res = this.db.prepare("DELETE FROM live_panels WHERE message_id = ?").run(messageId);
    return Number(res.changes ?? 0) > 0;
  }

  public getLivePanels(): LivePanelRow[] {
    return this.db
      .prepare("SELECT * FROM live_panels ORDER BY created_at DESC")
      .all() as unknown as LivePanelRow[];
  }

  // --- Retention Pruning ---

  public pruneOldData(retentionDays = config.storage.retentionDays): void {
    const cutoffMs = Date.now() - retentionDays * 86400_000;
    const cutoffDate = new Date(cutoffMs).toISOString().slice(0, 10);
    this.db.prepare("DELETE FROM wan_samples WHERE ts < ?").run(cutoffMs);
    this.db.prepare("DELETE FROM device_daily_traffic WHERE date_str < ?").run(cutoffDate);
    this.db.prepare("DELETE FROM switch_daily_traffic WHERE date_str < ?").run(cutoffDate);
    this.db.prepare("DELETE FROM port_events WHERE ts < ?").run(cutoffMs);
    this.db.prepare("DELETE FROM firmware_checks WHERE checked_at < ?").run(cutoffMs);
  }

  public close(): void {
    this.db.close();
  }
}

export const db = new FreebotDatabase();
