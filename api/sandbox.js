// GET /sandbox/ (rewritten here in vercel.json): the SANDBOX TESTING ONLY page.
// POST: the setup button. It points the six sandbox Payment Links at the confirmation page.
// A function rather than a page file, so it does not exist at all in Production.
const { PRODUCTS, isProduction, displayPrice, checkoutUrl, priceMatches, makeCode, readCode, stripeKey, siteUrl, missingFor, missingForFulfillment } = require("./_lib/offers.js");
const { stripe, stripeList, spotFree } = require("./_lib/orders.js");

const usd = (n) => "$" + n.toLocaleString("en-US");

const confirmUrl = () => siteUrl() + "/purchase/confirmed/?session_id={CHECKOUT_SESSION_ID}";

// The six Payment Links as Stripe has them now: { product: link }.
async function stripeLinks() {
  const all = await stripeList("/payment_links?expand[]=data.line_items");
  return Object.fromEntries(Object.keys(PRODUCTS).map((id) => [id, all.find((l) => l.url === checkoutUrl(id))]));
}
function redirectsHere(link) {
  const after = link.after_completion || {};
  return after.type === "redirect" && !!after.redirect && after.redirect.url === confirmUrl();
}
async function connectLinks() {
  for (const link of Object.values(await stripeLinks())) {
    if (!link || redirectsHere(link)) continue;
    const r = await stripe("POST", "/payment_links/" + link.id, {
      params: { "after_completion[type]": "redirect", "after_completion[redirect][url]": confirmUrl() },
    });
    if (!r.ok) throw new Error("payment link update " + r.status);
  }
}

// What each setting is, for the person who has to add it.
const SETTINGS = {
  STRIPE_SECRET_KEY: "the sandbox secret key from Stripe",
  STRIPE_WEBHOOK_SECRET: "the signing secret of the Stripe webhook",
  INTAKE_FORM_URL: "the address of the health screening and waiver form",
  SENDER_PURCHASE_TEMPLATE: "the ID of the purchase email in Sender.net",
};

async function setupSection() {
  if (!stripeKey()) return "<p>Checks and the setup button appear here once <code>STRIPE_SECRET_KEY</code> is added in Vercel.</p>";
  let links;
  try { links = await stripeLinks(); } catch (e) {
    console.error("sandbox:", e.message);
    return "<p><strong>Stripe didn’t accept the key.</strong> Check that it is from the same sandbox and has the needed permissions.</p>";
  }
  const rows = Object.keys(PRODUCTS).map((id) => {
    const l = links[id];
    if (!l) return `<li>${PRODUCTS[id].name}, ${PRODUCTS[id].billing}: <strong>link not found in this Stripe sandbox</strong></li>`;
    const items = (l.line_items && l.line_items.data) || [];
    const price = items.length === 1 && priceMatches(id, items[0].price) ? "price matches" : "<strong>price does not match the site</strong>";
    return `<li>${PRODUCTS[id].name}, ${PRODUCTS[id].billing}: ${price}, ${redirectsHere(l) ? "returns to the confirmation page" : "<strong>doesn’t return to the confirmation page yet</strong>"}</li>`;
  }).join("");
  const todo = Object.values(links).some((l) => l && !redirectsHere(l));
  return `<ul>${rows}</ul>${todo ? `<form method="post" action="/api/sandbox"><button class="btn" type="submit">Connect the links to the confirmation page</button></form><p>This changes one setting on each sandbox link: where buyers land after paying. Products and prices stay the same.</p>` : ""}`;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (isProduction() || !["GET", "POST"].includes(req.method)) return res.status(404).send("Not found");
  if (req.method === "POST") {
    if (!req.headers.host || req.headers.origin !== "https://" + req.headers.host) return res.status(403).send("Not allowed");
    try { await connectLinks(); } catch (e) {
      console.error("sandbox:", e.message);
      return res.status(502).send("Stripe didn't accept the change. Go back and check that the key can write Payment Links.");
    }
    res.setHeader("Location", "/sandbox/#setup");
    return res.status(303).send("");
  }

  const cards = Object.keys(PRODUCTS).map((id) => {
    const p = PRODUCTS[id];
    const price = displayPrice(id);
    const url = checkoutUrl(id);
    const after = p.firstTotal ? `Four payments, ${usd(p.firstTotal)} in the first 16 weeks. Then continues every four weeks.`
      : p.tier ? "Covers 16 weeks. Does not renew." : "One payment. No renewal.";
    return `<li><h3>${p.name}</h3><p class="price">${price === null ? "No price set" : usd(price)} <small>${p.billing}</small></p><p>${after}</p>${
      url ? `<a class="btn" href="${url}" target="_blank" rel="noopener">Open sandbox checkout</a>` : `<p><strong>No sandbox link set.</strong></p>`}</li>`;
  }).join("");

  let links = "<li>Enrollment links can’t be checked right now.</li>";
  try {
    const f = makeCode("founding", 1), s = makeCode("standard", 1);
    links = `<li><a href="/enroll/#${f}">Enrollment page, founding rate, spot 1</a>${(await spotFree(readCode(f))) ? "" : " (taken)"}</li>
<li><a href="/enroll/#${s}">Enrollment page, standard rate</a></li>`;
  } catch (e) { console.error("sandbox:", e.message); }

  const need = [...new Set(Object.keys(PRODUCTS).flatMap((id) => [...missingFor(id), ...missingForFulfillment(id)]))];

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.status(200).send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SANDBOX TESTING ONLY | Athlete 4 Life Project</title><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/a4l-fonts.css?v=1"><link rel="stylesheet" href="/a4l-brand.css?v=6"><link rel="stylesheet" href="/a4l-pay.css?v=2"></head>
<body class="a4l-note a4l-pay"><p class="banner">SANDBOX TESTING ONLY</p><main class="wide">
<h1>Sandbox <span>testing only</span></h1>
<p>No real money moves here. This page does not exist on the live site. Use Stripe’s test card <strong>4242 4242 4242 4242</strong> with any future date and any CVC. Never enter a real card.</p>
<h2>All six checkouts</h2><p>Check that the name, price and billing on Stripe match each card.</p>
<ul class="grid">${cards}</ul>
<h2>Walk the customer journeys</h2>
<h3>1. Coaching first</h3><ol><li><a href="/#start">Homepage, start with coaching</a>, then the free call</li>${links}<li><a href="/purchase/confirmed/?sample=founding_4week">Sample confirmation, coaching</a></li></ol>
<h3>2. Online assessment first</h3><ol><li><a href="/method/#packages">Comeback Test page</a>, then the purchase button</li><li><a href="/purchase/confirmed/?sample=online_test">Sample confirmation, online test</a></li><li><a href="/purchase/cancelled/">Cancelled checkout page</a></li></ol>
<h3>3. In-person assessment</h3><ol><li><a href="/method/#packages">Comeback Test page</a>, then the availability button</li><li>Zac confirms the location and sends the private payment link (card above)</li><li><a href="/purchase/confirmed/?sample=inperson_test">Sample confirmation, in-person test</a></li></ol>
<h2 id="setup">Stripe setup</h2>${await setupSection()}<p>Webhook address for Stripe: <code class="url">${siteUrl()}/api/stripe-webhook</code></p>
<h2>Not set up in this preview yet</h2>${need.length ? `<p>Payments made here are not fulfilled until these settings exist in Vercel:</p><ul>${need.map((k) => `<li><code>${k}</code>${SETTINGS[k] ? ": " + SETTINGS[k] : ""}</li>`).join("")}</ul>` : "<p>Everything is set.</p>"}
</main></body></html>`);
};
