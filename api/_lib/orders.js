// Verified Stripe orders: look one up, and fulfill it once.
const { PRODUCTS, env, productForLink, priceMatches, readCode, spotOpen, stripeKey, isLiveKey, siteUrl } = require("./offers.js");

const API = "https://api.stripe.com/v1";
const SESSION_RE = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

async function stripe(method, path, { params, idempotencyKey } = {}) {
  const key = stripeKey();
  if (!key) throw new Error("stripe not configured");
  const headers = { Authorization: "Bearer " + key };
  if (params) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(API + path, {
    method, headers,
    body: params ? new URLSearchParams(params).toString() : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const data = await r.json().catch(() => null);
  return { ok: r.ok && !!data, status: r.status, data, replayed: r.headers.get("idempotent-replayed") === "true" };
}

// Every item of a Stripe list, page by page.
async function stripeList(path) {
  const all = [];
  for (let after = "", more = true; more;) {
    const r = await stripe("GET", path + "&limit=100" + after);
    if (!r.ok) throw new Error("list " + r.status);
    all.push(...r.data.data);
    more = r.data.has_more === true && r.data.data.length > 0;
    if (more) after = "&starting_after=" + r.data.data[r.data.data.length - 1].id;
  }
  return all;
}

const isReversed = (s) => {
  const charge = s.payment_intent && s.payment_intent.latest_charge;
  return !!charge && (charge.refunded === true || charge.disputed === true);
};

// Founding spots. Stripe is the record of who holds one: the first completed checkout that
// carries a spot's enrollment code has it for good, even if that athlete later cancels,
// because athletes who return pay the current price. A refunded payment frees the spot.
// To free one by hand (a test, or a refunded subscription), add the metadata
// a4l_spot = released to the payment or subscription in Stripe.
// Returns the IDs of the checkouts holding this spot. Throws when Stripe can't answer.
async function spotHolders(number) {
  const sessions = await stripeList("/checkout/sessions?status=complete&expand[]=data.payment_intent.latest_charge&expand[]=data.subscription");
  return sessions.filter((s) => {
    const who = readCode(s.client_reference_id);
    const holder = s.subscription || s.payment_intent;
    const released = !!holder && !!holder.metadata && holder.metadata.a4l_spot === "released";
    return !!who && who.tier === "founding" && who.number === number && !isReversed(s) && !released;
  }).map((s) => s.id);
}
// Can this enrollment code still be used to pay? Before a Stripe key exists (previews only,
// the live site stays closed without one), only the hand-kept list applies.
async function spotFree(who) {
  if (!spotOpen(who)) return false;
  if (who.tier !== "founding" || !stripeKey()) return true;
  return (await spotHolders(who.number)).length === 0;
}

// Asks Stripe about a checkout. "paid" is true only when Stripe says so, in the right mode,
// for exactly one of our products, and the money has not been refunded.
async function lookupOrder(sessionId) {
  if (!SESSION_RE.test(sessionId || "")) return null;
  const q = "?expand[]=line_items&expand[]=payment_link&expand[]=payment_intent.latest_charge&expand[]=subscription";
  const r = await stripe("GET", "/checkout/sessions/" + sessionId + q);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("session lookup " + r.status);
  const s = r.data;
  if (s.livemode !== isLiveKey()) return null;

  const items = (s.line_items && s.line_items.data) || [];
  const product = s.payment_link && items.length === 1 && items[0].quantity === 1 ? productForLink(s.payment_link.url) : null;
  if (!product || s.mode !== PRODUCTS[product].mode) return null; // someone else's checkout, or not ours

  // The record that carries fulfillment status: the payment, or the subscription for coaching.
  const holder = PRODUCTS[product].mode === "subscription"
    ? s.subscription && { path: "/subscriptions/" + s.subscription.id, metadata: s.subscription.metadata || {} }
    : s.payment_intent && { path: "/payment_intents/" + s.payment_intent.id, metadata: s.payment_intent.metadata || {} };
  const ended = !!s.subscription && !["active", "trialing"].includes(s.subscription.status);
  const settled = s.status === "complete" && s.payment_status === "paid";

  const paid = settled && !!holder && !isReversed(s) && !ended;

  // What waits for Zac: a charge that doesn't match the site, coaching paid without an
  // enrollment link for that rate, and a second payment on a founding spot. Two people paying
  // for one spot at the same moment are both held, so no spot is ever handed out twice.
  const { tier } = PRODUCTS[product];
  const who = tier ? readCode(s.client_reference_id) : null;
  let review = "";
  if (!priceMatches(product, items[0].price)) review = "price does not match the site";
  else if (tier && (!who || who.tier !== tier)) review = "no matching enrollment link";
  else if (paid && tier === "founding" && !holder.metadata.a4l_product
    && (await spotHolders(who.number)).some((id) => id !== s.id)) review = "founding spot already used";

  return {
    id: s.id, product, holder, review, paid, sandbox: !s.livemode,
    emailed: !!holder && holder.metadata.a4l_fulfillment === "sent",
    pending: s.status === "complete" && s.payment_status === "unpaid",
    email: (s.customer_details && s.customer_details.email) || "",
    name: (s.customer_details && s.customer_details.name) || "",
  };
}

// One transactional email with a link to the confirmation page, which re-checks the payment
// before showing any booking link. No group, no automation, no marketing.
// Previews send only to the SENDER_ALLOWED_TO test addresses.
function mayEmail(order) {
  const allowed = env("SENDER_ALLOWED_TO").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !allowed.length || allowed.includes(order.email.toLowerCase());
}
// "sent", "failed" (Sender refused it, safe to try again) or "unknown" (it may have gone out).
async function sendPurchaseEmail(order) {
  const token = env("SENDER_API_TOKEN");
  const template = env("SENDER_PURCHASE_TEMPLATE").replace(/[^A-Za-z0-9]/g, "");
  if (!token || !template || !order.email) return "failed";
  const firstname = order.name.trim().split(/\s+/)[0].replace(/[^\p{L}\p{M}'.\-]/gu, "").slice(0, 40) || "there";
  try {
    const r = await fetch("https://api.sender.net/v2/message/" + template + "/send", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        to: { email: order.email, name: firstname === "there" ? "" : firstname },
        variables: {
          firstname, package_name: PRODUCTS[order.product].name,
          next_steps_url: siteUrl() + "/purchase/confirmed/?session_id=" + order.id,
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return "sent";
    return r.status < 500 ? "failed" : "unknown";
  } catch (e) {
    return "unknown";
  }
}

// Fulfills a paid order once, even if Stripe delivers the same event twice or at the same time.
//
// The state is kept on the Stripe payment itself (metadata a4l_fulfillment):
//   (empty) -> claimed -> sent
// Claiming uses a Stripe idempotency key, so when two deliveries race, Stripe performs the
// first claim and answers the second as a replay or a conflict; only the first sends the email.
// If Sender clearly refused the email, the claim is released for the next retry. If it is
// unclear whether the email went out, the claim stays, so nothing is sent twice: Stripe
// shows the event as failing and Zac checks by hand.
//
// Returns "sent", "already", "needs_review", "not_test_address", "not_paid" or "not_ours". Throws when Stripe should retry.
async function fulfillOrder(sessionId) {
  const order = await lookupOrder(sessionId);
  if (!order) return "not_ours";
  if (!order.paid) return "not_paid";
  if (order.review) {
    console.warn("stripe-webhook: payment held, check it in Stripe: " + order.review);
    return "needs_review";
  }
  if (!mayEmail(order)) return "not_test_address";

  const meta = order.holder.metadata;
  if (meta.a4l_fulfillment === "sent") return "already";
  if (meta.a4l_fulfillment === "claimed") throw new Error("claimed, not confirmed sent");

  const attempt = /^\d+$/.test(meta.a4l_attempt || "") ? Number(meta.a4l_attempt) : 0;
  const claim = await stripe("POST", order.holder.path, {
    params: { "metadata[a4l_fulfillment]": "claimed", "metadata[a4l_product]": order.product },
    idempotencyKey: "a4l-claim-" + order.id + "-" + attempt,
  });
  if (!claim.ok) throw new Error("claim " + claim.status);
  if (claim.replayed) throw new Error("claimed by another delivery");

  const result = await sendPurchaseEmail(order);
  if (result === "unknown") throw new Error("email not confirmed, check Sender by hand");
  const saved = await stripe("POST", order.holder.path, {
    params: result === "sent"
      ? { "metadata[a4l_fulfillment]": "sent" }
      : { "metadata[a4l_fulfillment]": "", "metadata[a4l_attempt]": String(attempt + 1) },
  });
  if (result === "failed") throw new Error("email refused");
  if (!saved.ok) throw new Error("email sent, status not saved " + saved.status);
  return "sent";
}

module.exports = { stripe, stripeList, spotFree, lookupOrder, fulfillOrder, SESSION_RE };
