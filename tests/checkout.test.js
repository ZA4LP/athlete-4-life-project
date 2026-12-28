// Checkout, webhook and confirmation page rules, against a fake Stripe and a fake Sender.
// Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const offersApi = require("../api/offers.js");
const checkout = require("../api/checkout.js");
const orderStatus = require("../api/order-status.js");

const SID = "cs_test_abcdefghij1234567890";
const BASE = {
  VERCEL_ENV: "preview", VERCEL_URL: "preview.example.com", CHECKOUT_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_PRICE_ONLINE_TEST: "price_online", STRIPE_PRICE_INPERSON_TEST: "price_inperson", STRIPE_PRICE_COACHING: "price_coach1,price_coach2",
  PRICE_ONLINE_TEST: "12", PRICE_INPERSON_TEST: "34",
  INTAKE_FORM_URL: "https://forms.example.com/intake", CAL_ONBOARDING_URL: "https://cal.example.com/private", CAL_INPERSON_URL: "https://cal.example.com/private2",
  SENDER_API_TOKEN: "tok", SENDER_PURCHASE_TEMPLATE: "abc123",
};
const KEYS = [...Object.keys(BASE), "CREDIT_OFFER_ENABLED", "STRIPE_LIVE_APPROVED", "SENDER_ALLOWED_TO"];
function setEnv(extra = {}) {
  KEYS.forEach((k) => delete process.env[k]);
  Object.entries({ ...BASE, ...extra }).forEach(([k, v]) => { if (v !== null) process.env[k] = v; });
}

function world({ price = "price_online", amount = 1200, mode = "payment", session = {}, charge = {}, email = 200 } = {}) {
  const w = { emails: [], posts: [], metadata: {}, seen: new Map(), emailStatus: email };
  const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });
  global.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    if (u.host === "api.sender.net") {
      w.emails.push(JSON.parse(opt.body));
      if (w.emailStatus === "timeout") throw new Error("timeout");
      return json(w.emailStatus, {});
    }
    assert.equal(u.host, "api.stripe.com");
    const path = u.pathname.replace("/v1", "");
    if (opt.method === "GET" && path.startsWith("/prices/")) return json(200, { active: true, type: "one_time", currency: "usd", unit_amount: amount });
    if (opt.method === "GET") {
      const holder = { id: mode === "payment" ? "pi_1" : "sub_1", metadata: { ...w.metadata }, status: "active", latest_charge: { refunded: false, disputed: false, ...charge } };
      return json(200, {
        id: SID, livemode: false, mode, status: "complete", payment_status: "paid",
        line_items: { data: [{ quantity: 1, price: { id: price } }] },
        customer_details: { email: "buyer@example.com", name: "Pat Buyer" },
        payment_intent: mode === "payment" ? holder : null, subscription: mode === "payment" ? null : holder, ...session,
      });
    }
    const p = Object.fromEntries(new URLSearchParams(opt.body));
    w.posts.push({ path, p });
    if (path === "/checkout/sessions") return json(200, { url: "https://checkout.stripe.com/x" });
    const key = opt.headers["Idempotency-Key"];
    if (key && w.seen.has(key)) return json(200, {}, { "Idempotent-Replayed": "true" });
    if (key) w.seen.set(key, true);
    Object.entries(p).forEach(([k, v]) => { const n = k.slice(9, -1); if (v) w.metadata[n] = v; else delete w.metadata[n]; });
    return json(200, {});
  };
  return w;
}

async function call(handler, req) {
  const out = { headers: {} };
  const res = { setHeader(k, v) { out.headers[k] = v; }, status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; } };
  await handler({ headers: {}, query: {}, ...req }, res);
  return out;
}
const buy = (product = "online_test", origin = "https://preview.example.com") =>
  call(checkout, { method: "POST", headers: { host: "preview.example.com", origin }, body: { product } });
const status = (query) => call(orderStatus, { method: "GET", query });

const sign = (raw, t = Math.floor(Date.now() / 1000), secret = "whsec_x") =>
  `t=${t},v1=${crypto.createHmac("sha256", secret).update(t + "." + raw).digest("hex")}`;
async function hook({ sig, type = "checkout.session.completed", livemode = false } = {}) {
  const { POST } = await import("../api/stripe-webhook.mjs");
  const raw = JSON.stringify({ type, livemode, data: { object: { id: SID } } });
  const r = await POST(new Request("https://x.example/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": sig === undefined ? sign(raw) : sig } }));
  return { status: r.status, body: await r.json() };
}

test.beforeEach(() => { setEnv(); console.error = () => {}; });

test("with no settings: no price, no credit offer, checkout and webhook closed", async () => {
  setEnv(Object.fromEntries(Object.keys(BASE).map((k) => [k, null])));
  world();
  const o = (await call(offersApi, { method: "GET" })).body;
  assert.deepEqual(o.products, { online_test: { price: null, checkout: false }, inperson_test: { price: null, checkout: false } });
  assert.equal(o.credit, null);
  assert.equal((await buy()).status, 503);
  assert.equal((await hook()).status, 503);
  assert.equal((await status({ session_id: SID })).body.state, "unknown");
});

