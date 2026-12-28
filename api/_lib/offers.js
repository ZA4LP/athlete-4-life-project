// Central settings for everything the site sells. One place for names, copy and rules.
//
// What lives where:
//   - Names, copy and rules: this file.
//   - Prices, Stripe IDs, on/off switches and private booking links: Vercel environment
//     variables, set separately for Preview and Production. This repository is public,
//     so never put a proposed price, a key or a private link in here.
//
// Environment variables (Vercel > Project > Settings > Environment Variables, then redeploy):
//   CHECKOUT_URL_ONLINE_TEST, CHECKOUT_URL_INPERSON_TEST, CHECKOUT_URL_FOUNDING_4WEEK,
//   CHECKOUT_URL_FOUNDING_FULL, CHECKOUT_URL_STANDARD_4WEEK, CHECKOUT_URL_STANDARD_FULL
//                                            the six Stripe Payment Links. If a link is ever
//                                            replaced, put the new one first and keep the old one after
//                                            a comma, so earlier buyers' confirmation pages still work.
//   PRICE_ONLINE_TEST, PRICE_INPERSON_TEST   whole US dollars shown on the site. Not set = no price shown.
//   CREDIT_OFFER_ENABLED                     "true" shows the credit offer below. Anything else hides it.
//   CHECKOUT_ENABLED                         "true" opens checkout. Anything else keeps it closed.
//   ENROLL_SECRET                            long random text that signs enrollment links (scripts/enroll-link.js)
//   FOUNDING_OPEN_SPOTS                      founding spots offered, such as "1,2,3,4,5". Remove a number to close it
//                                            by hand. Paid spots close on their own (api/_lib/orders.js).
//   STRIPE_LIVE_APPROVED                     "true" is also needed before live links or a live key are accepted
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
//   INTAKE_FORM_URL                          health screening + waiver form, required before testing
//   CAL_ONBOARDING_URL, CAL_INPERSON_URL     private booking links, shown only after a verified payment
//   SENDER_API_TOKEN                         already set (quiz results email)
//   SENDER_PURCHASE_TEMPLATE                 Sender transactional template for the purchase email
//
// Going from sandbox to live is one deliberate change: put the live links, live key and
// live webhook secret in Production, then set STRIPE_LIVE_APPROVED and
// CHECKOUT_ENABLED to "true" there. Sandbox links are refused in Production, and live links
// are refused everywhere else, so a value in the wrong place closes checkout.
const crypto = require("node:crypto");

const CREDIT_OFFER = {
  text: "Ready to keep going? Apply the cost of your Comeback Test toward your first month of coaching when you enroll within 14 days.",
};

// access: "public"  = anyone can buy it on the site.
//         "private" = Zac sends the payment link himself, after confirming the location.
//         "enroll"  = only through a signed enrollment link, sent after the free call.
// Coaching bills every four weeks, not monthly. The first commitment is 16 weeks, or four payments.
const TEST_STEPS = [
  "Complete your health screening and waiver. I review both before any testing.",
  "Book your 30-minute onboarding call. We walk through every test together.",
  "Watch the demo videos, complete the tests on your own time and send me your results.",
  "I analyze your performance, then send you a link to book your 30-minute results call.",
];
const INPERSON_STEPS = [
  "Complete your health screening and waiver. I review both before any testing.",
  "Book your 60-minute session at the location we already confirmed.",
  "I coach you through the tests, then we go over your results and what to train first.",
];
const COACHING_STEPS = [
  "Complete your health screening and waiver. I review both before any testing.",
  "Book your 30-minute onboarding call.",
  "Complete your Comeback Test. It’s included with coaching.",
  "We review your results, then your specialized training begins.",
];
const coaching = (tier, key, plan) => ({
  name: (tier === "founding" ? "Founding Athlete" : "Standard") + " Online Coaching",
  access: "enroll", tier, key, steps: COACHING_STEPS, bookingUrl: "CAL_ONBOARDING_URL", bookingLabel: "Book my onboarding call", ...plan,
});
const PRODUCTS = {
  online_test: {
    name: "Online Comeback Test", access: "public", key: "ONLINE_TEST", mode: "payment", billing: "one time",
    steps: TEST_STEPS, bookingUrl: "CAL_ONBOARDING_URL", bookingLabel: "Book my onboarding call",
  },
  inperson_test: {
    name: "In-Person Comeback Test", access: "private", key: "INPERSON_TEST", mode: "payment", billing: "one time",
    steps: INPERSON_STEPS, bookingUrl: "CAL_INPERSON_URL", bookingLabel: "Book my test session",
  },
  founding_4week: coaching("founding", "FOUNDING_4WEEK", { mode: "subscription", billing: "every four weeks", price: 225, firstTotal: 900 }),
  founding_full: coaching("founding", "FOUNDING_FULL", { mode: "payment", billing: "once, for 16 weeks", price: 828 }),
  standard_4week: coaching("standard", "STANDARD_4WEEK", { mode: "subscription", billing: "every four weeks", price: 299, firstTotal: 1196 }),
  standard_full: coaching("standard", "STANDARD_FULL", { mode: "payment", billing: "once, for 16 weeks", price: 1100 }),
};

const env = (key) => String(process.env[key] || "").trim();
const isProduction = () => env("VERCEL_ENV") === "production";

