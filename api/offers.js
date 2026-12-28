// GET /api/offers: what the site may show right now. Prices and switches come from the
// environment, so a price set only for Preview can never appear on the live site.
const { PRODUCTS, CREDIT_OFFER, env, displayPrice, missingFor, isProduction } = require("./_lib/offers.js");

module.exports = function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false });
  }
  const products = {};
  for (const id of Object.keys(PRODUCTS)) {
    if (PRODUCTS[id].tier) continue; // coaching checkout opens only from an enrollment link
    products[id] = { price: displayPrice(id), checkout: PRODUCTS[id].access === "public" && missingFor(id).length === 0 };
  }
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
  return res.status(200).json({
    ok: true, preview: !isProduction(), products,
    credit: env("CREDIT_OFFER_ENABLED") === "true" ? CREDIT_OFFER.text : null,
  });
};
