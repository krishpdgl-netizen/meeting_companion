const store = require("../lib/store");

/* ---------------------------------------------------------------
   GET  /api/devices  -> list devices for the dashboard
   POST /api/devices  -> register a newly-paired device
                          (called by the app at the end of the BLE
                          pairing flow, once the vase has the Wi-Fi
                          credentials and has come online)
----------------------------------------------------------------*/
module.exports = async (req, res) => {
  if (req.method === "GET") {
    const devices = await store.listDevices();
    res.status(200).json(devices);
    return;
  }

  if (req.method === "POST") {
    let body = req.body;
    if (!body || typeof body !== "object") {
      // Vercel only auto-parses JSON when Content-Type says so — guard just in case.
      res.status(400).json({ error: "Expected a JSON body" });
      return;
    }
    const device = {
      id: "d" + Date.now(),
      name: body.name || "New vase",
      room: body.room || "Unassigned",
      network: body.network || "",
      connLabel: "Connected · Wi-Fi",
      connDot: "green",
      battery: "100",
      lastSync: new Date().toISOString(),
    };
    await store.createDevice(device);
    res.status(201).json(device);
    return;
  }

  res.status(405).json({ error: "Method not allowed" });
};
