#!/usr/bin/env node
/**
 * Simulates what the physical device does once a meeting ends:
 * posts a finished recording straight to /api/ingest-recording.
 *
 * This is a developer/testing tool only — it is NOT part of the
 * dashboard UI, and nothing in the app triggers it. It exists
 * because there's no physical device yet to actually do this, so
 * this stands in for the firmware's upload step during development.
 *
 * Usage:
 *   node scripts/simulate-device-upload.js <recording-file> <deviceId> [baseUrl]
 *
 * Example:
 *   node scripts/simulate-device-upload.js ./test-meeting.mp4 d1712345678901 http://localhost:3000
 *
 * Get a real deviceId by pairing a device through the app first —
 * GET /api/devices (or the Devices page) will show it.
 */

const fs = require("fs");
const path = require("path");

async function main() {
  const [, , filePath, deviceId, baseUrlArg] = process.argv;
  const baseUrl = baseUrlArg || "http://localhost:3000";

  if (!filePath || !deviceId) {
    console.error("Usage: node simulate-device-upload.js <recording-file> <deviceId> [baseUrl]");
    console.error("       baseUrl defaults to http://localhost:3000 (vercel dev)");
    process.exit(1);
  }
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append("deviceId", deviceId);
  form.append("recording", new Blob([buf]), path.basename(filePath));

  const url = `${baseUrl}/api/ingest-recording`;
  console.log(`Simulating device "${deviceId}" uploading ${filePath} -> ${url}`);
  console.log("(This can take a while — Gemini needs to process the file before responding.)");

  const started = Date.now();
  const res = await fetch(url, { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  console.log(`\nHTTP ${res.status} after ${secs}s`);
  console.log(data);

  if (res.ok && data.meetingId) {
    console.log(`\nMeeting ${data.meetingId} should now appear on the dashboard (status: ${data.status}).`);
  }
}

main().catch((err) => {
  console.error("Simulation failed:", err);
  process.exit(1);
});
