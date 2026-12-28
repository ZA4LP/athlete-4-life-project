// GET /api/order-status?session_id=...: what the confirmation page may show.
// Asks Stripe every time. Private booking links are returned only for a paid order.
// ?sample=online_test shows the page layout on previews, without any private link.
const { PRODUCTS, httpsUrl, isProduction, stripeKey } = require("./_lib/offers.js");
const { lookupOrder } = require("./_lib/orders.js");

const publicPart = (id) => ({ name: PRODUCTS[id].name, steps: PRODUCTS[id].steps, bookingLabel: PRODUCTS[id].bookingLabel });

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ state: "unknown" });
  }
  const { session_id: sessionId, sample } = req.query || {};
  if (sample && !isProduction() && Object.prototype.hasOwnProperty.call(PRODUCTS, sample)) {
    return res.status(200).json(Object.assign({ state: "sample" }, publicPart(sample)));
  }
  if (typeof sessionId !== "string" || !stripeKey()) return res.status(200).json({ state: "unknown" });
  try {
    const order = await lookupOrder(sessionId);
    if (order && order.pending) return res.status(200).json({ state: "pending" });
    if (!order || !order.paid) return res.status(200).json({ state: "unknown" });
    if (order.review) return res.status(200).json({ state: "review", sandbox: order.sandbox });
    return res.status(200).json(Object.assign({ state: "paid" }, publicPart(order.product), {
      intakeUrl: httpsUrl("INTAKE_FORM_URL"),
      bookingUrl: httpsUrl(PRODUCTS[order.product].bookingUrl),
      emailed: order.emailed, sandbox: order.sandbox,
    }));
  } catch (e) {
    console.error("order-status:", e.message);
    return res.status(502).json({ state: "error" });
  }
};
