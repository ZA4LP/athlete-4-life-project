// POST /api/stripe-webhook: Stripe tells us about payments here. This is the only thing that
// starts fulfillment; visiting the confirmation page never does.
// In Stripe, send checkout.session.completed and checkout.session.async_payment_succeeded
// to this address as snapshot events.
import crypto from "node:crypto";
import offers from "./_lib/offers.js";
import orders from "./_lib/orders.js";

const TOLERANCE_S = 300;
const EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export function validSignature(raw, header, secret, now = Date.now() / 1000) {
  const parts = String(header || "").split(",").map((p) => p.trim().split("="));
  const t = (parts.find(([k]) => k === "t") || [])[1];
  if (!secret || !/^\d+$/.test(t || "") || Math.abs(now - Number(t)) > TOLERANCE_S) return false;
  const expected = crypto.createHmac("sha256", secret).update(t + "." + raw, "utf8").digest();
  return parts.some(([k, v]) => {
    if (k !== "v1" || !/^[0-9a-f]{64}$/.test(v || "")) return false;
    return crypto.timingSafeEqual(Buffer.from(v, "hex"), expected);
  });
}

export async function POST(request) {
  const secret = offers.env("STRIPE_WEBHOOK_SECRET");
  if (!secret || !offers.stripeKey()) return reply(503, { ok: false, error: "closed" });

  const raw = await request.text();
  if (!validSignature(raw, request.headers.get("stripe-signature"), secret)) return reply(400, { ok: false, error: "signature" });

  let event;
  try { event = JSON.parse(raw); } catch (e) { return reply(400, { ok: false, error: "json" }); }
  if (!EVENTS.includes(event.type) || event.livemode !== offers.isLiveKey()) return reply(200, { ok: true, result: "ignored" });

  try {
    const result = await orders.fulfillOrder(event.data && event.data.object && event.data.object.id);
    return reply(200, { ok: true, result });
  } catch (e) {
    // Status only, no personal details. A 500 makes Stripe try again later.
    console.error("stripe-webhook:", e.message);
    return reply(500, { ok: false });
  }
}
