// Vercel serverless function: adds an Athlete Score quiz taker to the Sender.net
// group "A4L | Athlete Score Leads", only when they ticked the email series box.
//
// Separate from api/send-results.js on purpose: the results email and guide go out
// whether or not this runs, and whether or not it succeeds.
//
// Rules:
//   - No opt-in (marketing_optin is not exactly true): nothing is sent to Sender.
//   - Looks the address up first. Anyone unsubscribed, bounced, marked as spam or
//     otherwise not active is left alone. This never sends a subscriber status, so
//     it can't resubscribe anyone.
//   - Already in the group: no change, so an automation can't start twice.
//   - If the lookup fails or looks wrong, it stops instead of guessing.
//
// Setup (Vercel > Project > Settings > Environment Variables), then redeploy:
//   SENDER_API_TOKEN       same token send-results.js uses (never put it in code)
//   SENDER_LEADS_GROUP_ID  ID of the group "A4L | Athlete Score Leads"
//   SENDER_FIELD_SCORE     field codes from Sender, like {$athlete_score}
//   SENDER_FIELD_TIER
//   SENDER_FIELD_LIMITER
//   SENDER_FIELD_SPORT
//   SENDER_FIELD_SOURCE
//   SENDER_ALLOWED_TO      optional test list, same as send-results.js
// If any required value is missing, nobody is enrolled and the lead email says so.

const API = "https://api.sender.net/v2";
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

// Accepts "{$athlete_score}" or "athlete_score"; returns "" if it's neither.
function fieldCode(v) {
  const m = /^(?:\{\$([A-Za-z0-9_]+)\}|([A-Za-z0-9_]+))$/.exec(String(v || "").trim());
  return m ? "{$" + (m[1] || m[2]) + "}" : "";
}

function readConfig(env) {
  const c = {
    token: env.SENDER_API_TOKEN,
    group: String(env.SENDER_LEADS_GROUP_ID || "").trim(),
    score: fieldCode(env.SENDER_FIELD_SCORE),
    tier: fieldCode(env.SENDER_FIELD_TIER),
    limiter: fieldCode(env.SENDER_FIELD_LIMITER),
    sport: fieldCode(env.SENDER_FIELD_SPORT),
    source: fieldCode(env.SENDER_FIELD_SOURCE),
  };
  return Object.values(c).every(Boolean) && /^[A-Za-z0-9]+$/.test(c.group) ? c : null;
}

// Returns "added" or "no_change"; throws if Sender fails.
async function enroll(cfg, lead) {
  const signal = AbortSignal.timeout(DEADLINE_MS);
  const call = (method, path, body) => fetch(API + path, {
    method,
    headers: {
      Authorization: "Bearer " + cfg.token,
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

  const fields = { [cfg.score]: lead.score, [cfg.tier]: lead.tier, [cfg.limiter]: lead.limiter };
  if (lead.sport) fields[cfg.sport] = lead.sport;
  if (lead.source) fields[cfg.source] = lead.source;
  const profile = { fields };
  if (lead.name) profile.firstname = lead.name;

  const who = "/subscribers/" + encodeURIComponent(lead.email);
  const found = await call("GET", who);

  if (found.status === 404) {
    await must("create", call("POST", "/subscribers",
      Object.assign({ email: lead.email, groups: [cfg.group], trigger_automation: true }, profile)));
    return "added";
  }

  const sub = (await must("lookup", Promise.resolve(found))).data;
  if (!sub || String(sub.email || "").toLowerCase() !== lead.email || !sub.status || !Array.isArray(sub.subscriber_tags)) {
    throw new Error("lookup unexpected");
  }
  if (String(sub.status.email).toLowerCase() !== "active" || OPTED_OUT_RE.test(sub.status.temail || "")) return "no_change";
  if (sub.subscriber_tags.some((g) => g && g.id === cfg.group)) return "no_change";

  // Known, active contact who isn't in this group yet. Fields go first so an
  // automation that starts on joining the group already sees them.
  await must("update", call("PATCH", who, Object.assign({ trigger_automation: false }, profile)));
  const added = await must("group", call("POST", "/subscribers/groups/" + cfg.group,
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
  if (body.botcheck) return res.status(200).json({ ok: true, result: "no_change" });
  if (body.marketing_optin !== true) return res.status(200).json({ ok: true, result: "not_requested" });

  const email = String(body.email || "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "email" });
  const score = parseInt(body.score, 10);
  if (!(score >= 0 && score <= 100)) return res.status(400).json({ ok: false, error: "score" });
  if (LIMITERS.indexOf(body.limiter) === -1) return res.status(400).json({ ok: false, error: "limiter" });
  if (TIERS.indexOf(body.tier) === -1) return res.status(400).json({ ok: false, error: "tier" });

  const cfg = readConfig(process.env);
  if (!cfg) return res.status(200).json({ ok: false, error: "not configured" });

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
    job = enroll(cfg, {
      email, score, tier: body.tier, limiter: body.limiter,
      name: cleanName(body.name), sport: cleanText(body.sport), source: cleanText(body.source),
    }).finally(() => running.delete(email));
    running.set(email, job);
  }

  try {
    // "no_change" covers both "already on the list" and "opted out before", so this
    // endpoint can't be used to look up whether a given address unsubscribed.
    return res.status(200).json({ ok: true, result: await job });
  } catch (e) {
    // Log the step and status only: no token, no address.
    console.error("subscribe: failed:", e && (e.name === "Error" ? e.message : e.name));
    return res.status(200).json({ ok: false, error: "sender" });
  }
};
