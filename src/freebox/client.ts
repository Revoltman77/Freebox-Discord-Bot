import crypto from "node:crypto";
import { config } from "../config.js";
import type {
  FreeboxApiVersion,
  FreeboxConnectionConfig,
  FreeboxConnectionStatus,
  FreeboxDhcpConfig,
  FreeboxDhcpStaticLease,
  FreeboxDmzConfig,
  FreeboxDownloadStats,
  FreeboxFtthStatus,
  FreeboxFullSnapshot,
  FreeboxIpv6Config,
  FreeboxLanHost,
  FreeboxPortRedir,
  FreeboxRrdResult,
  FreeboxStorageDisk,
  FreeboxSwitchPort,
  FreeboxSwitchPortStats,
  FreeboxSystemConfig,
  FreeboxUpdateStatus,
  FreeboxVm,
  FreeboxVpnClientStatus,
  FreeboxVpnServer,
  FreeboxWifiAp,
  FreeboxWifiBss,
  FreeboxWifiConfig,
  FreeboxWifiStation,
} from "./types.js";

interface FreeboxEnvelope<T> {
  success: boolean;
  result?: T;
  msg?: string;
  error_code?: string;
  challenge?: string;
}

export class FreeboxClient {
  private readonly baseUrl: string;
  private readonly appId: string;
  private readonly appToken: string;
  private sessionToken: string | null = null;
  private apiVersionTag: string | null = config.freebox.apiVersionOverride;
  private cachedApiInfo: FreeboxApiVersion | null = null;
  private loginPromise: Promise<boolean> | null = null;
  private permissions: Record<string, boolean> = {};

  constructor(opts?: { url?: string; appId?: string; appToken?: string }) {
    this.baseUrl = (opts?.url ?? config.freebox.url).replace(/\/+$/, "");
    this.appId = opts?.appId ?? config.freebox.appId;
    this.appToken = opts?.appToken ?? config.freebox.appToken;
  }

  public getPermissions(): Record<string, boolean> {
    return { ...this.permissions };
  }

  public getCachedApiInfo(): FreeboxApiVersion | null {
    return this.cachedApiInfo;
  }