function httpsUrl(key) {
  const v = env(key);
  return /^https:\/\/[^\s"'<>]+$/.test(v) ? v : "";
}

// Test prices come from the environment until Zac approves them. Coaching prices are above.
function displayPrice(id) {
  if (PRODUCTS[id].price) return PRODUCTS[id].price;
  const v = env("PRICE_" + PRODUCTS[id].key);
  return /^[1-9]\d{0,4}$/.test(v) ? Number(v) : null;
}

const liveApproved = () => isProduction() && env("STRIPE_LIVE_APPROVED") === "true";

// The Stripe Payment Links that may be used here for a product, newest first.
function checkoutUrls(id) {
  return env("CHECKOUT_URL_" + PRODUCTS[id].key).split(",").map((s) => s.trim()).filter((url) => {
    const m = /^https:\/\/buy\.stripe\.com\/(test_)?[A-Za-z0-9]+$/.exec(url);
    return !!m && (m[1] ? !isProduction() : liveApproved());
  });
}
const checkoutUrl = (id) => checkoutUrls(id)[0] || "";

// Enrollment links. A code looks like founding-3-<signature> or standard-12-<signature>. It also
// travels with the payment, so a coaching payment made without a real code is held for Zac.
const signSpot = (spot) => crypto.createHmac("sha256", env("ENROLL_SECRET")).update(spot).digest("hex").slice(0, 32);
function makeCode(tier, n) {
  if (env("ENROLL_SECRET").length < 32) throw new Error("ENROLL_SECRET needs at least 32 characters");
  const spot = tier + "-" + n;
  return spot + "-" + signSpot(spot);
}
// Who a code belongs to, whether or not the spot is still open. null when it is not a real code.
function readCode(code) {
  const m = /^(founding|standard)-([1-9]\d{0,3})-([0-9a-f]{32})$/.exec(typeof code === "string" ? code : "");
  if (!m || env("ENROLL_SECRET").length < 32) return null;
  if (!crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(signSpot(m[1] + "-" + m[2])))) return null;
  if (m[1] === "founding" && Number(m[2]) > 5) return null;
  return { tier: m[1], number: Number(m[2]) };
}
function spotOpen(who) {
  return who.tier === "standard" || env("FOUNDING_OPEN_SPOTS").split(",").map((s) => s.trim()).includes(String(who.number));
}

// Which product a Payment Link sells. A payment made through any other link is not ours.
function productForLink(url) {
  return Object.keys(PRODUCTS).find((id) => checkoutUrls(id).includes(url)) || null;
}

// Does what Stripe charges match what the site says? Catches a price edited in only one place.
function priceMatches(id, price) {
  const recurring = price && price.recurring;
  return !!price && price.currency === "usd" && price.unit_amount === displayPrice(id) * 100 && (PRODUCTS[id].mode === "subscription"
    ? !!recurring && recurring.interval === "week" && recurring.interval_count === 4
    : !recurring);
}

// The Stripe key, or "" when it must not be used here:
// a live key needs explicit approval, and the live site never runs on a test key.
function stripeKey() {
  const key = env("STRIPE_SECRET_KEY");
  if (/^(sk|rk)_live_/.test(key)) return liveApproved() ? key : "";
  if (/^(sk|rk)_test_/.test(key)) return isProduction() ? "" : key;
  return "";
}
const isLiveKey = () => /_live_/.test(stripeKey());

// Settings needed to verify a payment and give the buyer what they paid for.
function missingForFulfillment(id) {
  const missing = [];
  if (!stripeKey()) missing.push("STRIPE_SECRET_KEY");
  if (!env("STRIPE_WEBHOOK_SECRET")) missing.push("STRIPE_WEBHOOK_SECRET");
  if (!httpsUrl("INTAKE_FORM_URL")) missing.push("INTAKE_FORM_URL");
  if (!httpsUrl(PRODUCTS[id].bookingUrl)) missing.push(PRODUCTS[id].bookingUrl);
  if (!env("SENDER_API_TOKEN")) missing.push("SENDER_API_TOKEN");
  if (!env("SENDER_PURCHASE_TEMPLATE")) missing.push("SENDER_PURCHASE_TEMPLATE");
  return missing;
}

// Settings needed to open checkout. In Production nothing can be sold until all of
// fulfillment is ready. Sandbox checkout takes no money, so previews open without it.
function missingFor(id) {
  const missing = [];
  if (env("CHECKOUT_ENABLED") !== "true") missing.push("CHECKOUT_ENABLED");
  if (!checkoutUrl(id)) missing.push("CHECKOUT_URL_" + PRODUCTS[id].key);
  if (displayPrice(id) === null) missing.push("PRICE_" + PRODUCTS[id].key);
  if (PRODUCTS[id].tier && env("ENROLL_SECRET").length < 32) missing.push("ENROLL_SECRET");
  return isProduction() ? missing.concat(missingForFulfillment(id)) : missing;
}

// This site's own address: on previews, the branch address that stays the same between
// deployments. Never taken from the request.
function siteUrl() {
  return isProduction() ? "https://www.athlete4lifeproject.com" : "https://" + (env("VERCEL_BRANCH_URL") || env("VERCEL_URL"));
}

module.exports = {
  PRODUCTS, CREDIT_OFFER, env, httpsUrl, isProduction, displayPrice, productForLink, priceMatches, checkoutUrl,
  makeCode, readCode, spotOpen, stripeKey, isLiveKey, missingFor, missingForFulfillment, siteUrl,
};
