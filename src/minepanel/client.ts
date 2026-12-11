import { config } from "../config.js";

export interface MinePanelServer {
  id: string;
  serverName?: string;
  port?: number | string;
  type?: string;
  version?: string;
  maxPlayers?: number;
}

export interface MinePanelRuntimeStat {
  status?: string; // running | starting | stopping | stopped
  playersOnline?: number | null;
  maxPlayers?: number | null;
  cpu?: number | null;
  memory?: string | number | null;
  tps?: number | null;
}

export class MinePanelClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(opts?: { url?: string; token?: string }) {
    this.baseUrl = (opts?.url ?? config.minepanel.url).replace(/\/+$/, "");
    this.token = opts?.token ?? config.minepanel.apiToken;
  }

  public isEnabled(): boolean {
    return Boolean(this.baseUrl && this.token);
  }

  private async request<T>(
    endpoint: string,
    method: "GET" | "POST" = "GET",
    body?: unknown,
  ): Promise<T> {
    if (!this.isEnabled()) {
      throw new Error("MinePanel is not configured");
    }
    const url = `${this.baseUrl}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`MinePanel ${method} ${endpoint} failed (HTTP ${res.status})`);
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  public async getServers(): Promise<MinePanelServer[]> {
    const res = await this.request<MinePanelServer[] | { servers?: MinePanelServer[] }>("/servers");
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.servers)) return res.servers;
    return [];
  }

  public async getAllRuntimeStats(): Promise<Record<string, MinePanelRuntimeStat>> {
    return (await this.request<Record<string, MinePanelRuntimeStat>>("/servers/all-runtime-stats")) ?? {};
  }

  public async stopServer(serverId: string): Promise<void> {
    await this.request(`/servers/${encodeURIComponent(serverId)}/stop`, "POST", {});
  }

  public async startServer(serverId: string): Promise<void> {
    await this.request(`/servers/${encodeURIComponent(serverId)}/start`, "POST", {});
  }
}
