// Vercel serverless function: adds an Athlete Score quiz taker to the Sender.net
// group "A4L | Athlete Score Leads", only when they ticked the email series box.
//
// Separate from api/send-results.js on purpose: the results email and guide go out
// whether or not this runs, and whether or not it succeeds.
//
// Rules:
//   - No opt-in (marketing_optin is not exactly true): nothing is sent to Sender.
//   - Looks the address up first. Anyone unsubscribed, bounced or marked as spam is
//     left alone, even if they tick the box again.
//   - The results email makes Sender save the person as "non subscribed", which means
//     they never opted in, not that they opted out. Ticking the box makes them active.
//     That is the only case where this changes a subscriber status.
//   - Already in the group: score, tier and so on are refreshed, but they are not
//     added again and automations are not triggered.
//   - If the lookup fails or looks wrong, it stops instead of guessing.
//
// Setup (Vercel > Project > Settings > Environment Variables), then redeploy:
//   SENDER_API_TOKEN       same token send-results.js uses (never put it in code)
//   SENDER_ALLOWED_TO      optional test list, same as send-results.js
// If the token is missing, nobody is enrolled and the lead email says so.

const API = "https://api.sender.net/v2";
const GROUP_ID = "aAxxZ7"; // A4L | Athlete Score Leads
// Sender custom field codes (Subscribers > Fields).
const FIELDS = {
  score: "{$athlete_score}", // number
  tier: "{$tier}",
  limiter: "{$limiter}",
  sport: "{$sport}",
  source: "{$lead_source}",
};
const LIMITERS = ["Speed & Agility", "Power", "Strength", "Conditioning", "Movement Capacity"];
const TIERS = ["Starter", "In the rotation", "On the bench", "Rebuilding"];
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[A-Za-z]{2,}$/;
const ORIGIN_RE = /^https:\/\/(www\.)?athlete4lifeproject\.com$|^https:\/\/[a-z0-9-]+\.vercel\.app$/;
const OPTED_OUT_RE = /unsub|spam|bounce/i;
const DEADLINE_MS = 8000;

// Light per-instance rate limit: an address or IP gets at most 3 tries per 10 minutes.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 3;
const hits = new Map();
function limited(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > MAX_PER_WINDOW;
}

function clean(v, allowed, max) {
  return String(v == null ? "" : v)
    .normalize("NFC").replace(allowed, "").replace(/\s+/g, " ").trim().slice(0, max);
}
const cleanName = (v) => clean(v, /[^\p{L}\p{M} '.\-]/gu, 40);
const cleanText = (v) => clean(v, /[^\p{L}\p{M}\p{N} '.,&/_()\-]/gu, 80);

// Returns "added" (new to the group) or "existing" (refreshed, or opted out and left alone); throws if Sender fails.
async function enroll(token, lead) {
  const signal = AbortSignal.timeout(DEADLINE_MS);
  const call = (method, path, body) => fetch(API + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const must = async (step, promise) => {
    const r = await promise;
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.success === false) throw new Error(step + " " + r.status);
    return j;
  };

  const fields = { [FIELDS.score]: lead.score, [FIELDS.tier]: lead.tier, [FIELDS.limiter]: lead.limiter };
  if (lead.sport) fields[FIELDS.sport] = lead.sport;
  if (lead.source) fields[FIELDS.source] = lead.source;
  const profile = { fields };
  if (lead.name) profile.firstname = lead.name;

  const who = "/subscribers/" + encodeURIComponent(lead.email);
  let found = await call("GET", who);

  // New to Sender: create the bare contact, then look again. The results email goes out
  // at the same moment and may create the same contact first as "non subscribed", so
  // the second look, not the create reply, decides what happens next.
  if (found.status === 404) {
    const made = await call("POST", "/subscribers", { email: lead.email, trigger_automation: false });
    found = await call("GET", who);
    if (found.status === 404) throw new Error("create " + made.status);
  }

  const sub = (await must("lookup", Promise.resolve(found))).data;
  if (!sub || String(sub.email || "").toLowerCase() !== lead.email || !sub.status || !Array.isArray(sub.subscriber_tags)) {
    throw new Error("lookup unexpected");
  }
  // Sender leaves the email status out for "non subscribed" contacts. Someone who
  // opted out has the status "unsubscribed" and a date in unsubscribed_at.
  const status = String(sub.status.email || "").toLowerCase().replace(/[^a-z]/g, "");
  const neverOptedIn = (status === "" || status === "nonsubscribed") && !sub.unsubscribed_at && !sub.bounced_at;
  if ((status !== "active" && !neverOptedIn) || OPTED_OUT_RE.test(sub.status.temail || "")) {
    // Statuses only: no address.
    console.log("subscribe: left alone, status", JSON.stringify(sub.status), sub.unsubscribed_at ? "opted out" : "");
    return "existing";
  }
  if (neverOptedIn) profile.subscriber_status = "ACTIVE";

  // Set their details (and make a first opt-in active) without triggering automations.
  // This runs before joining the group, so an automation that starts on joining
  // already sees the new values.
  await must("update", call("PATCH", who, Object.assign({ trigger_automation: false }, profile)));
  if (sub.subscriber_tags.some((g) => g && g.id === GROUP_ID)) return "existing";

  const added = await must("group", call("POST", "/subscribers/groups/" + GROUP_ID,
    { subscribers: [lead.email], trigger_automation: true }));
  const missing = added.message && added.message.non_existing_subscribers;
  if (Array.isArray(missing) && missing.length) throw new Error("group not added");
  return "added";
}

// Two requests for one address at the same moment share one enrollment.
const running = new Map();

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false });
  }

  const origin = req.headers.origin || "";
  if (!ORIGIN_RE.test(origin)) return res.status(403).json({ ok: false, error: "origin" });

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body) || {}; } catch (e) { body = {}; }
  }
  if (body.botcheck) return res.status(200).json({ ok: true, result: "existing" });
  if (body.marketing_optin !== true) return res.status(200).json({ ok: true, result: "not_requested" });

  const email = String(body.email || "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "email" });
  const score = parseInt(body.score, 10);
  if (!(score >= 0 && score <= 100)) return res.status(400).json({ ok: false, error: "score" });
  if (LIMITERS.indexOf(body.limiter) === -1) return res.status(400).json({ ok: false, error: "limiter" });
  if (TIERS.indexOf(body.tier) === -1) return res.status(400).json({ ok: false, error: "tier" });

  const token = process.env.SENDER_API_TOKEN;
  if (!token) return res.status(200).json({ ok: false, error: "not configured" });

  const allowed = (process.env.SENDER_ALLOWED_TO || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && allowed.indexOf(email) === -1) {
    return res.status(200).json({ ok: false, error: "not on test list" });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  if (limited("e:" + email) || (ip && limited("i:" + ip))) {
    return res.status(429).json({ ok: false, error: "rate" });
  }

  let job = running.get(email);
  if (!job) {
    job = enroll(token, {
      email, score, tier: body.tier, limiter: body.limiter,
      name: cleanName(body.name), sport: cleanText(body.sport), source: cleanText(body.source),
    }).finally(() => running.delete(email));
    running.set(email, job);
  }

  try {
    // "existing" covers both "already on the list" and "opted out before", so this
    // endpoint can't be used to look up whether a given address unsubscribed.
    return res.status(200).json({ ok: true, result: await job });
  } catch (e) {
    // Log the step and status only: no token, no address.
    console.error("subscribe: failed:", e && (e.name === "Error" ? e.message : e.name));
    return res.status(200).json({ ok: false, error: "sender" });
  }
};
