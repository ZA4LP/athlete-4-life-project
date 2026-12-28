// GET /sandbox/ (rewritten here in vercel.json): the SANDBOX TESTING ONLY page.
// A function rather than a page file, so it does not exist at all in Production.
const { PRODUCTS, isProduction, displayPrice, checkoutUrl, makeCode, spotOpen, readCode, missingFor, missingForFulfillment } = require("./_lib/offers.js");

const usd = (n) => "$" + n.toLocaleString("en-US");

module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (isProduction() || req.method !== "GET") return res.status(404).send("Not found");

  const cards = Object.keys(PRODUCTS).map((id) => {
    const p = PRODUCTS[id];
    const price = displayPrice(id);
    const url = checkoutUrl(id);
    const after = p.firstTotal ? `Four payments, ${usd(p.firstTotal)} in the first 16 weeks. Then continues every four weeks.`
      : p.tier ? "Covers 16 weeks. Does not renew." : "One payment. No renewal.";
    return `<li><h3>${p.name}</h3><p class="price">${price === null ? "No price set" : usd(price)} <small>${p.billing}</small></p><p>${after}</p>${
      url ? `<a class="btn" href="${url}" target="_blank" rel="noopener">Open sandbox checkout</a>` : `<p><strong>No sandbox link set.</strong></p>`}</li>`;
  }).join("");

  let links = "<li>Enrollment links need ENROLL_SECRET.</li>";
  try {
    const f = makeCode("founding", 1), s = makeCode("standard", 1);
    links = `<li><a href="/enroll/#${f}">Enrollment page, founding rate, spot 1</a>${spotOpen(readCode(f)) ? "" : " (closed)"}</li>
<li><a href="/enroll/#${s}">Enrollment page, standard rate</a></li>`;
  } catch (e) { /* not configured */ }

  const need = [...new Set(Object.keys(PRODUCTS).flatMap((id) => [...missingFor(id), ...missingForFulfillment(id)]))];

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.status(200).send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SANDBOX TESTING ONLY | Athlete 4 Life Project</title><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/a4l-fonts.css?v=1"><link rel="stylesheet" href="/a4l-brand.css?v=6"><link rel="stylesheet" href="/a4l-pay.css?v=1"></head>
<body class="a4l-note a4l-pay"><p class="banner">SANDBOX TESTING ONLY</p><main class="wide">
<h1>Sandbox <span>testing only</span></h1>
<p>No real money moves here. This page does not exist on the live site. Use Stripe’s test card <strong>4242 4242 4242 4242</strong> with any future date and any CVC. Never enter a real card.</p>
<h2>All six checkouts</h2><p>Check that the name, price and billing on Stripe match each card.</p>
<ul class="grid">${cards}</ul>
<h2>Walk the customer journeys</h2>
<h3>1. Coaching first</h3><ol><li><a href="/#start">Homepage, start with coaching</a>, then the free call</li>${links}<li><a href="/purchase/confirmed/?sample=founding_4week">Sample confirmation, coaching</a></li></ol>
<h3>2. Online assessment first</h3><ol><li><a href="/method/#packages">Comeback Test page</a>, then the purchase button</li><li><a href="/purchase/confirmed/?sample=online_test">Sample confirmation, online test</a></li><li><a href="/purchase/cancelled/">Cancelled checkout page</a></li></ol>
<h3>3. In-person assessment</h3><ol><li><a href="/method/#packages">Comeback Test page</a>, then the availability button</li><li>Zac confirms the location and sends the private payment link (card above)</li><li><a href="/purchase/confirmed/?sample=inperson_test">Sample confirmation, in-person test</a></li></ol>
<h2>Not set up in this preview yet</h2>${need.length ? `<p>Payments made here are not verified or fulfilled until these settings exist:</p><ul>${need.map((k) => `<li><code>${k}</code></li>`).join("")}</ul>` : "<p>Everything is set.</p>"}
</main></body></html>`);
};
