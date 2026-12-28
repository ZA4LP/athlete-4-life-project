// POST /api/checkout { product, code? }: where to send a buyer to pay.
// The browser only names a product. Coaching also needs a valid enrollment code for that rate.
const { PRODUCTS, checkoutUrl, readCode, spotOpen, missingFor } = require("./_lib/offers.js");

module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false });
  }
  if (!req.headers.host || req.headers.origin !== "https://" + req.headers.host) {
    return res.status(403).json({ ok: false, error: "origin" });
  }

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body) || {}; } catch (e) { body = {}; }
  }
  const product = Object.prototype.hasOwnProperty.call(PRODUCTS, body.product) ? PRODUCTS[body.product] : null;
  if (!product || product.access === "private") return res.status(400).json({ ok: false, error: "product" });
  if (product.access === "enroll") {
    const who = readCode(body.code);
    if (!who || who.tier !== product.tier || !spotOpen(who)) return res.status(403).json({ ok: false, error: "code" });
  }
  if (missingFor(body.product).length) return res.status(503).json({ ok: false, error: "closed" });

  // Stripe stores the reference with the payment, and fulfillment checks it again.
  const ref = product.access === "enroll" ? "?client_reference_id=" + body.code : "";
  return res.status(200).json({ ok: true, url: checkoutUrl(body.product) + ref });
};
