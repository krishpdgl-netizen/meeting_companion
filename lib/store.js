const { kv } = require("@vercel/kv");

/* ---------------------------------------------------------------
   Thin storage layer over Vercel KV. Nothing device- or meeting-
   specific about the shape here beyond what the dashboard needs to
   render — this is intentionally simple (single implicit "owner"
   account, no auth yet) rather than a full multi-tenant schema. See
   README for what's missing before this is a real product backend.
----------------------------------------------------------------*/

const DEVICES_KEY = "devices";
const MEETINGS_KEY = "meetings";

async function listDevices() {
  const ids = await kv.smembers(DEVICES_KEY);
  if (!ids.length) return [];
  const devices = await Promise.all(ids.map((id) => kv.hgetall(`device:${id}`)));
  return devices.filter(Boolean);
}

async function getDevice(id) {
  return kv.hgetall(`device:${id}`);
}

async function createDevice(device) {
  await kv.hset(`device:${device.id}`, device);
  await kv.sadd(DEVICES_KEY, device.id);
  return device;
}

async function touchDevice(id, fields) {
  await kv.hset(`device:${id}`, fields);
}

async function listMeetings() {
  const ids = await kv.zrange(MEETINGS_KEY, 0, -1, { rev: true }); // newest first
  if (!ids.length) return [];
  const meetings = await Promise.all(ids.map((id) => kv.hgetall(`meeting:${id}`)));
  return meetings.filter(Boolean).map(deserializeMeeting);
}

async function getMeeting(id) {
  const m = await kv.hgetall(`meeting:${id}`);
  return m ? deserializeMeeting(m) : null;
}

async function createMeeting(meeting) {
  await kv.hset(`meeting:${meeting.id}`, serializeMeeting(meeting));
  await kv.zadd(MEETINGS_KEY, { score: Date.parse(meeting.createdAt), member: meeting.id });
  return meeting;
}

async function updateMeeting(id, fields) {
  await kv.hset(`meeting:${id}`, serializeMeeting(fields));
}

// KV hashes are flat string maps — arrays/objects need to round-trip through JSON.
const ARRAY_FIELDS = ["decisions", "actionItems", "transcript", "peopleDetected", "participants"];

function serializeMeeting(m) {
  const out = { ...m };
  for (const f of ARRAY_FIELDS) if (f in out) out[f] = JSON.stringify(out[f]);
  return out;
}
function deserializeMeeting(m) {
  const out = { ...m };
  for (const f of ARRAY_FIELDS) if (f in out) { try { out[f] = JSON.parse(out[f]); } catch { out[f] = []; } }
  return out;
}

module.exports = {
  listDevices, getDevice, createDevice, touchDevice,
  listMeetings, getMeeting, createMeeting, updateMeeting,
};
