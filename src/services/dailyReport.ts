import { config } from "../config.js";
import { runtimeSettings } from "../storage/runtimeSettings.js";
import { getLocalTimeParts } from "../utils/format.js";

export class DailyReportScheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastSentDate: string | null = null;
  private readonly onTrigger: (dateStr: string) => Promise<void>;

  constructor(onTrigger: (dateStr: string) => Promise<void>) {
    this.onTrigger = onTrigger;
  }

  public start(): void {
    if (this.timer) return;
    console.log(
      `[DailyReport] Scheduler active (default time: ${runtimeSettings.get().dailyReportTime} ${config.timezone})`,
    );
    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    const settings = runtimeSettings.get();
    if (!settings.dailyReportEnabled) return;

    const { dateStr, hhmm } = getLocalTimeParts(new Date(), config.timezone);
    if (hhmm === settings.dailyReportTime && this.lastSentDate !== dateStr) {
      this.lastSentDate = dateStr;
      // If user scheduled the report early in the morning (before 12:00), report yesterday's full 24h!
      const hour = Number.parseInt(hhmm.split(":")[0], 10);
      let targetDate = dateStr;
      if (hour < 12) {
        const yesterday = new Date(Date.now() - 86400_000);
        targetDate = getLocalTimeParts(yesterday, config.timezone).dateStr;
      }
      console.log(`[DailyReport] Triggering automated daily traffic digest for ${targetDate}...`);
      try {
        await this.onTrigger(targetDate);
      } catch (err) {
        console.error("[DailyReport] Failed to send daily digest:", err);
      }
    }
  }
}
