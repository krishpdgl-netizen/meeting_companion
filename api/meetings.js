const store = require("../lib/store");

/* ---------------------------------------------------------------
   GET /api/meetings -> everything the dashboard renders.
   The dashboard polls this on an interval — there is no user
   action that creates or updates a meeting; only the device
   (via /api/ingest-recording) does that.
----------------------------------------------------------------*/
module.exports = async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const meetings = await store.listMeetings();
  res.status(200).json(meetings);
};
