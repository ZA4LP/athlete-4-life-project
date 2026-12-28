// Checkout, webhook and confirmation page rules, against a fake Stripe and a fake Sender.
// Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const offersApi = require("../api/offers.js");
const checkout = require("../api/checkout.js");
const orderStatus = require("../api/order-status.js");
const enrollment = require("../api/enrollment.js");
const sandbox = require("../api/sandbox.js");
const { makeCode, PRODUCTS } = require("../api/_lib/offers.js");

const SID = "cs_test_abcdefghij1234567890";
const BASE = {
  VERCEL_ENV: "preview", VERCEL_URL: "deploy.example.com", VERCEL_BRANCH_URL: "preview.example.com", CHECKOUT_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x",
  ...Object.fromEntries(["ONLINE_TEST", "INPERSON_TEST", "FOUNDING_4WEEK", "FOUNDING_FULL", "STANDARD_4WEEK", "STANDARD_FULL"].map((k) => ["CHECKOUT_URL_" + k, "https://buy.stripe.com/test_" + k.replace(/_/g, "")])),
  ENROLL_SECRET: "test-secret-that-is-long-enough-000000", FOUNDING_OPEN_SPOTS: "1,3",
  PRICE_ONLINE_TEST: "12", PRICE_INPERSON_TEST: "34",
  INTAKE_FORM_URL: "https://forms.example.com/intake", CAL_ONBOARDING_URL: "https://cal.example.com/private", CAL_INPERSON_URL: "https://cal.example.com/private2",
  SENDER_API_TOKEN: "tok", SENDER_PURCHASE_TEMPLATE: "abc123",
};
const KEYS = [...Object.keys(BASE), "CREDIT_OFFER_ENABLED", "STRIPE_LIVE_APPROVED", "SENDER_ALLOWED_TO"];
function setEnv(extra = {}) {
  KEYS.forEach((k) => delete process.env[k]);
  Object.entries({ ...BASE, ...extra }).forEach(([k, v]) => { if (v !== null) process.env[k] = v; });
}

const PRICES = { ONLINE_TEST: 12, INPERSON_TEST: 34, FOUNDING_4WEEK: 225, FOUNDING_FULL: 828, STANDARD_4WEEK: 299, STANDARD_FULL: 1100 };
const stripePrice = (key, extra) => ({ currency: "usd", unit_amount: PRICES[key] * 100, recurring: /4WEEK/.test(key) ? { interval: "week", interval_count: 4 } : null, ...extra });
// Another completed checkout in the same Stripe account.
const other = (code, { id = "cs_test_other", refunded = false, metadata = {} } = {}) =>
  ({ id, client_reference_id: code, payment_intent: { id: "pi_2", metadata, latest_charge: { refunded } }, subscription: null });

function world({ link = "ONLINE_TEST", price = {}, mode = /4WEEK/.test(link) ? "subscription" : "payment", session = {}, charge = {}, email = 200, others = [], listStatus = 200 } = {}) {
  const w = { emails: [], posts: [], metadata: {}, seen: new Map(), emailStatus: email, others, redirects: {} };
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
    if (opt.method === "GET" && path === "/payment_links") {
      return json(200, { has_more: false, data: Object.keys(PRICES).map((k) => ({
        id: "plink_" + k, url: "https://buy.stripe.com/test_" + k.replace(/_/g, ""), line_items: { data: [{ price: stripePrice(k) }] },
        after_completion: w.redirects["plink_" + k] ? { type: "redirect", redirect: { url: w.redirects["plink_" + k] } } : { type: "hosted_confirmation" },
      })) });
    }
    if (opt.method === "GET" && path === "/checkout/sessions") { // one per page, to exercise paging
      if (listStatus !== 200) return json(listStatus, {});
      const self = { id: SID, client_reference_id: null, payment_intent: { id: "pi_1", metadata: { ...w.metadata }, latest_charge: {} }, ...session };
      const all = [...w.others, ...(w.unpaid ? [] : [self])];
      const at = u.searchParams.get("starting_after") ? all.findIndex((x) => x.id === u.searchParams.get("starting_after")) + 1 : 0;
      return json(200, { data: all.slice(at, at + 1), has_more: at + 1 < all.length });
    }
    if (opt.method === "GET") {
      const holder = { id: mode === "payment" ? "pi_1" : "sub_1", metadata: { ...w.metadata }, status: "active", latest_charge: { refunded: false, disputed: false, ...charge } };
      return json(200, {
        id: SID, livemode: false, mode, status: "complete", payment_status: "paid",
        payment_link: { id: "plink", url: "https://buy.stripe.com/test_" + link.replace(/_/g, "") },
        line_items: { data: [{ quantity: 1, price: stripePrice(link, price) }] },
        customer_details: { email: "buyer@example.com", name: "Pat Buyer" },
        payment_intent: mode === "payment" ? holder : null, subscription: mode === "payment" ? null : holder, ...session,
      });
    }
    const p = Object.fromEntries(new URLSearchParams(opt.body));
    w.posts.push({ path, p });
    if (path.startsWith("/payment_links/")) { w.redirects[path.split("/")[2]] = p["after_completion[redirect][url]"]; return json(200, {}); }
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
  const res = { setHeader(k, v) { out.headers[k] = v; }, status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; }, send(b) { out.body = b; return res; } };
  await handler({ headers: {}, query: {}, ...req }, res);
  return out;
}
const buy = (product = "online_test", { origin = "https://preview.example.com", code } = {}) =>
  call(checkout, { method: "POST", headers: { host: "preview.example.com", origin }, body: { product, code } });
