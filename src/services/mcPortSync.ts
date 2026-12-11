import { config } from "../config.js";
import type { FreeboxClient } from "../freebox/client.js";
import type { FreeboxPortRedir } from "../freebox/types.js";
import type { MinePanelClient } from "../minepanel/client.js";
import { db, type ExtraMcPortRow } from "../storage/db.js";
import { runtimeSettings } from "../storage/runtimeSettings.js";

export interface McServerPortState {
  id: string;
  name: string;
  port: number;
  status: string;
  online: number | null;
  ruleExists: boolean;
  ruleEnabled: boolean;
  ruleId: number | null;
  idleRemainingSec: number | null;
  lockAutoStop: boolean;
  forcePortState: "open" | "closed" | null;
  lockExpiresAt: number | null;
  extraPorts: Array<{
    port: number;
    proto: "tcp" | "udp";
    label: string;
    ruleExists: boolean;
    ruleEnabled: boolean;
  }>;
}

export interface McPortsSnapshot {
  enabled: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  targetLanIp: string;
  publicDomain: string;
  idleTimeoutMinutes: number;
  servers: McServerPortState[];
  mcRouter: {
    port: number;
    ruleExists: boolean;
    ruleEnabled: boolean;
    ruleId: number | null;
  };
  totalOnlinePlayers: number;
  activeServerCount: number;
  logs: string[];
}

export type McPortAlertCallback = (event: {
  action: string;
  serverName: string;
  port: number | null;
  proto: string;
  details: string;
}) => void | Promise<void>;

function parsePort(val: unknown): number {
  const n = Number.parseInt(String(val ?? ""), 10);
  return Number.isFinite(n) && n > 0 && n <= 65535 ? n : 0;
}

export class McPortSyncService {
  private readonly fbx: FreeboxClient;
  private readonly mp: MinePanelClient;
  private readonly idleTracker = new Map<string, number>(); // serverId -> ms since 0 players
  private readonly logsBuffer: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;
  private lastSyncAt: number | null = null;
  private lastError: string | null = null;
  private cachedSnapshot: McPortsSnapshot | null = null;
  private alertCallback: McPortAlertCallback | null = null;

  constructor(fbx: FreeboxClient, mp: MinePanelClient) {
    this.fbx = fbx;
    this.mp = mp;
  }

  public onAlert(cb: McPortAlertCallback): void {
    this.alertCallback = cb;
  }

  public isEnabled(): boolean {
    return config.minepanel.enabled && this.mp.isEnabled();
  }

  private pushLog(
    msg: string,
    dbEvent?: {
      serverId?: string | null;
      serverName?: string | null;
      port?: number | null;
      proto?: string;
      action: string;
      notify?: boolean;
    },
  ): void {
    const ts = new Date().toLocaleString("sv-SE", { timeZone: config.timezone }).replace("T", " ");
    const entry = `[${ts}] ${msg}`;
    console.log(`[MCPorts] ${entry}`);
    this.logsBuffer.push(entry);
    if (this.logsBuffer.length > 150) {
      this.logsBuffer.shift();
    }
    if (dbEvent) {
      db.logPortEvent({
        ts: Date.now(),
        server_id: dbEvent.serverId ?? null,
        server_name: dbEvent.serverName ?? null,
        port: dbEvent.port ?? null,
        proto: dbEvent.proto ?? "tcp",
        action: dbEvent.action,
        details: msg,
      });
      if (dbEvent.notify && this.alertCallback && runtimeSettings.get().mcNotifyEvents) {
        Promise.resolve(
          this.alertCallback({
            action: dbEvent.action,
            serverName: dbEvent.serverName ?? "mc-router",
            port: dbEvent.port ?? null,
            proto: dbEvent.proto ?? "tcp",
            details: msg,
          }),
        ).catch(() => {});
      }
    }
  }

