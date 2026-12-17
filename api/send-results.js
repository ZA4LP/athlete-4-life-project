// Vercel serverless function: emails an Athlete Score quiz taker their results
// with Sender.net's transactional "Athlete Score Results" template.
//
// What it does: sends ONE transactional email (score, limiter, Comeback Guide PDF)
// to the address the person typed on /score/. It does not create subscribers,
// add anyone to a group, or start any automation.
//
// Setup (Vercel > Project > Settings > Environment Variables), then redeploy:
//   SENDER_API_TOKEN        Sender.net API token (required; never put it in code)
//   SENDER_RESULTS_TEMPLATE optional, transactional campaign ID (default bWWwZQ)
//   SENDER_ALLOWED_TO       optional, comma-separated addresses. When set, only
//                           these addresses get an email (use on Preview for tests).
// With no token set, this sends nothing and returns { ok:false, skipped }, so the
// quiz and the Web3Forms lead email keep working.

const DEFAULT_TEMPLATE = "bWWwZQ";
const GUIDE_URL = "https://www.athlete4lifeproject.com/guides/Athlete-4-Life-Comeback-Guide.pdf";
const GUIDE_FILENAME = "Athlete-4-Life-Comeback-Guide.pdf";
const LIMITERS = ["Speed & Agility", "Power", "Strength", "Conditioning", "Movement Capacity"];
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[A-Za-z]{2,}$/;
const ORIGIN_RE = /^https:\/\/(www\.)?athlete4lifeproject\.com$|^https:\/\/[a-z0-9-]+\.vercel\.app$/;

// Light per-instance rate limit: an address or IP gets at most 3 sends per 10 minutes.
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

// First names only: letters (any language), spaces, hyphens, apostrophes, periods.
// Anything else (links, symbols) is dropped so the field can't carry spam.
function cleanName(v) {
  const s = String(v == null ? "" : v)
    .normalize("NFC")
    .replace(/[^\p{L}\p{M} '.\-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return s || "there";
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false });
  }

  const origin = req.headers.origin || "";
  if (!ORIGIN_RE.test(origin)) return res.status(403).json({ ok: false, error: "origin" });

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  if (body.botcheck) return res.status(200).json({ ok: true });

  const email = String(body.email || "").trim().toLowerCase().slice(0, 254);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "email" });

  const score = parseInt(body.score, 10);
  if (!(score >= 0 && score <= 100)) return res.status(400).json({ ok: false, error: "score" });

  const limiter = String(body.limiter || "");
  if (LIMITERS.indexOf(limiter) === -1) return res.status(400).json({ ok: false, error: "limiter" });

  const token = process.env.SENDER_API_TOKEN;
  if (!token) return res.status(200).json({ ok: false, skipped: "not configured" });

  const allowed = (process.env.SENDER_ALLOWED_TO || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && allowed.indexOf(email) === -1) {
    return res.status(200).json({ ok: false, skipped: "not on test list" });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  if (limited("e:" + email) || (ip && limited("i:" + ip))) {
    return res.status(429).json({ ok: false, error: "rate" });
  }

  const name = cleanName(body.name);
  const template = (process.env.SENDER_RESULTS_TEMPLATE || DEFAULT_TEMPLATE).replace(/[^A-Za-z0-9]/g, "");

  try {
    const r = await fetch("https://api.sender.net/v2/message/" + template + "/send", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        to: { email: email, name: name === "there" ? "" : name },
        variables: { firstname: name, athlete_score: String(score), primary_limiter: limiter },
        attachments: { [GUIDE_FILENAME]: GUIDE_URL },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      // Log status only: no token, no address.
      console.error("send-results: Sender returned", r.status);
      return res.status(200).json({ ok: false, error: "sender " + r.status });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("send-results: request failed", e && e.name);
    return res.status(200).json({ ok: false, error: "network" });
  }
};
