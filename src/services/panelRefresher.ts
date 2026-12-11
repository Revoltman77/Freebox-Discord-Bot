import type { Client } from "discord.js";
import { config } from "../config.js";
import type { FreeboxClient } from "../freebox/client.js";
import type { FirmwareUpdateService } from "./firmwareUpdater.js";
import type { McPortSyncService } from "./mcPortSync.js";
import { db } from "../storage/db.js";
import {
  buildMcPortsContainer,
  buildStatusOverviewContainer,
  V2_FLAGS,
} from "../ui/componentsV2.js";
import { formatDateLocal } from "../utils/format.js";

export class PanelRefresher {
  private readonly client: Client;
  private readonly fbx: FreeboxClient;
  private readonly mcPorts: McPortSyncService;
  private readonly firmware: FirmwareUpdateService;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    client: Client,
    fbx: FreeboxClient,
    mcPorts: McPortSyncService,
    firmware: FirmwareUpdateService,
  ) {
    this.client = client;
    this.fbx = fbx;
    this.mcPorts = mcPorts;
    this.firmware = firmware;
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.refreshAll();
    }, config.telemetry.panelRefreshIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async refreshAll(): Promise<void> {
    const panels = db.getLivePanels();
    if (panels.length === 0) return;

    let overviewSnapshot: Awaited<ReturnType<FreeboxClient["getFullSnapshot"]>> | null = null;
    const todaySummary = db.getDailyWanSummary(formatDateLocal(new Date(), config.timezone));

    for (const panel of panels) {
      try {
        const channel = await this.client.channels.fetch(panel.channel_id);
        if (!channel || !channel.isTextBased() || !("messages" in channel)) {
          db.removeLivePanel(panel.message_id);
          continue;
        }
        const message = await channel.messages.fetch(panel.message_id);

        if (panel.panel_type === "overview") {
          if (!overviewSnapshot) {
            overviewSnapshot = await this.fbx.getFullSnapshot();
          }
          const container = buildStatusOverviewContainer({
            snapshot: overviewSnapshot,
            firmware: this.firmware.getLastCheck(),
            todaySummary,
            mcPorts: this.mcPorts.isEnabled() ? this.mcPorts.getCachedSnapshot() : null,
            isLivePanel: true,
          });
          await message.edit({ flags: V2_FLAGS, components: [container] });
        } else if (panel.panel_type === "mc-ports") {
          const snap = this.mcPorts.getCachedSnapshot();
          const container = buildMcPortsContainer(snap, true);
          await message.edit({ flags: V2_FLAGS, components: [container] });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("Unknown Message") || msg.includes("Unknown Channel") || msg.includes("10008") || msg.includes("10003")) {
          db.removeLivePanel(panel.message_id);
        }
      }
    }
  }
}
