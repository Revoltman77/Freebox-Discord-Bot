import http from "node:http";
import { config } from "../config.js";
import type { FirmwareUpdateService } from "../services/firmwareUpdater.js";
import type { McPortSyncService } from "../services/mcPortSync.js";
import type { TelemetryCollector } from "../services/telemetry.js";
import { db } from "../storage/db.js";
import { formatDateLocal } from "../utils/format.js";

const HTML_DASHBOARD = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FreeBot — Freebox Vision & MinePanel Port Manager</title>
  <style>
    :root { --bg:#090d16; --surface:#111827; --card:#0f172a; --border:#1f2937; --text:#f8fafc; --dim:#94a3b8; --primary:#38bdf8; --ok:#22c55e; --err:#ef4444; --warn:#f59e0b; --purple:#a855f7; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); margin: 0; padding: 24px; }
    .container { max-width: 1180px; margin: 0 auto; }
    header { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: center; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--border); }
    h1 { margin: 0; font-size: 22px; color: var(--primary); }
    .sub { font-size: 13px; color: var(--dim); margin-top: 4px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 22px; }
    .kpi { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--primary); border-radius: 10px; padding: 14px 16px; }
    .kpi .k-label { font-size: 11px; text-transform: uppercase; letter-spacing: .6px; color: var(--dim); font-weight: 600; }
    .kpi .k-val { font-size: 22px; font-weight: 700; margin-top: 6px; }
    .kpi .k-sub { font-size: 12px; color: var(--dim); margin-top: 4px; }
    .btn { background: var(--surface); color: var(--text); border: 1px solid var(--border); padding: 8px 14px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500; }
    .btn:hover { filter: brightness(1.15); }
    .btn-primary { background: #0284c7; border-color: #0284c7; color: #fff; }
    .btn-sm { padding: 4px 10px; font-size: 12px; }
    .btn-open { background: rgba(34,197,94,.15); color: #4ade80; border-color: rgba(34,197,94,.3); }
    .btn-close { background: rgba(239,68,68,.15); color: #f87171; border-color: rgba(239,68,68,.3); }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; margin-bottom: 20px; overflow: hidden; }
    .card-header { padding: 14px 18px; border-bottom: 1px solid var(--border); font-weight: 600; display: flex; justify-content: space-between; align-items: center; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th, td { padding: 12px 14px; border-bottom: 1px solid var(--border); font-size: 13.5px; }
    th { color: var(--dim); font-size: 11.5px; text-transform: uppercase; letter-spacing: .5px; }
    .badge { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge-ok { background: rgba(34,197,94,.15); color: #4ade80; }
    .badge-err { background: rgba(239,68,68,.15); color: #f87171; }
    .badge-warn { background: rgba(245,158,11,.15); color: #fbbf24; }
    .badge-dim { background: rgba(148,163,184,.15); color: var(--dim); }
    #logs-box { background: #050810; padding: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: #cbd5e1; max-height: 260px; overflow-y: auto; line-height: 1.55; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>📡 FreeBot — Freebox Vision & MinePanel Port Manager</h1>
        <div class="sub" id="sub-line">Auto-Sync actif • Surveillance Firmware 2x/j • Base SQLite & Discord Components V2</div>
      </div>
      <button class="btn btn-primary" onclick="syncNow()">⚡ Forcer la synchronisation</button>
    </header>

    <div class="kpi-grid" id="kpi-grid"></div>

    <div class="card">
      <div class="card-header">
        <span>🧱 Serveurs MinePanel & Ports Freebox</span>
        <span id="router-badge"></span>
      </div>
      <table>
        <thead>
          <tr><th>Serveur</th><th>Port WAN</th><th>Statut & Joueurs</th><th>Port Freebox</th><th>Extras / Auto-Stop</th><th>Action</th></tr>
        </thead>
        <tbody id="servers-table"><tr><td colspan="6" style="text-align:center;color:var(--dim)">Chargement…</td></tr></tbody>
      </table>
    </div>

    <div class="card">
      <div class="card-header"><span>📜 Journal des événements</span></div>
      <div id="logs-box">Initialisation…</div>
    </div>
  </div>
  <script>
    function fmtMbps(b){ const m=(b||0)*8/1e6; return m>=1000?(m/1000).toFixed(2)+' Gbps':m.toFixed(1)+' Mbps'; }
    function fmtGo(b){ return ((b||0)/1073741824).toFixed(2)+' Go'; }
    async function loadData(){
      const res = await fetch('/api/status');
      const d = await res.json();
      const f = d.freebox || {};
      const fw = d.firmware || {};
      const kpis = [
        { l:'Débit Live', v:'↓ '+fmtMbps(f.rateDown), s:'↑ '+fmtMbps(f.rateUp), c:'#38bdf8' },
        { l:'Volume Jour', v:fmtGo((f.todayDownBytes||0)+(f.todayUpBytes||0)), s:'↓ '+fmtGo(f.todayDownBytes)+' / ↑ '+fmtGo(f.todayUpBytes), c:'#a855f7' },
        { l:'Appareils Actifs', v:(f.activeDevices??'—')+' en ligne', s:'Wi-Fi: '+(f.wifiDevices??0)+' • ETH: '+(f.ethDevices??0), c:'#22c55e' },
        { l:'Capteurs Box', v:(f.maxCpuTemp!=null?f.maxCpuTemp+' °C':'—'), s:'Disque: '+(f.hddTemp!=null?f.hddTemp+'°C':'—')+' • Fan: '+(f.fanRpm??'—')+' RPM', c:'#f97316' },
        { l:'Firmware Freebox', v:'v'+(fw.currentVersion||'?'), s:fw.updateAvailable?'🆕 MÀJ v'+fw.latestVersion+' dispo !':'✅ À jour', c:fw.updateAvailable?'#f59e0b':'#22c55e' },
      ];
      document.getElementById('kpi-grid').innerHTML = kpis.map(k =>
        '<div class="kpi" style="border-left-color:'+k.c+'"><div class="k-label">'+k.l+'</div><div class="k-val">'+k.v+'</div><div class="k-sub">'+k.s+'</div></div>'
      ).join('');

      const mr = d.mc_router || {};
      document.getElementById('router-badge').innerHTML = mr.rule_enabled
        ? '<span class="badge badge-ok">mc-router :'+mr.port+' Ouvert</span>'
        : '<span class="badge badge-dim">mc-router :'+mr.port+' Fermé</span>';

      const tbody = document.getElementById('servers-table');
      tbody.innerHTML = '';
      if (!d.servers || d.servers.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--dim)">Aucun serveur MinePanel configuré ou actif.</td></tr>';
      } else {
        d.servers.forEach(s => {
          let mcB = '<span class="badge badge-dim">Éteint</span>';
          if (s.status === 'starting') mcB = '<span class="badge badge-warn">Démarrage…</span>';
          else if (s.status === 'running') mcB = '<span class="badge badge-ok">En ligne ('+(s.online??0)+' j)</span>';
          let fbB = '<span class="badge badge-dim">Non créé</span>';
          let btn = '<button class="btn btn-sm btn-open" onclick="togglePort('+s.port+',true)">Créer & Ouvrir</button>';
          if (s.rule_exists) {
            if (s.rule_enabled) {
              fbB = '<span class="badge badge-ok">Ouvert</span>';
              btn = '<button class="btn btn-sm btn-close" onclick="togglePort('+s.port+',false)">Fermer</button>';
            } else {
              fbB = '<span class="badge badge-err">Fermé (Sécurisé)</span>';
              btn = '<button class="btn btn-sm btn-open" onclick="togglePort('+s.port+',true)">Ouvrir</button>';
            }
          }
          const extras = (s.extra_ports||[]).map(e => '<code>'+e.port+'/'+e.proto+'</code>').join(' ');
          const idle = s.idle_remaining_sec != null ? '⏱ '+Math.ceil(s.idle_remaining_sec/60)+'m' : (s.lock_auto_stop ? '🛡️ Verrou' : '—');
          const tr = document.createElement('tr');
          tr.innerHTML = '<td><strong>'+s.name+'</strong> <small style="color:var(--dim)">('+s.id+')</small></td><td><code>'+s.port+'</code></td><td>'+mcB+'</td><td>'+fbB+'</td><td>'+idle+(extras?' • '+extras:'')+'</td><td>'+btn+'</td>';
          tbody.appendChild(tr);
        });
      }
      const lb = document.getElementById('logs-box');
      lb.textContent = (d.logs || []).join('\\n') || 'Aucun log.';
      lb.scrollTop = lb.scrollHeight;
    }
    async function syncNow(){ await fetch('/api/sync',{method:'POST'}); loadData(); }
    async function togglePort(port, enable){ await fetch((enable?'/api/open':'/api/close')+'?port='+port,{method:'POST'}); loadData(); }
    loadData();
    setInterval(loadData, 5000);
  </script>
</body>
</html>`;

export class WebDashboardServer {
  private server: http.Server | null = null;
  private readonly mcPorts: McPortSyncService;
  private readonly telemetry: TelemetryCollector;
  private readonly firmware: FirmwareUpdateService;
  private readonly isDiscordReady: () => boolean;
  private readonly startedAt = Date.now();

  constructor(opts: {
    mcPorts: McPortSyncService;
    telemetry: TelemetryCollector;
    firmware: FirmwareUpdateService;
    isDiscordReady: () => boolean;
  }) {
    this.mcPorts = opts.mcPorts;
    this.telemetry = opts.telemetry;
    this.firmware = opts.firmware;
    this.isDiscordReady = opts.isDiscordReady;
  }

  private checkApiAuth(req: http.IncomingMessage, url: URL): boolean {
    if (!config.web.apiToken) return true;
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const qsToken = url.searchParams.get("token") || "";
    return bearer === config.web.apiToken || qsToken === config.web.apiToken;
  }

  public start(): void {
    if (!config.web.enabled || this.server) return;

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    this.server.listen(config.web.port, "0.0.0.0", () => {
      console.log(`[Web] Dashboard & API active on http://0.0.0.0:${config.web.port}`);
    });
  }

  public stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  private sendJson(res: http.ServerResponse, code: number, data: unknown): void {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HTML_DASHBOARD);
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      const t = this.telemetry.getState();
      this.sendJson(res, 200, {
        status: "ok",
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        discordReady: this.isDiscordReady(),
        freeboxLastCollectedAt: t.lastCollectedAt,
        freeboxError: t.lastError,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      const mc = this.mcPorts.getCachedSnapshot();
      const t = this.telemetry.getState();
      const fw = this.firmware.getLastCheck();
      const today = db.getDailyWanSummary(formatDateLocal(new Date(), config.timezone));

      this.sendJson(res, 200, {
        servers: mc.servers.map((s) => ({
          id: s.id,
          name: s.name,
          port: s.port,
          status: s.status,
          online: s.online,
          rule_exists: s.ruleExists,
          rule_enabled: s.ruleEnabled,
          idle_remaining_sec: s.idleRemainingSec,
          lock_auto_stop: s.lockAutoStop,
          extra_ports: s.extraPorts,
        })),
        mc_router: {
          port: mc.mcRouter.port,
          rule_exists: mc.mcRouter.ruleExists,
          rule_enabled: mc.mcRouter.ruleEnabled,
        },
        freebox: {
          ...t,
          todayDownBytes: today.totalDownBytes,
          todayUpBytes: today.totalUpBytes,
        },
        firmware: fw,
        logs: mc.logs,
      });
      return;
    }

    if (req.method === "POST" && (url.pathname === "/api/sync" || url.pathname === "/api/open" || url.pathname === "/api/close")) {
      if (!this.checkApiAuth(req, url)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      try {
        if (url.pathname === "/api/sync") {
          await this.mcPorts.syncNow();
          this.sendJson(res, 200, { success: true });
          return;
        }
        const port = Number.parseInt(url.searchParams.get("port") || "0", 10);
        const proto = (url.searchParams.get("proto") === "udp" ? "udp" : "tcp") as "tcp" | "udp";
        if (!port || port < 1 || port > 65535) {
          this.sendJson(res, 400, { error: "Invalid port" });
          return;
        }
        await this.mcPorts.manualTogglePort(port, url.pathname === "/api/open", proto);
        this.sendJson(res, 200, { success: true });
      } catch (err) {
        this.sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  }
}
