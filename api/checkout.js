// POST /api/checkout { product }: opens a Stripe Checkout for a self-serve product.
// Closed unless every setting in api/_lib/offers.js is in place. The browser only names a
// product; the price always comes from the server.
const { PRODUCTS, displayPrice, stripePrices, missingFor, siteUrl } = require("./_lib/offers.js");
const { stripe } = require("./_lib/orders.js");

module.exports = async function handler(req, res) {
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
  const id = Object.prototype.hasOwnProperty.call(PRODUCTS, body.product) ? body.product : null;
  if (!id || !PRODUCTS[id].selfServe) return res.status(400).json({ ok: false, error: "product" });
  if (missingFor(id).length) return res.status(503).json({ ok: false, error: "closed" });

  try {
    const price = stripePrices(id)[0];
    // Never charge an amount that differs from the one on the page.
    const p = await stripe("GET", "/prices/" + price);
    if (!p.ok) throw new Error("price lookup " + p.status);
    if (!p.data.active || p.data.type !== "one_time" || p.data.currency !== "usd" || p.data.unit_amount !== displayPrice(id) * 100) {
      throw new Error("Stripe price does not match the price shown on the site");
    }
    const s = await stripe("POST", "/checkout/sessions", {
      params: {
        mode: PRODUCTS[id].mode,
        "line_items[0][price]": price,
        "line_items[0][quantity]": "1",
        customer_creation: "always",
        "metadata[a4l_product]": id,
        success_url: siteUrl() + "/purchase/confirmed/?session_id={CHECKOUT_SESSION_ID}",
        cancel_url: siteUrl() + "/purchase/cancelled/",
      },
    });
    if (!s.ok || !/^https:\/\//.test(s.data.url || "")) throw new Error("session " + s.status);
    return res.status(200).json({ ok: true, url: s.data.url });
  } catch (e) {
    console.error("checkout:", e.message);
    return res.status(502).json({ ok: false, error: "stripe" });
  }
};
