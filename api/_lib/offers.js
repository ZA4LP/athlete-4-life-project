// Central settings for everything the site sells. One place for names, copy and rules.
//
// What lives where:
//   - Names, copy and rules: this file.
//   - Prices, Stripe IDs, on/off switches and private booking links: Vercel environment
//     variables, set separately for Preview and Production. This repository is public,
//     so never put a proposed price, a key or a private link in here.
//
// Environment variables (Vercel > Project > Settings > Environment Variables, then redeploy):
//   PRICE_ONLINE_TEST, PRICE_INPERSON_TEST   whole US dollars shown on the site. Not set = no price shown.
//   CREDIT_OFFER_ENABLED                     "true" shows the credit offer below. Anything else hides it.
//   CHECKOUT_ENABLED                         "true" opens checkout. Anything else keeps it closed.
//   STRIPE_LIVE_APPROVED                     "true" is also needed before a live key is accepted.
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
//   STRIPE_PRICE_ONLINE_TEST, STRIPE_PRICE_INPERSON_TEST   one-time prices (price_...)
//   STRIPE_PRICE_COACHING                    monthly recurring price(s), comma-separated
//   INTAKE_FORM_URL                          health screening + waiver form, required before testing
//   CAL_ONBOARDING_URL, CAL_INPERSON_URL     private booking links, shown only after a verified payment
//   SENDER_API_TOKEN                         already set (quiz results email)
//   SENDER_PURCHASE_TEMPLATE                 Sender transactional template for the purchase email

const CREDIT_OFFER = {
  text: "Ready to keep going? Apply the cost of your Comeback Test toward your first month of coaching when you enroll within 14 days.",
};

// selfServe: true  = the site can open a checkout for it.
// selfServe: false = Zac sends a private Stripe Payment Link after talking with the person
//                    (location confirmed, or coaching agreed). The same webhook and
//                    confirmation page handle it once it is paid.
const PRODUCTS = {
  online_test: {
    name: "Online Comeback Test",
    mode: "payment",
    selfServe: true,
    displayPrice: "PRICE_ONLINE_TEST",
    stripePrice: "STRIPE_PRICE_ONLINE_TEST",
    bookingUrl: "CAL_ONBOARDING_URL",
    bookingLabel: "Book my onboarding call",
    steps: [
      "Complete your health screening and waiver. I review both before any testing.",
      "Book your 30-minute onboarding call. We walk through every test together.",
      "Watch the demo videos, complete the tests on your own time and send me your results.",
      "I analyze your performance, then send you a link to book your 30-minute results call.",
    ],
  },
  inperson_test: {
    name: "In-Person Comeback Test",
    mode: "payment",
    selfServe: false,
    displayPrice: "PRICE_INPERSON_TEST",
    stripePrice: "STRIPE_PRICE_INPERSON_TEST",
    bookingUrl: "CAL_INPERSON_URL",
    bookingLabel: "Book my test session",
    steps: [
      "Complete your health screening and waiver. I review both before any testing.",
      "Book your 60-minute session at the location we already confirmed.",
      "I coach you through the tests, then we go over your results and what to train first.",
    ],
  },
  coaching: {
    name: "Online Coaching",
    mode: "subscription",
    selfServe: false,
    stripePrice: "STRIPE_PRICE_COACHING",
    bookingUrl: "CAL_ONBOARDING_URL",
    bookingLabel: "Book my onboarding call",
    steps: [
      "Complete your health screening and waiver. I review both before any testing.",
      "Book your 30-minute onboarding call.",
      "Complete your Comeback Test. It’s included with coaching.",
      "We review your results, then your specialized training begins.",
    ],
  },
};

const env = (key) => String(process.env[key] || "").trim();
const isProduction = () => env("VERCEL_ENV") === "production";

function httpsUrl(key) {
  const v = env(key);
  return /^https:\/\/[^\s"'<>]+$/.test(v) ? v : "";
}

function displayPrice(id) {
  const p = PRODUCTS[id];
  const v = p && p.displayPrice ? env(p.displayPrice) : "";
  return /^[1-9]\d{0,4}$/.test(v) ? Number(v) : null;
}

function stripePrices(id) {
  return env(PRODUCTS[id].stripePrice).split(",").map((s) => s.trim()).filter((s) => /^price_\w+$/.test(s));
}

function productForPrice(priceId) {
  return Object.keys(PRODUCTS).find((id) => stripePrices(id).includes(priceId)) || null;
}

// The Stripe key, or "" when it must not be used here:
// a live key needs explicit approval, and the live site never runs on a test key.
function stripeKey() {
  const key = env("STRIPE_SECRET_KEY");
  if (/^(sk|rk)_live_/.test(key)) return isProduction() && env("STRIPE_LIVE_APPROVED") === "true" ? key : "";
  if (/^(sk|rk)_test_/.test(key)) return isProduction() ? "" : key;
  return "";
}
const isLiveKey = () => /_live_/.test(stripeKey());

// Everything a buyer needs after paying has to exist before a product can be sold.
function missingFor(id) {
  const missing = [];
  if (env("CHECKOUT_ENABLED") !== "true") missing.push("CHECKOUT_ENABLED");
  if (!stripeKey()) missing.push("STRIPE_SECRET_KEY");
  if (!env("STRIPE_WEBHOOK_SECRET")) missing.push("STRIPE_WEBHOOK_SECRET");
  if (!stripePrices(id).length) missing.push(PRODUCTS[id].stripePrice);
  if (PRODUCTS[id].displayPrice && displayPrice(id) === null) missing.push(PRODUCTS[id].displayPrice);
  if (!httpsUrl("INTAKE_FORM_URL")) missing.push("INTAKE_FORM_URL");
  if (!httpsUrl(PRODUCTS[id].bookingUrl)) missing.push(PRODUCTS[id].bookingUrl);
  if (!env("SENDER_API_TOKEN")) missing.push("SENDER_API_TOKEN");
  if (!env("SENDER_PURCHASE_TEMPLATE")) missing.push("SENDER_PURCHASE_TEMPLATE");
  return missing;
}

// This deployment's own address. Never taken from the request.
function siteUrl() {
  return isProduction() ? "https://www.athlete4lifeproject.com" : "https://" + env("VERCEL_URL");
}

module.exports = { PRODUCTS, CREDIT_OFFER, env, httpsUrl, isProduction, displayPrice, stripePrices, productForPrice, stripeKey, isLiveKey, missingFor, siteUrl };
