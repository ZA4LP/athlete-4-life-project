// Vercel serverless function: adds an Athlete Score quiz lead to the Sender.net email list.
// Adding them to a group starts that group's welcome automation in Sender.
//
// Setup (Vercel > Project > Settings > Environment Variables), then redeploy:
//   SENDER_API_TOKEN   your Sender.net API token (Settings > API access tokens)
//   SENDER_GROUP_ID    group ID for "Athlete Score" (main series)
//   SENDER_GROUP_55    optional: group ID for "Athlete Score 55+" (55+ series)
// With no token set, this does nothing and returns ok, so the quiz never breaks.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, "").trim().slice(0, max || 100);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false });
  }

  const token = process.env.SENDER_API_TOKEN;
  const mainGroup = process.env.SENDER_GROUP_ID;
  const group55 = process.env.SENDER_GROUP_55;
  if (!token || !mainGroup) return res.status(200).json({ ok: true, skipped: "not configured" });

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }

  const email = clean(body.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "email" });

  const age = clean(body.age, 20);
  const is55 = age === "55+" && group55;
  const score = Math.max(0, Math.min(100, parseInt(body.score, 10) || 0));

  const payload = {
    email,
    firstname: clean(body.name, 60),
    groups: [is55 ? group55 : mainGroup],
    fields: {
      "{$athlete_score}": score,
      "{$limiter}": clean(body.limiter, 40),
      "{$sport}": clean(body.sport, 60),
      "{$age_range}": age,
      "{$lead_source}": clean(body.source, 60),
    },
    trigger_automation: true,
  };

  try {
    const r = await fetch("https://api.sender.net/v2/subscribers", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      console.error("Sender add failed", r.status, (await r.text()).slice(0, 300));
      return res.status(200).json({ ok: false });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("Sender add error", e && e.message);
    return res.status(200).json({ ok: false });
  }
};
