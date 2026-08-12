# Meeting Companion — dashboard + Gemini backend

A Vercel project with three pieces:

- `public/index.html` — the dashboard. Purely a viewer: it has no
  button or action anywhere that creates or uploads a meeting. It
  fetches from the backend on load and polls every 6 seconds.
- `api/` — serverless functions: device pairing, meeting ingestion,
  and the Gemini processing pipeline.
- Vercel KV — where devices and meetings actually live, so the
  dashboard shows the same data no matter who loads it or when.

## The real flow (no buttons)

1. **Pairing** (one-time, per device): the owner runs through the
   app's pairing screen (BLE handshake + Wi-Fi credentials, same as
   before). At the end of that flow the app calls `POST /api/devices`
   to register the device. It now shows up in the Devices list.
2. **After every meeting**, the device itself — not a person — calls
   `POST /api/ingest-recording` with its `deviceId` and the finished
   recording. This is the one thing that's simulated for now (see
   below), since there's no physical hardware yet to actually do it.
3. That request creates the meeting immediately in "processing"
   status (visible on the dashboard right away), then runs it through
   Gemini's File API for transcript + summary + decisions + action
   items + detected people, and flips the meeting to "ready" — or
   "failed" with a plain error message, no retry button — when it's
   done.
4. The dashboard is polling `/api/meetings` in the background the
   whole time, so the status change appears with nobody refreshing
   or clicking anything.

## Setup

```bash
npm install
```

**Gemini key**: get one at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
The backend is pinned to **`gemini-3.1-flash-lite`** by explicit choice (cost/latency-optimized) — that's set in `MODEL` at the top of `api/ingest-recording.js`, and uses the current `@google/genai` SDK (the older `@google/generative-ai` package is deprecated and its `gemini-2.0-*` models were shut down as of June 2026 — this project never used that path, but worth knowing if you see older Gemini sample code elsewhere that still references it).

**Vercel KV**: in your Vercel project → Storage → Create Database →
KV. Attaching it to the project auto-populates the
`KV_REST_API_URL` / `KV_REST_API_TOKEN` env vars that `lib/store.js`
needs — you don't set those by hand.

Add `GEMINI_API_KEY` yourself under Settings → Environment Variables.

**Local dev:**
```bash
npx vercel env pull .env.development.local   # pulls the KV vars down locally
npx vercel dev
```
This serves the dashboard and all `/api` routes together at
`localhost:3000` — opening `public/index.html` directly as a `file://`
won't work, the fetches need a real server behind them.

**Deploy:**
```bash
npx vercel --prod
```

## Testing the flow without physical hardware

There's no device yet, so `scripts/simulate-device-upload.js` stands
in for it — it's a CLI tool, not part of the app:

```bash
# 1. Pair a device through the app first (Devices → Pair a device),
#    or grab an existing deviceId from GET /api/devices

# 2. "Send" a recording as if the device just finished a meeting:
node scripts/simulate-device-upload.js ./test-meeting.mp4 <deviceId> http://localhost:3000
```

Watch the dashboard — the meeting should appear as "processing"
within a second or two, then flip to "ready" once Gemini finishes
(the script's own HTTP response also tells you when that happened,
since this implementation processes synchronously — see the timeout
note below).

## Device pairing — what's real now, what isn't

The pairing flow's "scan for devices" step now uses the real **Web
Bluetooth API** (`navigator.bluetooth.requestDevice`) — clicking
"Scan for devices" opens your actual browser's Bluetooth picker and
attempts a real GATT connection to whatever you select. This replaces
the earlier version, which just faked a result after 1.6 seconds
regardless of what was actually nearby.

Two real constraints that come with that, not implementation choices:

- **Chrome/Edge only** (desktop and Android). **Safari and iOS do not
  support Web Bluetooth at all** — Apple has declined to implement
  it. If iOS pairing is a requirement, that step has to move into a
  native app (which can still call the same `POST /api/devices` this
  page already calls once pairing finishes) — it can't be done from
  this web dashboard, on any browser, ever, on iOS.
- **`acceptAllDevices: true`** — because the actual product firmware
  doesn't define a Bluetooth service UUID yet, the picker currently
  shows *every* nearby Bluetooth device, not just Meeting Companion
  vases. Once firmware defines its GATT service, filter on that
  instead (`filters: [{ services: ['your-service-uuid'] }]`) for a
  picker that only shows real vases.
- **The Wi-Fi credential handoff is still not real.** Scanning and
  connecting over Bluetooth now genuinely happens, but *sending* the
  Wi-Fi SSID/password on to the device over that connection isn't
  implemented — there's no defined GATT characteristic to write them
  to yet, since that's firmware work that hasn't happened. The
  dashboard still just saves what you type to your account. The UI
  says this plainly on that screen so it doesn't look more finished
  than it is.



## Once this is on the kiosk

`launch-dashboard.sh`'s `DASHBOARD_URL` should point at your deployed
Vercel URL rather than a local file — see the kiosk setup files from
earlier for that.

## Things worth knowing before this goes further

- **Vercel function timeout.** `vercel.json` sets `maxDuration: 300`
  (5 min), which needs a Pro plan — Hobby caps at 60s. Gemini's
  processing time scales with recording length, so a long meeting
  could exceed even 5 minutes. Since the device is now the one
  waiting on this response (not a person watching a spinner), a
  timeout means the device's upload request fails — worth deciding
  how the device should handle that (retry later? re-send on next
  boot?) once you know real processing times. The more robust fix is
  making ingestion async: `POST /api/ingest-recording` returns
  immediately once the meeting is created, and a background job
  (Vercel's `waitUntil`, or a queue) does the actual Gemini work — a
  good next step once you're past prototyping.
- **"Person detection" isn't face recognition.** Gemini describes
  distinct people it sees/hears ("person in blue shirt", "Speaker
  2") but doesn't know anyone's actual name unless it's spoken aloud
  in the recording. Real named recognition would need a separate
  face-enrollment feature — a materially different build.
- **Speaker labels** in the transcript are best-effort ("Speaker 1",
  "Speaker 2", ...) unless a name is actually said aloud mid-
  conversation. This isn't dedicated audio diarization the way
  Whisper-with-diarization does it — expect good, not perfect,
  especially on audio-only recordings.
- **No auth yet** on `/api/ingest-recording` or `/api/devices` beyond
  checking the deviceId is a real paired device. Fine for a private
  prototype URL; add a shared secret or real auth before this is
  public, since anyone who can reach the endpoint can burn your
  Gemini quota or register fake devices.
- **Action-item checkboxes** in the dashboard are local-only right
  now — ticking one doesn't persist to the backend. Worth adding a
  small `PATCH /api/meetings/:id` once that matters.
- **File size** capped at 500MB in `ingest-recording.js`
  (`maxFileSize`) — raise it if you expect longer/higher-bitrate
  recordings.