test("checkout stays closed when any single setting is missing", async () => {
  for (const k of ["CHECKOUT_ENABLED", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_ONLINE_TEST", "PRICE_ONLINE_TEST", "INTAKE_FORM_URL", "CAL_ONBOARDING_URL", "SENDER_API_TOKEN", "SENDER_PURCHASE_TEMPLATE"]) {
    setEnv({ [k]: null }); const w = world();
    assert.equal((await buy()).status, 503, k);
    assert.equal(w.posts.length, 0, k);
  }
});

test("a live key is refused on previews and until approved; a test key is refused in production", async () => {
  for (const extra of [
    { STRIPE_SECRET_KEY: "sk_live_x" },
    { STRIPE_SECRET_KEY: "sk_live_x", STRIPE_LIVE_APPROVED: "true" },
    { STRIPE_SECRET_KEY: "sk_live_x", VERCEL_ENV: "production" },
    { VERCEL_ENV: "production" },
  ]) { setEnv(extra); world(); assert.equal((await buy()).status, 503); }
});

test("checkout opens for the online test only, at the price shown on the site", async () => {
  let w = world();
  const ok = await buy();
  assert.equal(ok.status, 200);
  assert.equal(w.posts[0].p["line_items[0][price]"], "price_online");
  assert.equal(w.posts[0].p.success_url, "https://preview.example.com/purchase/confirmed/?session_id={CHECKOUT_SESSION_ID}");
  for (const p of ["inperson_test", "coaching", "nope", "__proto__"]) assert.equal((await buy(p)).status, 400, p);
  assert.equal((await buy("online_test", "https://evil.example")).status, 403);
  w = world({ amount: 1300 });
  assert.equal((await buy()).status, 502);
  assert.equal(w.posts.length, 0);
});

test("webhook refuses bad, old and missing signatures", async () => {
  const w = world();
  const raw = JSON.stringify({ type: "checkout.session.completed", livemode: false, data: { object: { id: SID } } });
  for (const sig of ["", "t=1,v1=zz", sign(raw, Math.floor(Date.now() / 1000) - 600), sign(raw, undefined, "whsec_other")]) {
    assert.equal((await hook({ sig })).status, 400);
  }
  assert.equal(w.emails.length, 0);
});

test("a paid order sends one email, however often Stripe repeats the event", async () => {
  const w = world();
  assert.equal((await hook()).body.result, "sent");
  assert.equal((await hook()).body.result, "already");
  assert.equal((await hook({ type: "checkout.session.async_payment_succeeded" })).body.result, "already");
  assert.equal(w.emails.length, 1);
  assert.equal(w.emails[0].to.email, "buyer@example.com");
  assert.ok(!JSON.stringify(w.emails).includes("cal.example.com"));
});

test("simultaneous deliveries send one email", async () => {
  const w = world();
  const r = await Promise.all([hook(), hook(), hook()]);
  assert.equal(w.emails.length, 1);
  assert.equal(r.filter((x) => x.body.result === "sent").length, 1);
});

test("a refused email is retried; an unclear one is never sent twice", async () => {
  let w = world({ email: 422 });
  assert.equal((await hook()).status, 500);
  w.emailStatus = 200;
  assert.equal((await hook()).body.result, "sent");
  assert.equal(w.emails.length, 2);
  w = world({ email: "timeout" });
  assert.equal((await hook()).status, 500);
  w.emailStatus = 200;
  assert.equal((await hook()).status, 500);
  assert.equal(w.emails.length, 1);
});

test("unpaid, refunded, disputed, foreign or wrong-mode orders are never fulfilled or shown links", async () => {
  for (const o of [
    { session: { payment_status: "unpaid" } }, { session: { status: "open" } }, { session: { livemode: true } },
    { charge: { refunded: true } }, { charge: { disputed: true } }, { price: "price_other" }, { price: "price_coach1" },
  ]) {
    const w = world(o);
    await hook();
    assert.equal(w.emails.length, 0, JSON.stringify(o));
    const s = await status({ session_id: SID });
    assert.ok(!JSON.stringify(s.body).includes("example.com"), JSON.stringify(o));
  }
});

test("private links appear only for a verified payment, and opening the page fulfills nothing", async () => {
  const w = world();
  const s = await status({ session_id: SID });
  assert.equal(s.body.state, "paid");
  assert.equal(s.body.bookingUrl, BASE.CAL_ONBOARDING_URL);
  assert.equal(s.headers["Cache-Control"], "no-store");
  assert.equal(w.emails.length + w.posts.length, 0);
  assert.equal((await status({ session_id: "../prices" })).body.state, "unknown");
});

test("a coaching subscription is recognized and fulfilled once", async () => {
  const w = world({ price: "price_coach2", mode: "subscription" });
  assert.equal((await hook()).body.result, "sent");
  assert.equal((await hook()).body.result, "already");
  assert.equal(w.emails.length, 1);
  assert.equal(w.emails[0].variables.package_name, "Online Coaching");
});

test("the sample layout has no links and does not exist in production", async () => {
  world();
  const s = (await status({ sample: "online_test" })).body;
  assert.equal(s.state, "sample");
  assert.ok(!JSON.stringify(s).includes("example.com"));
  setEnv({ VERCEL_ENV: "production" });
  assert.equal((await status({ sample: "online_test" })).body.state, "unknown");
});
