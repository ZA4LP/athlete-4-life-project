// POST /api/enrollment { code }: the payment options a signed enrollment link unlocks.
// The code, not the page address, decides which rate someone sees.
const { PRODUCTS, readCode, missingFor, isProduction } = require("./_lib/offers.js");
const { spotFree } = require("./_lib/orders.js");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ state: "invalid" });
  }
  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body) || {}; } catch (e) { body = {}; }
  }
  const who = readCode(body.code);
  if (!who) return res.status(200).json({ state: "invalid" });
  try {
    if (!(await spotFree(who))) return res.status(200).json({ state: "used" });
  } catch (e) {
    console.error("enrollment:", e.message);
    return res.status(502).json({ state: "error" });
  }
  const plans = Object.keys(PRODUCTS).filter((id) => PRODUCTS[id].tier === who.tier).map((id) => {
    const { price, mode, firstTotal } = PRODUCTS[id];
    return { id, price, recurring: mode === "subscription", firstTotal: firstTotal || price, open: missingFor(id).length === 0 };
  });
  return res.status(200).json({ state: "ok", tier: who.tier, sandbox: !isProduction(), plans });
};