  public start(): void {
    if (!this.isEnabled()) {
      console.log("[MCPorts] MinePanel integration disabled (MINEPANEL_URL / token / MC_TARGET_LAN_IP not set).");
      return;
    }
    if (this.timer) return;
    this.pushLog(
      `Démarrage surveillance MinePanel ↔ Freebox (intervalle: ${Math.round(config.minepanel.syncIntervalMs / 1000)}s, auto-stop: ${runtimeSettings.get().mcIdleTimeoutMinutes} min)`,
    );
    void this.syncNow();
    this.timer = setInterval(() => {
      void this.syncNow();
    }, config.minepanel.syncIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public getTotalOnlinePlayers(): number {
    return this.cachedSnapshot?.totalOnlinePlayers ?? 0;
  }

  public getCachedSnapshot(): McPortsSnapshot {
    if (this.cachedSnapshot) {
      return { ...this.cachedSnapshot, logs: [...this.logsBuffer] };
    }
    return {
      enabled: this.isEnabled(),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      targetLanIp: config.minepanel.targetLanIp,
      publicDomain: config.minepanel.publicDomain,
      idleTimeoutMinutes: runtimeSettings.get().mcIdleTimeoutMinutes,
      servers: [],
      mcRouter: {
        port: config.minepanel.routerPort,
        ruleExists: false,
        ruleEnabled: false,
        ruleId: null,
      },
      totalOnlinePlayers: 0,
      activeServerCount: 0,
      logs: [...this.logsBuffer],
    };
  }

  private findRule(redirs: FreeboxPortRedir[], port: number, proto: "tcp" | "udp" = "tcp"): FreeboxPortRedir | undefined {
    return redirs.find(
      (r) => r.wan_port_start === port && r.wan_port_end === port && r.ip_proto === proto,
    );
  }

  private async ensurePortState(params: {
    redirs: FreeboxPortRedir[];
    port: number;
    proto: "tcp" | "udp";
    shouldBeOpen: boolean;
    comment: string;
    serverId: string | null;
    serverName: string;
    reason: string;
  }): Promise<FreeboxPortRedir | undefined> {
    const existing = this.findRule(params.redirs, params.port, params.proto);
    if (params.shouldBeOpen) {
      if (existing) {
        if (!existing.enabled) {
          await this.fbx.setPortRedirEnabled(existing.id, true);
          existing.enabled = true;
          this.pushLog(
            `[OUVERTURE] Port ${params.port}/${params.proto.toUpperCase()} activé pour '${params.serverName}' (${params.reason})`,
            {
              serverId: params.serverId,
              serverName: params.serverName,
              port: params.port,
              proto: params.proto,
              action: "open",
              notify: true,
            },
          );
        }
        return existing;
      } else {
        const created = await this.fbx.createPortRedir({
          enabled: true,
          ip_proto: params.proto,
          wan_port_start: params.port,
          wan_port_end: params.port,
          lan_ip: config.minepanel.targetLanIp,
          lan_port: params.port,
          src_ip: "0.0.0.0",
          comment: params.comment,
        });
        params.redirs.push(created);
        this.pushLog(
          `[CRÉATION + OUVERTURE] Port ${params.port}/${params.proto.toUpperCase()} créé et ouvert pour '${params.serverName}'`,
          {
            serverId: params.serverId,
            serverName: params.serverName,
            port: params.port,
            proto: params.proto,
            action: "create",
            notify: true,
          },
        );
        return created;
      }
    } else if (existing && existing.enabled) {
      await this.fbx.setPortRedirEnabled(existing.id, false);
      existing.enabled = false;
      this.pushLog(
        `[FERMETURE] Port ${params.port}/${params.proto.toUpperCase()} désactivé pour '${params.serverName}' (${params.reason})`,
        {
          serverId: params.serverId,
          serverName: params.serverName,
          port: params.port,
          proto: params.proto,
          action: "close",
          notify: true,
        },
      );
      return existing;
    }
    return existing;
  }

  public async syncNow(): Promise<McPortsSnapshot> {
    if (!this.isEnabled()) {
      return this.getCachedSnapshot();
    }
    if (this.syncing) {
      return this.getCachedSnapshot();
    }
    this.syncing = true;
    try {
      const [redirs, servers, statsMap] = await Promise.all([
        this.fbx.getPortRedirs(),
        this.mp.getServers(),
        this.mp.getAllRuntimeStats(),
      ]);

      const settings = runtimeSettings.get();
      const idleTimeoutMs = settings.mcIdleTimeoutMinutes * 60_000;
      const allExtraPorts = db.getExtraMcPorts();
      const extraByServer = new Map<string, ExtraMcPortRow[]>();
      for (const ep of allExtraPorts) {
        const arr = extraByServer.get(ep.server_id) ?? [];
        arr.push(ep);
        extraByServer.set(ep.server_id, arr);
      }

      const now = Date.now();
      let anyServerActive = false;
      let totalOnlinePlayers = 0;
      let activeServerCount = 0;
      const serverStates: McServerPortState[] = [];

      for (const s of servers) {
        const sid = s.id;
        const sName = s.serverName || sid;
        const sPort = parsePort(s.port);
        if (!sid || !sPort) continue;

        const st = statsMap[sid] ?? {};
        const status = st.status || "stopped";
        const isActive = status === "running" || status === "starting";
        const isRunning = status === "running";
        const onlinePlayers =
          typeof st.playersOnline === "number" ? st.playersOnline : null;
        const lock = db.getMcServerLock(sid);

        if (isActive) {
          anyServerActive = true;
          activeServerCount++;
          if (onlinePlayers && onlinePlayers > 0) {
            totalOnlinePlayers += onlinePlayers;
          }
        }

        // Idle auto-stop logic
        let idleRemainingSec: number | null = null;
        if (isRunning && onlinePlayers !== null && idleTimeoutMs > 0 && !lock?.lockAutoStop) {
          if (onlinePlayers > 0) {
            if (this.idleTracker.has(sid)) {
              this.pushLog(
                `[JOUEURS] ${onlinePlayers} joueur(s) sur '${sName}'. Minuteur d'inactivité réinitialisé.`,
              );
              this.idleTracker.delete(sid);
            }
          } else {
            const startedIdleAt = this.idleTracker.get(sid);
            if (!startedIdleAt) {
              this.idleTracker.set(sid, now);
              idleRemainingSec = Math.round(idleTimeoutMs / 1000);
              this.pushLog(
                `[IDLE] Serveur '${sName}' vide (0 joueur). Auto-stop dans ${settings.mcIdleTimeoutMinutes} min...`,
              );
            } else {
              const elapsed = now - startedIdleAt;
              const remaining = idleTimeoutMs - elapsed;
              if (remaining <= 0) {
                this.pushLog(
                  `[AUTO-STOP] Aucun joueur sur '${sName}' depuis ${settings.mcIdleTimeoutMinutes} min. Arrêt propre...`,
                  {
                    serverId: sid,
                    serverName: sName,
                    port: sPort,
                    action: "auto_stop",
                    notify: true,
                  },
                );
                try {
                  await this.mp.stopServer(sid);
                } catch (stopErr) {
                  this.pushLog(
                    `Erreur arrêt auto '${sName}': ${stopErr instanceof Error ? stopErr.message : String(stopErr)}`,
                  );
                }
                this.idleTracker.delete(sid);
              } else {
                idleRemainingSec = Math.ceil(remaining / 1000);
              }
            }
          }
        } else {
          this.idleTracker.delete(sid);
        }

        // Determine desired port state respecting manual override lock
        const shouldBeOpen =
          lock?.forcePortState === "open"
            ? true
            : lock?.forcePortState === "closed"
              ? false
              : isActive;

        const mainRule = await this.ensurePortState({
          redirs,
          port: sPort,
          proto: "tcp",
          shouldBeOpen,
          comment: `MC - ${sName}`,
          serverId: sid,
          serverName: sName,
          reason: lock?.forcePortState
            ? `Verrou manuel (${lock.forcePortState})`
            : isActive
              ? status
              : "Serveur éteint",
        });

        // Sync extra ports linked to this server (e.g. Simple Voice Chat UDP, Geyser UDP, Dynmap TCP)
        const extras = extraByServer.get(sid) ?? [];
        const extraStates: McServerPortState["extraPorts"] = [];
        for (const ep of extras) {
          const epRule = await this.ensurePortState({
            redirs,
            port: ep.port,
            proto: ep.proto,
            shouldBeOpen,
            comment: `MC Extra - ${sName}${ep.label ? ` (${ep.label})` : ""}`,
            serverId: sid,
            serverName: `${sName}${ep.label ? ` [${ep.label}]` : ""}`,
            reason: isActive ? status : "Serveur éteint",
          });
          extraStates.push({
            port: ep.port,
            proto: ep.proto,
            label: ep.label,
            ruleExists: Boolean(epRule),
            ruleEnabled: Boolean(epRule?.enabled),
          });
        }

        serverStates.push({
          id: sid,
          name: sName,
          port: sPort,
          status,
          online: onlinePlayers,
          ruleExists: Boolean(mainRule),
          ruleEnabled: Boolean(mainRule?.enabled),
          ruleId: mainRule?.id ?? null,
          idleRemainingSec,
          lockAutoStop: Boolean(lock?.lockAutoStop),
          forcePortState: lock?.forcePortState ?? null,
          lockExpiresAt: lock?.expiresAt ?? null,
          extraPorts: extraStates,
        });
      }

      // Sync mc-router port (default 25565)
      const routerPort = config.minepanel.routerPort;
      const routerDomainHint = config.minepanel.publicDomain
        ? `domaines *.${config.minepanel.publicDomain}`
        : "mc-router";
      const routerRule = await this.ensurePortState({
        redirs,
        port: routerPort,
        proto: "tcp",
        shouldBeOpen: anyServerActive,
        comment: "MC - mc-router",
        serverId: null,
        serverName: "mc-router",
        reason: anyServerActive
          ? `${activeServerCount} serveur(s) actif(s) — ${routerDomainHint}`
          : "Tous les serveurs sont éteints",
      });

      this.lastSyncAt = Date.now();
      this.lastError = null;

      this.cachedSnapshot = {
        enabled: true,
        lastSyncAt: this.lastSyncAt,
        lastError: null,
        targetLanIp: config.minepanel.targetLanIp,
        publicDomain: config.minepanel.publicDomain,
        idleTimeoutMinutes: settings.mcIdleTimeoutMinutes,
        servers: serverStates,
        mcRouter: {
          port: routerPort,
          ruleExists: Boolean(routerRule),
          ruleEnabled: Boolean(routerRule?.enabled),
          ruleId: routerRule?.id ?? null,
        },
        totalOnlinePlayers,
        activeServerCount,
        logs: [...this.logsBuffer],
      };

      return this.cachedSnapshot;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.pushLog(`Erreur lors de la synchronisation : ${msg}`);
      return this.getCachedSnapshot();
    } finally {
      this.syncing = false;
    }
  }

  public async manualTogglePort(
    port: number,
    enable: boolean,
    proto: "tcp" | "udp" = "tcp",
    lockMinutes?: number,
  ): Promise<void> {
    const redirs = await this.fbx.getPortRedirs();
    const existing = this.findRule(redirs, port, proto);

    // If this port belongs to a MinePanel server, optionally pin the lock so auto-sync doesn't immediately revert it
    const matchedServer = this.cachedSnapshot?.servers.find((s) => s.port === port);
    if (matchedServer && lockMinutes && lockMinutes > 0) {
      db.setMcServerLock({
        serverId: matchedServer.id,
        forcePortState: enable ? "open" : "closed",
        expiresAt: Date.now() + lockMinutes * 60_000,
      });
    }

    if (existing) {
      await this.fbx.setPortRedirEnabled(existing.id, enable);
      this.pushLog(
        `[MANUEL] Port ${port}/${proto.toUpperCase()} ${enable ? "ouvert" : "fermé"}${lockMinutes ? ` (verrouillé ${lockMinutes} min)` : ""}`,
        {
          serverId: matchedServer?.id ?? null,
          serverName: matchedServer?.name ?? `Port ${port}`,
          port,
          proto,
          action: enable ? "manual_open" : "manual_close",
        },
      );
    } else if (enable) {
      await this.fbx.createPortRedir({
        enabled: true,
        ip_proto: proto,
        wan_port_start: port,
        wan_port_end: port,
        lan_ip: config.minepanel.targetLanIp,
        lan_port: port,
        comment: matchedServer ? `MC - ${matchedServer.name}` : `MC - Manuel ${port}`,
      });
      this.pushLog(`[MANUEL] Port ${port}/${proto.toUpperCase()} créé et ouvert`, {
        serverId: matchedServer?.id ?? null,
        serverName: matchedServer?.name ?? `Port ${port}`,
        port,
        proto,
        action: "manual_open",
      });
    }
    await this.syncNow();
  }
}