const enroll = async (code) => (await call(enrollment, { method: "POST", body: { code } })).body;
const live = (extra) => ({
  VERCEL_ENV: "production", STRIPE_LIVE_APPROVED: "true", STRIPE_SECRET_KEY: "sk_live_x",
  ...Object.fromEntries(Object.keys(BASE).filter((k) => k.startsWith("CHECKOUT_URL_")).map((k) => [k, BASE[k].replace("test_", "")])), ...extra,
});
const status = (query) => call(orderStatus, { method: "GET", query });

const sign = (raw, t = Math.floor(Date.now() / 1000), secret = "whsec_x") =>
  `t=${t},v1=${crypto.createHmac("sha256", secret).update(t + "." + raw).digest("hex")}`;
async function hook({ sig, type = "checkout.session.completed", livemode = false } = {}) {
  const { POST } = await import("../api/stripe-webhook.mjs");
  const raw = JSON.stringify({ type, livemode, data: { object: { id: SID } } });
  const r = await POST(new Request("https://x.example/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": sig === undefined ? sign(raw) : sig } }));
  return { status: r.status, body: await r.json() };
}

test.beforeEach(() => { setEnv(); console.error = () => {}; console.warn = () => {}; });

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

test("preview checkout needs its switch, link and price; production also needs all of fulfillment", async () => {
  const opens = ["CHECKOUT_ENABLED", "CHECKOUT_URL_ONLINE_TEST", "PRICE_ONLINE_TEST"];
  const fulfills = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "INTAKE_FORM_URL", "CAL_ONBOARDING_URL", "SENDER_API_TOKEN", "SENDER_PURCHASE_TEMPLATE"];
  for (const k of opens) { setEnv({ [k]: null }); assert.equal((await buy()).status, 503, k); }
  for (const k of fulfills) { setEnv({ [k]: null }); assert.equal((await buy()).status, 200, k); }
  setEnv(live());
  assert.equal((await buy()).body.url, "https://buy.stripe.com/ONLINETEST");
  for (const k of [...opens, ...fulfills]) { setEnv(live({ [k]: null })); assert.equal((await buy()).status, 503, k); }
});

test("sandbox links never open in production, and live links only open there once approved", async () => {
  const testUrl = BASE.CHECKOUT_URL_ONLINE_TEST;
  for (const env of [
    live({ CHECKOUT_URL_ONLINE_TEST: testUrl }), live({ STRIPE_LIVE_APPROVED: null }), live({ STRIPE_SECRET_KEY: "sk_test_x" }),
    { CHECKOUT_URL_ONLINE_TEST: "https://buy.stripe.com/abc" }, { CHECKOUT_URL_ONLINE_TEST: "https://evil.example/test_abc" },
  ]) { setEnv(env); assert.equal((await buy()).status, 503, JSON.stringify(env)); }
});

test("only the online test is for sale without an enrollment code", async () => {
  assert.equal((await buy()).body.url, BASE.CHECKOUT_URL_ONLINE_TEST);
  for (const p of ["inperson_test", "nope", "__proto__"]) assert.equal((await buy(p)).status, 400, p);
  for (const p of Object.keys(PRODUCTS).filter((id) => PRODUCTS[id].tier)) assert.equal((await buy(p)).status, 403, p);
  assert.equal((await buy("online_test", { origin: "https://evil.example" })).status, 403);
  const o = (await call(offersApi, { method: "GET" })).body;
  assert.deepEqual(Object.keys(o.products), ["online_test", "inperson_test"]);
  assert.equal(o.products.inperson_test.checkout, false);
});

