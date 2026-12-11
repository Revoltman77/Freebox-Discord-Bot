/**
 * Interactive Freebox OS Pairing CLI (`npm run pair`)
 * Run this once on your LAN to authorize FreeBot on your Freebox Server
 * and get your FREEBOX_APP_TOKEN!
 */
import "dotenv/config";

const FREEBOX_URL = (process.env.FREEBOX_URL || "http://mafreebox.freebox.fr").replace(/\/+$/, "");
const APP_ID = process.env.FREEBOX_APP_ID || "freebot.discord";
const APP_NAME = "FreeBot Discord";
const APP_VERSION = "1.0.0";
const DEVICE_NAME = process.env.HOSTNAME || "FreeBot Server";

async function main() {
  console.log(`\n📡 Connecting to Freebox at ${FREEBOX_URL}...`);
  const verRes = await fetch(`${FREEBOX_URL}/api_version`);
  if (!verRes.ok) {
    throw new Error(`Unable to reach ${FREEBOX_URL}/api_version (HTTP ${verRes.status})`);
  }
  const ver = (await verRes.json()) as {
    box_model_name: string;
    api_version: string;
  };
  const major = ver.api_version.split(".")[0] || "8";
  console.log(`✅ Found ${ver.box_model_name} (API v${ver.api_version})\n`);

  const authRes = await fetch(`${FREEBOX_URL}/api/v${major}/login/authorize/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_id: APP_ID,
      app_name: APP_NAME,
      app_version: APP_VERSION,
      device_name: DEVICE_NAME,
    }),
  });
  const authJson = (await authRes.json()) as {
    success: boolean;
    msg?: string;
    result?: { app_token: string; track_id: number };
  };

  if (!authJson.success || !authJson.result) {
    throw new Error(`Authorization request failed: ${authJson.msg ?? "unknown error"}`);
  }

  const { app_token, track_id } = authJson.result;
  console.log("👉 PLEASE CONFIRM ON YOUR FREEBOX SERVER LCD SCREEN (press the right arrow ✅)!");
  console.log("   Waiting for approval...\n");

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const statusRes = await fetch(`${FREEBOX_URL}/api/v${major}/login/authorize/${track_id}`);
    const statusJson = (await statusRes.json()) as {
      success: boolean;
      result?: { status: string };
    };
    const status = statusJson.result?.status;
    if (status === "granted") {
      console.log("🎉 Pairing APPROVED!\n");
      console.log("Add these lines to your .env file (or Dokploy environment variables):");
      console.log("------------------------------------------------------------------");
      console.log(`FREEBOX_URL=${FREEBOX_URL}`);
      console.log(`FREEBOX_APP_ID=${APP_ID}`);
      console.log(`FREEBOX_APP_TOKEN=${app_token}`);
      console.log("------------------------------------------------------------------\n");
      console.log("💡 Tip: Open Freebox OS -> Paramètres de la Freebox -> Gestion des accès -> Applications");
      console.log("   and grant 'FreeBot Discord' the 'Modification des réglages de la Freebox' permission");
      console.log("   so it can manage port forwarding, Wi-Fi, VMs, and firmware update reboots.\n");
      return;
    }
    if (status === "denied" || status === "timeout" || status === "unknown") {
      throw new Error(`Pairing failed with status: ${status}`);
    }
  }
  throw new Error("Timed out waiting for Freebox LCD confirmation.");
}

main().catch((err) => {
  console.error("❌ Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
