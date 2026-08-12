const formidable = require("formidable");
const fs = require("fs");
const { GoogleGenAI, createUserContent, createPartFromUri } = require("@google/genai");
const store = require("../lib/store");

/* ---------------------------------------------------------------
   POST /api/ingest-recording
   multipart/form-data: { deviceId: string, recording: <audio/video file> }

   Called BY THE DEVICE, not from anywhere in the dashboard UI. Once
   a meeting ends, the device posts the finished recording here on
   its own — the meeting appears in "processing" the instant this
   request lands, and flips to "ready" once Gemini finishes.

   Model is pinned to gemini-3.1-flash-lite by explicit choice — do
   not swap this for a different Gemini model without checking, this
   was a deliberate cost/latency decision, not a placeholder.
----------------------------------------------------------------*/

const MODEL = "gemini-3.1-flash-lite";

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    decisions: { type: "array", items: { type: "string" } },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, owner: { type: "string" } },
        required: ["text"],
      },
    },
    transcript: {
      type: "array",
      items: {
        type: "object",
        properties: {
          speaker: { type: "string" },
          time: { type: "string" },
          text: { type: "string" },
        },
        required: ["speaker", "time", "text"],
      },
    },
    peopleDetected: { type: "array", items: { type: "string" } },
    durationLabel: { type: "string" },
  },
  required: ["title", "summary", "decisions", "actionItems", "transcript", "peopleDetected", "durationLabel"],
};

const PROMPT = `You are processing a recording of an internal business meeting for a "Minutes of Meeting" product.
Analyze the attached audio/video and return:
- title: a short (3-7 word) descriptive meeting title inferred from what was actually discussed.
- summary: a 2-4 sentence plain-language summary of what was discussed and decided.
- decisions: an array of short, concrete decisions the group actually reached (empty array if none were made).
- actionItems: concrete follow-up tasks, each with "text" and, ONLY if a specific person's name is actually stated in the recording as responsible, "owner" — otherwise use "Unassigned". Never guess a name.
- transcript: the meeting transcript, one entry per speaker turn, with an approximate mm:ss "time", a "speaker" label (use "Speaker 1", "Speaker 2", etc. unless a name is clearly spoken and directed at that speaker), and the spoken "text".
- peopleDetected: if this is a video, a short list describing each visually distinct person seen (e.g. "Person in blue shirt, seated left") — do not invent names. If this is audio-only, return the distinct voices as "Speaker 1", "Speaker 2", etc.
- durationLabel: the recording's approximate length as a short string like "17 min".
Be conservative. Do not invent decisions, owners, or names that are not actually present in the recording — an empty array is a better answer than a fabricated one.`;

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({ error: "Server is missing GEMINI_API_KEY" });
    return;
  }

  let fields, files;
  try {
    const form = formidable({ maxFileSize: 500 * 1024 * 1024 });
    [fields, files] = await form.parse(req);
  } catch (err) {
    res.status(400).json({ error: "Could not read the uploaded recording: " + err.message });
    return;
  }

  const deviceId = fields.deviceId && fields.deviceId[0];
  const fileEntry = files.recording && files.recording[0];
  if (!deviceId) { res.status(400).json({ error: "Missing deviceId" }); return; }
  if (!fileEntry) { res.status(400).json({ error: "No recording file was uploaded (expected field name 'recording')" }); return; }

  const device = await store.getDevice(deviceId);
  if (!device) {
    res.status(404).json({ error: `Unknown deviceId '${deviceId}' — device must be paired before it can upload` });
    return;
  }

  const now = new Date();
  const meeting = {
    id: "m" + Date.now(),
    deviceId,
    title: "Untitled meeting",
    date: now.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }),
    time: now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    room: device.room || "Unassigned",
    durationLabel: "—",
    status: "processing",
    createdAt: now.toISOString(),
    summary: "", decisions: [], actionItems: [], transcript: [], peopleDetected: [], participants: [],
  };
  await store.createMeeting(meeting);
  await store.touchDevice(deviceId, { lastSync: now.toISOString() });

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const uploaded = await ai.files.upload({
      file: fileEntry.filepath,
      config: { mimeType: fileEntry.mimetype || "application/octet-stream" },
    });

    let file = await ai.files.get({ name: uploaded.name });
    const startedAt = Date.now();
    while (file.state === "PROCESSING") {
      if (Date.now() - startedAt > 4 * 60 * 1000) {
        throw new Error("Gemini took too long to process this file (>4 min)");
      }
      await new Promise((r) => setTimeout(r, 3000));
      file = await ai.files.get({ name: uploaded.name });
    }
    if (file.state === "FAILED") throw new Error("Gemini failed to process the uploaded recording");

    const response = await ai.models.generateContent({
      model: MODEL,
      contents: createUserContent([createPartFromUri(file.uri, file.mimeType), PROMPT]),
      config: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    });

    const data = JSON.parse(response.text);

    await store.updateMeeting(meeting.id, {
      status: "ready",
      title: data.title || meeting.title,
      summary: data.summary || "",
      decisions: data.decisions || [],
      actionItems: (data.actionItems || []).map((a) => ({ text: a.text, owner: a.owner || "Unassigned", done: false })),
      transcript: data.transcript || [],
      peopleDetected: data.peopleDetected || [],
      durationLabel: data.durationLabel || meeting.durationLabel,
    });

    ai.files.delete({ name: file.name }).catch(() => {});
    res.status(201).json({ meetingId: meeting.id, status: "ready" });
  } catch (err) {
    console.error("ingest-recording error:", err);
    await store.updateMeeting(meeting.id, { status: "failed", buildError: err.message || "Gemini processing failed" });
    res.status(201).json({ meetingId: meeting.id, status: "failed", error: err.message });
  } finally {
    fs.unlink(fileEntry.filepath, () => {});
  }
};