test("an enrollment code unlocks only its own rate, and only while the spot is open", async () => {
  setEnv({ STRIPE_SECRET_KEY: null }); // before a key exists, the hand-kept list decides
  const founding = makeCode("founding", 1), standard = makeCode("standard", 7);
  const f = await enroll(founding);
  assert.deepEqual(f.plans.map((p) => [p.id, p.price, p.firstTotal]), [["founding_4week", 225, 900], ["founding_full", 828, 828]]);
  const s = await enroll(standard);
  assert.deepEqual(s.plans.map((p) => [p.id, p.price, p.firstTotal]), [["standard_4week", 299, 1196], ["standard_full", 1100, 1100]]);
  assert.equal((await buy("founding_full", { code: founding })).body.url, BASE.CHECKOUT_URL_FOUNDING_FULL + "?client_reference_id=" + founding);
  assert.equal((await buy("founding_full", { code: standard })).status, 403);
  assert.equal((await enroll(makeCode("founding", 2))).state, "used");
  assert.equal((await buy("founding_full", { code: makeCode("founding", 2) })).status, 403);
  for (const bad of [undefined, "", "founding-1", founding.replace("founding-1", "founding-3"), standard.replace("standard", "founding"), makeCode("founding", 6), { a: 1 }]) {
    assert.equal((await enroll(bad)).state, "invalid");
  }
  setEnv({ ENROLL_SECRET: null });
  assert.equal((await enroll(founding)).state, "invalid");
});

test("the sandbox page exists on previews and not in production", async () => {
  world();
  const p = await call(sandbox, { method: "GET" });
  assert.equal(p.status, 200);
  for (const id of Object.keys(PRODUCTS)) assert.ok(p.body.includes(BASE["CHECKOUT_URL_" + PRODUCTS[id].key]), id);
  assert.ok(p.body.includes("SANDBOX TESTING ONLY"));
  assert.ok(!/sk_test_x|whsec_x|test-secret|cal\.example/.test(p.body));
  setEnv({ VERCEL_ENV: "production" });
  const live404 = await call(sandbox, { method: "GET" });
  assert.equal(live404.status, 404);
  assert.ok(!live404.body.includes("stripe"));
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
    { charge: { refunded: true } }, { charge: { disputed: true } }, { link: "SOMEONE_ELSE", price: { unit_amount: 1200 } }, { link: "FOUNDING_4WEEK", mode: "payment" }, { session: { payment_link: null } },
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
  assert.equal(s.body.emailed, false);
  assert.equal(s.body.sandbox, true);
  assert.equal(w.emails.length + w.posts.length, 0);
  await hook();
  assert.equal((await status({ session_id: SID })).body.emailed, true);
  assert.equal(w.emails[0].variables.next_steps_url, "https://preview.example.com/purchase/confirmed/?session_id=" + SID);
  assert.equal((await status({ session_id: "../prices" })).body.state, "unknown");
});

test("coaching is fulfilled once, whether paid every four weeks or in full", async () => {
  for (const [link, tier, name] of [["STANDARD_4WEEK", "standard", "Standard Online Coaching"], ["FOUNDING_FULL", "founding", "Founding Athlete Online Coaching"]]) {
    const w = world({ link, session: { client_reference_id: makeCode(tier, 1) } });
    assert.equal((await hook()).body.result, "sent");
    assert.equal((await hook()).body.result, "already");
    assert.equal(w.emails.length, 1);
    assert.equal(w.emails[0].variables.package_name, name);
    setEnv({ FOUNDING_OPEN_SPOTS: "" }); // closing the spot must not lock out someone who paid
    assert.equal((await status({ session_id: SID })).body.state, "paid");
    setEnv();
  }
});

test("a coaching payment without a matching enrollment link is held for Zac", async () => {
  for (const ref of [null, "founding-1-" + "0".repeat(32), makeCode("standard", 1)]) {
    const w = world({ link: "FOUNDING_FULL", session: { client_reference_id: ref } });
    assert.equal((await hook()).body.result, "needs_review");
    assert.equal(w.emails.length + w.posts.length, 0);
    assert.deepEqual((await status({ session_id: SID })).body, { state: "review", sandbox: true });
  }
});

