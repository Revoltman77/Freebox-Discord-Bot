import assert from "node:assert/strict";
import test from "node:test";
import { parseFreeboxRssReleases } from "../src/services/firmwareUpdater.js";
import {
  compareVersions,
  formatDbm,
  formatGo,
  formatRateMbps,
  isTimeInWindow,
} from "../src/utils/format.js";
import {
  renderBandwidthChart,
  renderDailyDigestDashboard,
  renderThermalChart,
} from "../src/charts/renderer.js";

test("compareVersions compares semver firmware numbers accurately", () => {
  assert.equal(compareVersions("4.13.12", "4.13.11"), 1);
  assert.equal(compareVersions("4.13.11", "4.13.11"), 0);
  assert.equal(compareVersions("4.9.9", "4.13.1"), -1);
  assert.equal(compareVersions("5.0.0", "4.99.99"), 1);
});

test("isTimeInWindow handles daytime and overnight quiet windows", () => {
  assert.equal(isTimeInWindow("03:15", "02:00", "06:30"), true);
  assert.equal(isTimeInWindow("14:00", "02:00", "06:30"), false);
  assert.equal(isTimeInWindow("23:30", "23:00", "06:00"), true);
  assert.equal(isTimeInWindow("05:59", "23:00", "06:00"), true);
  assert.equal(isTimeInWindow("12:00", "23:00", "06:00"), false);
});

test("format helpers format Go, Mbps, and optical dBm cleanly", () => {
  assert.equal(formatGo(5 * 1024 ** 3), "5.00 Go");
  assert.equal(formatRateMbps(125_000_000), "1.00 Gbps");
  assert.equal(formatRateMbps(12_500_000), "100.0 Mbps");
  assert.equal(formatDbm(-1795), "-17.95 dBm");
  assert.equal(formatDbm(672), "+6.72 dBm");
});

test("parseFreeboxRssReleases filters server releases by model", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title>Mise à jour du Freebox Server (Revolution/Pop/Delta/Ultra) 4.13.12</title>
      <link>https://dev.freebox.fr/blog/?p=99999</link>
      <pubDate>Fri, 11 Dec 2026 10:00:00 +0000</pubDate>
      <description><![CDATA[<p>Correction Wi-Fi 7 et stabilité Fibre.</p>]]></description>
    </item>
    <item>
      <title>Mise à jour du Freebox Player Pop 10.5.0</title>
      <link>https://dev.freebox.fr/blog/?p=99998</link>
      <pubDate>Thu, 10 Dec 2026 10:00:00 +0000</pubDate>
      <description>Player update only</description>
    </item>
    <item>
      <title>Mise à jour du Freebox Server (Revolution) 4.13.99</title>
      <link>https://dev.freebox.fr/blog/?p=99997</link>
      <pubDate>Wed, 09 Dec 2026 10:00:00 +0000</pubDate>
      <description>Revolution only</description>
    </item>
  </channel></rss>`;

  const ultraReleases = parseFreeboxRssReleases(sampleXml, "Freebox v9 (r1)");
  assert.equal(ultraReleases.length, 1);
  assert.equal(ultraReleases[0].version, "4.13.12");
  assert.ok(ultraReleases[0].summary.includes("Wi-Fi 7"));

  const revReleases = parseFreeboxRssReleases(sampleXml, "Freebox Server Revolution");
  assert.equal(revReleases.length, 2);
});

test("HD PNG chart renderers produce valid PNG images", async () => {
  const now = Date.now();
  const bwBuf = await renderBandwidthChart({
    title: "Test Débit",
    subtitle: "Test",
    periodLabel: "1 heure",
    points: [
      { tsMs: now - 3600_000, downBytesSec: 10_000_000, upBytesSec: 2_000_000 },
      { tsMs: now - 1800_000, downBytesSec: 45_000_000, upBytesSec: 8_000_000 },
      { tsMs: now, downBytesSec: 20_000_000, upBytesSec: 4_000_000 },
    ],
  });
  assert.equal(bwBuf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

  const tempBuf = await renderThermalChart({
    title: "Test Temp",
    subtitle: "Test",
    periodLabel: "1 heure",
    points: [
      { tsMs: now - 3600_000, cpuTemp: 58, hddTemp: 54, boardTemp: 52, fanRpm: 600 },
      { tsMs: now, cpuTemp: 61, hddTemp: 56, boardTemp: 54, fanRpm: 620 },
    ],
  });
  assert.equal(tempBuf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

  const digestBuf = await renderDailyDigestDashboard({
    dateStr: "2026-12-11",
    boxModel: "Freebox v9 (r1)",
    firmwareVersion: "4.13.11",
    uptimeText: "2j 10h 17m",
    ftthRxRaw: -1795,
    summary: {
      dateStr: "2026-12-11",
      totalDownBytes: 85 * 1024 ** 3,
      totalUpBytes: 12 * 1024 ** 3,
      peakDownRate: 120_000_000,
      peakUpRate: 30_000_000,
      avgDownRate: 15_000_000,
      avgUpRate: 3_000_000,
      peakDevices: 19,
      minDevices: 7,
      avgDevices: 12.4,
      avgCpuTemp: 59,
      maxCpuTemp: 63,
      avgHddTemp: 55,
      avgFanRpm: 610,
      sampleCount: 1440,
    },
    hourly: [
      {
        hour: 0,
        avgDownRate: 1_000_000,
        avgUpRate: 200_000,
        maxDownRate: 2_000_000,
        maxUpRate: 400_000,
        totalDownBytes: 3 * 1024 ** 3,
        totalUpBytes: 500 * 1024 ** 2,
        avgDevices: 8,
        avgCpuTemp: 58,
        avgHddTemp: 54,
        sampleCount: 60,
      },
      {
        hour: 20,
        avgDownRate: 40_000_000,
        avgUpRate: 5_000_000,
        maxDownRate: 90_000_000,
        maxUpRate: 12_000_000,
        totalDownBytes: 25 * 1024 ** 3,
        totalUpBytes: 3 * 1024 ** 3,
        avgDevices: 18,
        avgCpuTemp: 62,
        avgHddTemp: 56,
        sampleCount: 60,
      },
    ],
    topDevices: [
      {
        date_str: "2026-12-11",
        mac: "AA:BB:CC:DD:EE:FF",
        hostname: "PC-Gaming",
        ip: "192.168.1.42",
        vendor: "Intel",
        host_type: "workstation",
        connectivity: "ethernet",
        band: null,
        ap_type: "gateway",
        rx_bytes: 42 * 1024 ** 3,
        tx_bytes: 4 * 1024 ** 3,
        last_rx_counter: 0,
        last_tx_counter: 0,
        peak_rx_rate: 0,
        peak_tx_rate: 0,
        active_samples: 600,
        last_seen: now,
      },
    ],
    switchPorts: [
      {
        date_str: "2026-12-11",
        port_id: 2,
        port_name: "Ethernet 2",
        rx_bytes: 55 * 1024 ** 3,
        tx_bytes: 8 * 1024 ** 3,
        last_rx_counter: 0,
        last_tx_counter: 0,
        peak_rx_rate: 0,
        peak_tx_rate: 0,
        hosts_summary: "PC-Gaming, PS5, Repeteur",
      },
    ],
  });
  assert.equal(digestBuf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});