  public async detectApiVersion(force = false): Promise<FreeboxApiVersion | null> {
    if (this.cachedApiInfo && !force) return this.cachedApiInfo;
    try {
      const res = await fetch(`${this.baseUrl}/api_version`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as FreeboxApiVersion;
      this.cachedApiInfo = data;
      if (!this.apiVersionTag && data.api_version) {
        const major = data.api_version.split(".")[0];
        if (major && /^\d+$/.test(major)) {
          this.apiVersionTag = `v${major}`;
        }
      }
      return data;
    } catch {
      return null;
    }
  }

  private async getApiPrefix(): Promise<string> {
    if (!this.apiVersionTag) {
      await this.detectApiVersion();
    }
    const ver = this.apiVersionTag || "v8";
    return `${this.baseUrl}/api/${ver}`;
  }

  public async login(): Promise<boolean> {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = this._doLogin().finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  private async _doLogin(): Promise<boolean> {
    const prefix = await this.getApiPrefix();
    const challengeRes = await fetch(`${prefix}/login/`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!challengeRes.ok) {
      throw new Error(`Freebox login challenge HTTP ${challengeRes.status}`);
    }
    const challengeJson = (await challengeRes.json()) as FreeboxEnvelope<{ challenge: string }>;
    const challenge = challengeJson.result?.challenge;
    if (!challengeJson.success || !challenge) {
      throw new Error(`Freebox login challenge failed: ${challengeJson.msg ?? "unknown"}`);
    }

    const password = crypto
      .createHmac("sha1", this.appToken)
      .update(challenge)
      .digest("hex");

    const sessionRes = await fetch(`${prefix}/login/session/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: this.appId, password }),
      signal: AbortSignal.timeout(6000),
    });

    const sessionJson = (await sessionRes.json()) as FreeboxEnvelope<{
      session_token: string;
      permissions?: Record<string, boolean>;
    }>;

    if (!sessionJson.success || !sessionJson.result?.session_token) {
      throw new Error(
        `Freebox session auth failed (${sessionJson.error_code ?? sessionRes.status}): ${sessionJson.msg ?? "invalid token"}`,
      );
    }

    this.sessionToken = sessionJson.result.session_token;
    this.permissions = sessionJson.result.permissions ?? {};
    return true;
  }

  public async request<T>(
    endpoint: string,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: unknown,
    timeoutMs = 8000,
    retryAuth = true,
  ): Promise<T> {
    if (!this.sessionToken) {
      await this.login();
    }
    const prefix = await this.getApiPrefix();
    const url = `${prefix}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;

    const res = await fetch(url, {
      method,
      headers: {
        "X-Fbx-App-Auth": this.sessionToken ?? "",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });

    let json: FreeboxEnvelope<T> | null = null;
    const raw = await res.text();
    try {
      json = raw ? (JSON.parse(raw) as FreeboxEnvelope<T>) : null;
    } catch {
      json = null;
    }

    const needsReauth =
      res.status === 403 ||
      json?.error_code === "auth_required" ||
      json?.error_code === "invalid_session";

    if (needsReauth && retryAuth) {
      this.sessionToken = null;
      await this.login();
      return this.request<T>(endpoint, method, body, timeoutMs, false);
    }

    if (!res.ok || !json?.success) {
      const code = json?.error_code ?? String(res.status);
      const msg = json?.msg ?? res.statusText ?? "Request failed";
      throw new Error(`Freebox API ${method} ${endpoint} failed [${code}]: ${msg}`);
    }

    return json.result as T;
  }

  public async safeRequest<T>(
    endpoint: string,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: unknown,
  ): Promise<T | null> {
    try {
      return await this.request<T>(endpoint, method, body);
    } catch {
      return null;
    }
  }

  // --- System & Firmware ---

  public async getSystem(): Promise<FreeboxSystemConfig> {
    return this.request<FreeboxSystemConfig>("/system/");
  }

  public async getUpdateStatus(): Promise<FreeboxUpdateStatus | null> {
    return this.safeRequest<FreeboxUpdateStatus>("/update/");
  }

  public async reboot(): Promise<void> {
    await this.request<unknown>("/system/reboot/", "POST", {});
  }

  // --- Connection / FTTH / IPv6 ---

  public async getConnection(): Promise<FreeboxConnectionStatus> {
    return this.request<FreeboxConnectionStatus>("/connection/");
  }

  public async getConnectionConfig(): Promise<FreeboxConnectionConfig | null> {
    return this.safeRequest<FreeboxConnectionConfig>("/connection/config/");
  }

  public async getFtth(): Promise<FreeboxFtthStatus | null> {
    return this.safeRequest<FreeboxFtthStatus>("/connection/ftth/");
  }

  public async getIpv6Config(): Promise<FreeboxIpv6Config | null> {
    return this.safeRequest<FreeboxIpv6Config>("/connection/ipv6/config/");
  }

  // --- LAN & Switch ---

  public async getLanHosts(iface = "pub"): Promise<FreeboxLanHost[]> {
    return (await this.safeRequest<FreeboxLanHost[]>(`/lan/browser/${iface}/`)) ?? [];
  }

  public async wakeOnLan(mac: string, password = "", iface = "pub"): Promise<void> {
    await this.request<unknown>(`/lan/wol/${iface}/`, "POST", {
      mac,
      password,
    });
  }

  public async getSwitchStatus(): Promise<FreeboxSwitchPort[]> {
    return (await this.safeRequest<FreeboxSwitchPort[]>("/switch/status/")) ?? [];
  }

  public async getSwitchPortStats(portId: number): Promise<FreeboxSwitchPortStats | null> {
    return this.safeRequest<FreeboxSwitchPortStats>(`/switch/port/${portId}/stats`);
  }

  public async getSwitchPortsWithStats(): Promise<
    Array<FreeboxSwitchPort & { stats?: FreeboxSwitchPortStats | null }>
  > {
    const ports = await this.getSwitchStatus();
    const sorted = [...ports].sort((a, b) => a.id - b.id);
    return Promise.all(
      sorted.map(async (p) => ({
        ...p,
        stats: await this.getSwitchPortStats(p.id),
      })),
    );
  }

  // --- Wi-Fi ---

  public async getWifiConfig(): Promise<FreeboxWifiConfig | null> {
    return this.safeRequest<FreeboxWifiConfig>("/wifi/config/");
  }

  public async setWifiEnabled(enabled: boolean): Promise<FreeboxWifiConfig> {
    return this.request<FreeboxWifiConfig>("/wifi/config/", "PUT", { enabled });
  }

  public async getWifiAps(): Promise<FreeboxWifiAp[]> {
    return (await this.safeRequest<FreeboxWifiAp[]>("/wifi/ap/")) ?? [];
  }

  public async getWifiBss(): Promise<FreeboxWifiBss[]> {
    return (await this.safeRequest<FreeboxWifiBss[]>("/wifi/bss/")) ?? [];
  }

  public async getWifiStations(apId: number): Promise<FreeboxWifiStation[]> {
    return (await this.safeRequest<FreeboxWifiStation[]>(`/wifi/ap/${apId}/stations/`)) ?? [];
  }

  // --- DHCP ---

  public async getDhcpConfig(): Promise<FreeboxDhcpConfig | null> {
    return this.safeRequest<FreeboxDhcpConfig>("/dhcp/config/");
  }

  public async getDhcpStaticLeases(): Promise<FreeboxDhcpStaticLease[]> {
    return (await this.safeRequest<FreeboxDhcpStaticLease[]>("/dhcp/static_lease/")) ?? [];
  }

  // --- Firewall / Port Forwarding ---

  public async getPortRedirs(): Promise<FreeboxPortRedir[]> {
    return (await this.safeRequest<FreeboxPortRedir[]>("/fw/redir/")) ?? [];
  }

  public async setPortRedirEnabled(id: number, enabled: boolean): Promise<FreeboxPortRedir> {
    return this.request<FreeboxPortRedir>(`/fw/redir/${id}`, "PUT", { enabled });
  }

  public async createPortRedir(params: {
    enabled?: boolean;
    ip_proto: "tcp" | "udp";
    wan_port_start: number;
    wan_port_end?: number;
    lan_ip: string;
    lan_port?: number;
    src_ip?: string;
    comment?: string;
  }): Promise<FreeboxPortRedir> {
    return this.request<FreeboxPortRedir>("/fw/redir/", "POST", {
      enabled: params.enabled ?? true,
      ip_proto: params.ip_proto,
      wan_port_start: params.wan_port_start,
      wan_port_end: params.wan_port_end ?? params.wan_port_start,
      lan_ip: params.lan_ip,
      lan_port: params.lan_port ?? params.wan_port_start,
      src_ip: params.src_ip ?? "0.0.0.0",
      comment: params.comment ?? "",
    });
  }

  public async deletePortRedir(id: number): Promise<void> {
    await this.request<unknown>(`/fw/redir/${id}`, "DELETE");
  }

  public async getDmzConfig(): Promise<FreeboxDmzConfig | null> {
    return this.safeRequest<FreeboxDmzConfig>("/fw/dmz/");
  }

  // --- Storage / VMs / VPN / Downloads ---

  public async getStorageDisks(): Promise<FreeboxStorageDisk[]> {
    return (await this.safeRequest<FreeboxStorageDisk[]>("/storage/disk/")) ?? [];
  }

  public async getVms(): Promise<FreeboxVm[]> {
    return (await this.safeRequest<FreeboxVm[]>("/vm/")) ?? [];
  }

  public async startVm(vmId: number): Promise<void> {
    await this.request<unknown>(`/vm/${vmId}/start`, "POST", {});
  }

  public async stopVm(vmId: number): Promise<void> {
    await this.request<unknown>(`/vm/${vmId}/stop`, "POST", {});
  }

  public async getVpnServers(): Promise<FreeboxVpnServer[]> {
    return (await this.safeRequest<FreeboxVpnServer[]>("/vpn/")) ?? [];
  }

  public async getVpnClientStatus(): Promise<FreeboxVpnClientStatus | null> {
    return this.safeRequest<FreeboxVpnClientStatus>("/vpn_client/status/");
  }

  public async getDownloadStats(): Promise<FreeboxDownloadStats | null> {
    return this.safeRequest<FreeboxDownloadStats>("/downloads/stats/");
  }

  // --- RRD Historical Telemetry ---

  public async fetchRrd(
    db: "net" | "temp" | "dsl" | "switch",
    dateStartSec: number,
    dateEndSec: number,
    fields?: string[],
  ): Promise<FreeboxRrdResult | null> {
    const payload: Record<string, unknown> = {
      db,
      date_start: Math.floor(dateStartSec),
      date_end: Math.floor(dateEndSec),
    };
    if (fields && fields.length > 0) {
      payload.fields = fields;
    }
    const res = await this.safeRequest<FreeboxRrdResult>("/rrd/", "POST", payload);
    if (!res || !Array.isArray(res.data)) return null;
    return res;
  }

  // --- Complete Config Snapshot ---

  public async getFullSnapshot(): Promise<FreeboxFullSnapshot> {
    const [
      apiVersion,
      system,
      connection,
      connectionConfig,
      ftth,
      ipv6,
      lanHosts,
      switchPorts,
      wifiConfig,
      wifiAps,
      wifiBss,
      dhcpConfig,
      staticLeases,
      portRedirs,
      dmz,
      disks,
      vms,
      vpnServers,
      vpnClient,
      downloadStats,
      updateStatus,
    ] = await Promise.all([
      this.detectApiVersion(),
      this.getSystem(),
      this.getConnection(),
      this.getConnectionConfig(),
      this.getFtth(),
      this.getIpv6Config(),
      this.getLanHosts("pub"),
      this.getSwitchPortsWithStats(),
      this.getWifiConfig(),
      this.getWifiAps(),
      this.getWifiBss(),
      this.getDhcpConfig(),
      this.getDhcpStaticLeases(),
      this.getPortRedirs(),
      this.getDmzConfig(),
      this.getStorageDisks(),
      this.getVms(),
      this.getVpnServers(),
      this.getVpnClientStatus(),
      this.getDownloadStats(),
      this.getUpdateStatus(),
    ]);

    return {
      fetchedAt: Date.now(),
      apiVersion,
      system,
      connection,
      connectionConfig,
      ftth,
      ipv6,
      lanHosts,
      switchPorts,
      wifiConfig,
      wifiAps,
      wifiBss,
      dhcpConfig,
      staticLeases,
      portRedirs,
      dmz,
      disks,
      vms,
      vpnServers,
      vpnClient,
      downloadStats,
      updateStatus,
    };
  }
}

export function extractSystemTemps(system: FreeboxSystemConfig): {
  cpuTemps: Array<{ name: string; value: number }>;
  maxCpu: number | null;
  hddTemp: number | null;
  boardTemp: number | null;
  fanRpm: number | null;
} {
  const cpuTemps: Array<{ name: string; value: number }> = [];
  let hddTemp: number | null = null;
  let boardTemp: number | null = null;
  let fanRpm: number | null = null;

  if (Array.isArray(system.sensors) && system.sensors.length > 0) {
    for (const s of system.sensors) {
      const id = (s.id ?? "").toLowerCase();
      if (id.includes("cpu")) {
        cpuTemps.push({ name: s.name || s.id, value: s.value });
      } else if (id.includes("hdd") || id.includes("disk") || id.includes("nvme")) {
        hddTemp = s.value;
      } else {
        boardTemp = boardTemp === null ? s.value : Math.max(boardTemp, s.value);
      }
    }
  } else {
    if (typeof system.temp_cpum === "number") cpuTemps.push({ name: "CPU Main", value: system.temp_cpum });
    if (typeof system.temp_cpub === "number") cpuTemps.push({ name: "CPU Box", value: system.temp_cpub });
    if (typeof system.temp_sw === "number") boardTemp = system.temp_sw;
  }

  if (Array.isArray(system.fans) && system.fans.length > 0) {
    fanRpm = system.fans[0].value ?? null;
  } else if (typeof system.fan_rpm === "number") {
    fanRpm = system.fan_rpm;
  }

  const maxCpu = cpuTemps.length > 0 ? Math.max(...cpuTemps.map((t) => t.value)) : null;
  return { cpuTemps, maxCpu, hddTemp, boardTemp, fanRpm };
}

export function getHostPrimaryIpv4(host: FreeboxLanHost): string | null {
  const list = host.l3connectivities ?? [];
  const activeV4 = list.find((c) => c.af === "ipv4" && c.active);
  if (activeV4) return activeV4.addr;
  const anyV4 = list.find((c) => c.af === "ipv4");
  return anyV4?.addr ?? null;
}

export function getHostMac(host: FreeboxLanHost): string {
  return (host.l2ident?.id ?? host.id ?? "unknown").toUpperCase();
}