test("the sample layout has no links and does not exist in production", async () => {
  world();
  const s = (await status({ sample: "online_test" })).body;
  assert.equal(s.state, "sample");
  assert.ok(!JSON.stringify(s).includes("example.com"));
  setEnv({ VERCEL_ENV: "production" });
  assert.equal((await status({ sample: "online_test" })).body.state, "unknown");
});

test("each founding spot can be paid for once", async () => {
  const code = makeCode("founding", 1);
  const open = async () => [(await enroll(code)).state, (await buy("founding_full", { code })).status];
  let w = world(); w.unpaid = true;
  assert.deepEqual(await open(), ["ok", 200]);
  w = world({ others: [other(makeCode("founding", 3)), other(code)] }); w.unpaid = true;
  assert.deepEqual(await open(), ["used", 403]);
  for (const freed of [{ refunded: true }, { metadata: { a4l_spot: "released" } }]) {
    w = world({ others: [other(code, freed)] }); w.unpaid = true;
    assert.deepEqual(await open(), ["ok", 200], JSON.stringify(freed));
  }
  world({ listStatus: 500 }); // Stripe can't answer: nobody gets in on a guess
  assert.equal((await call(enrollment, { method: "POST", body: { code } })).status, 502);
  assert.equal((await buy("founding_full", { code })).status, 502);
  assert.equal((await enroll(makeCode("standard", 1))).state, "ok");
});

test("a second payment on a founding spot is held, and the first buyer keeps access", async () => {
  const code = makeCode("founding", 1);
  let w = world({ link: "FOUNDING_FULL", session: { client_reference_id: code }, others: [other(code)] });
  assert.equal((await status({ session_id: SID })).body.state, "review");
  assert.equal((await hook()).body.result, "needs_review");
  assert.equal(w.emails.length + w.posts.length, 0);
  w = world({ link: "FOUNDING_FULL", session: { client_reference_id: code } });
  assert.equal((await hook()).body.result, "sent");
  w.others = [other(code)];
  assert.equal((await status({ session_id: SID })).body.state, "paid");
  assert.equal((await hook()).body.result, "already");
});

test("a charge that does not match the site is held for Zac", async () => {
  for (const [link, price] of [["ONLINE_TEST", { unit_amount: 1100 }], ["ONLINE_TEST", { currency: "cad" }], ["STANDARD_4WEEK", { recurring: { interval: "month", interval_count: 1 } }]]) {
    const w = world({ link, price, session: { client_reference_id: makeCode("standard", 1) } });
    assert.equal((await hook()).body.result, "needs_review", link);
    assert.equal(w.emails.length, 0);
  }
});

test("previews email only the test addresses, without failing the webhook", async () => {
  setEnv({ SENDER_ALLOWED_TO: "zac@example.com" });
  let w = world();
  assert.deepEqual(await hook(), { status: 200, body: { ok: true, result: "not_test_address" } });
  assert.equal(w.emails.length + w.posts.length, 0);
  setEnv({ SENDER_ALLOWED_TO: "zac@example.com, Buyer@example.com" });
  w = world();
  assert.equal((await hook()).body.result, "sent");
});

test("earlier buyers keep their confirmation page after a link is replaced", async () => {
  setEnv({ CHECKOUT_URL_ONLINE_TEST: "https://buy.stripe.com/test_NEW, " + BASE.CHECKOUT_URL_ONLINE_TEST });
  world();
  assert.equal((await buy()).body.url, "https://buy.stripe.com/test_NEW");
  assert.equal((await status({ session_id: SID })).body.state, "paid");
});

test("the setup button only changes where the six links return to", async () => {
  const w = world();
  const press = (origin) => call(sandbox, { method: "POST", headers: { host: "preview.example.com", origin } });
  assert.equal((await press("https://evil.example")).status, 403);
  assert.equal(w.posts.length, 0);
  assert.ok((await call(sandbox, { method: "GET" })).body.includes("Connect the links"));
  assert.equal((await press("https://preview.example.com")).status, 303);
  assert.equal(w.posts.length, 6);
  for (const { p } of w.posts) assert.deepEqual(p, { "after_completion[type]": "redirect", "after_completion[redirect][url]": "https://preview.example.com/purchase/confirmed/?session_id={CHECKOUT_SESSION_ID}" });
  const page = (await call(sandbox, { method: "GET" })).body;
  assert.ok(!page.includes("Connect the links") && !page.includes("does not match") && !page.includes("doesn’t return"));
  setEnv(live());
  assert.equal((await press("https://preview.example.com")).status, 404);
  assert.equal(w.posts.length, 6);
});
