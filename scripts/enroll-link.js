// Makes a private enrollment link.
//   ENROLL_SECRET=... node scripts/enroll-link.js founding 1
//   ENROLL_SECRET=... node scripts/enroll-link.js standard 12 https://some-preview.vercel.app
// Founding numbers are 1 to 5. Use a new standard number for each athlete.
const { makeCode, readCode } = require("../api/_lib/offers.js");
const [tier, n, site = "https://www.athlete4lifeproject.com"] = process.argv.slice(2);
const code = makeCode(tier, n);
if (!readCode(code)) throw new Error("Use: founding 1-5, or standard 1-9999");
console.log(site + "/enroll/#" + code);
