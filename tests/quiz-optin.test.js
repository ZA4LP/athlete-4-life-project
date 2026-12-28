// Run: node --test tests/*.test.js    (no network: Sender is a fake, no email is ever sent)
const test = require("node:test");
const assert = require("node:assert");

const GROUP = "aAxxZ7";
const ENV = { SENDER_API_TOKEN: "test-token" };
const LEAD = { marketing_optin: true, name: "Sam", email: "Sam@Example.com", score: 57, tier: "On the bench",
  limiter: "Power", sport: "Basketball", source: "ig" };

// Fake Sender account holding contacts in memory.
function setup(t, contacts = {}, opts = {}) {
  const calls = [];
  const saved = Object.assign({}, process.env);
  const realFetch = global.fetch;
  delete process.env.SENDER_ALLOWED_TO;
  Object.assign(process.env, ENV, opts.env);
  t.after(() => { global.fetch = realFetch; process.env = saved; });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  global.fetch = async (url, o) => {
    const path = String(url).replace("https://api.sender.net/v2", "");
    const body = o.body ? JSON.parse(o.body) : null;
    calls.push({ key: o.method + " " + path, body, auth: o.headers.Authorization });
    if (opts.fail && o.method === opts.fail) return json(500, { success: false });
    if (path.startsWith("/message/")) return json(200, { success: true });
    if (path.startsWith("/subscribers/groups/")) {
      body.subscribers.forEach((e) => contacts[e].subscriber_tags.push({ id: path.split("/").pop() }));
      return json(200, { success: true, message: { non_existing_subscribers: [] } });
    }
    if (path === "/subscribers") {
      // opts.race: the results email created the contact first, so Sender rejects this one.
      contacts[body.email] = { email: body.email, status: { email: opts.race ? undefined : "active", temail: "active" },
        subscriber_tags: [] };
      if (opts.race) return json(422, { success: false });
      return json(200, { success: true, data: contacts[body.email] });
    }
    const c = contacts[decodeURIComponent(path.split("/").pop())];
    if (!c) return json(404, { success: false });
    if (o.method === "GET") return json(200, { data: c });
    if (body.subscriber_status) c.status.email = body.subscriber_status.toLowerCase();
    return json(200, { success: true, data: [] });
  };
  const load = (f) => { delete require.cache[require.resolve(f)]; return require(f); };
  const run = (handler) => async (body, headers = {}) => {
    const out = { status: 200 };
    const res = { setHeader() {}, status(s) { out.status = s; return res; }, json(b) { out.body = b; return out; } };
    await handler({ method: "POST", headers: Object.assign({ origin: "https://www.athlete4lifeproject.com" }, headers), body }, res);
    return out;
  };
  return { calls, contacts, subscribe: run(load("../api/subscribe.js")), results: run(load("../api/send-results.js")) };
}
const contact = (email, temail, tags = []) =>
  ({ "sam@example.com": { email: "sam@example.com", status: { email, temail }, subscriber_tags: tags.map((id) => ({ id })) } });
const JOIN = ["POST /subscribers", "PATCH /subscribers/sam%40example.com", "POST /subscribers/groups/" + GROUP];
const writes = (s) => s.calls.filter((c) => !c.key.startsWith("GET"));

test("checked: new lead is created in the group with every field", async (t) => {
  const s = setup(t);
  assert.deepEqual((await s.subscribe(LEAD)).body, { ok: true, result: "added" });
  assert.deepEqual(writes(s).map((c) => c.key), JOIN);
  assert.deepEqual(writes(s)[0].body, { email: "sam@example.com", trigger_automation: false });
  assert.deepEqual(writes(s)[2].body, { subscribers: ["sam@example.com"], trigger_automation: true });
  assert.deepEqual(writes(s)[1].body, { firstname: "Sam", trigger_automation: false,
    fields: { "{$athlete_score}": 57, "{$tier}": "On the bench", "{$limiter}": "Power", "{$sport}": "Basketball", "{$lead_source}": "ig" } });
  assert.equal(writes(s)[0].auth, "Bearer test-token");
});

test("unchecked: Sender is never contacted, even if the flag is only truthy", async (t) => {
  const s = setup(t);
  for (const v of [false, undefined, null, "false", "true", 1]) {
    assert.equal((await s.subscribe(Object.assign({}, LEAD, { marketing_optin: v }))).body.result, "not_requested");
  }
  assert.equal(s.calls.length, 0);
});

test("repeat: simultaneous submissions enroll once; a retake only refreshes details", async (t) => {
  const s = setup(t);
  await Promise.all([s.subscribe(LEAD), s.subscribe(LEAD)]);
  assert.deepEqual(writes(s).map((c) => c.key), JOIN);
  assert.equal((await s.subscribe(Object.assign({}, LEAD, { score: 80, tier: "Starter" }))).body.result, "existing");
  assert.deepEqual(writes(s).map((c) => c.key), [...JOIN, "PATCH /subscribers/sam%40example.com"]);
  assert.equal(writes(s)[3].body.trigger_automation, false);
  assert.equal(writes(s)[3].body.fields["{$athlete_score}"], 80);
  assert.ok(!("subscriber_status" in writes(s)[3].body));
});

test("previously unsubscribed, bounced, spam or unknown status: nothing is written", async (t) => {
  for (const [email, temail] of [["unsubscribed", "active"], ["active", "unsubscribed"], ["bounced", "active"],
    ["spam_reported", "active"], ["non subscribed", "unsubscribed"], ["paused", "active"]]) {
    for (const tags of [[], [GROUP]]) {
      const s = setup(t, contact(email, temail, tags));
      assert.equal((await s.subscribe(LEAD)).body.result, "existing");
      assert.equal(writes(s).length, 0);
    }
  }
});

test("no email status but an unsubscribe or bounce date: nothing is written", async (t) => {
  for (const key of ["unsubscribed_at", "bounced_at"]) {
    const c = contact(undefined, "active");
    c["sam@example.com"][key] = "2026-12-28 11:24:41";
    const s = setup(t, c);
    assert.equal((await s.subscribe(LEAD)).body.result, "existing");
    assert.equal(writes(s).length, 0);
  }
});

test("never opted in (saved by the results email): ticking the box makes them active", async (t) => {
  for (const label of [undefined, null, "non subscribed", "non_subscribed", "NON-SUBSCRIBED"]) {
    const s = setup(t, contact(label, "active"));
    assert.equal((await s.subscribe(LEAD)).body.result, "added");
    assert.deepEqual(writes(s).map((c) => c.key), JOIN.slice(1));
    assert.equal(writes(s)[0].body.subscriber_status, "ACTIVE");
  }
});

test("results email creates the contact at the same moment: still enrolled and active", async (t) => {
  const s = setup(t, {}, { race: true });
  assert.equal((await s.subscribe(LEAD)).body.result, "added");
  assert.equal(s.contacts["sam@example.com"].status.email, "active");
  assert.deepEqual(writes(s).map((c) => c.key), JOIN);
});

test("active contact in another group: fields first, then joins; status never sent", async (t) => {
  const s = setup(t, contact("active", "active", ["other"]));
  assert.equal((await s.subscribe(LEAD)).body.result, "added");
  assert.deepEqual(writes(s).map((c) => c.key), ["PATCH /subscribers/sam%40example.com", "POST /subscribers/groups/" + GROUP]);
  assert.equal(writes(s)[0].body.trigger_automation, false);
  assert.ok(!("groups" in writes(s)[0].body));
  assert.ok(!JSON.stringify(writes(s)).includes("status"));
});

test("Sender errors stop safely", async (t) => {
  let s = setup(t, {}, { fail: "GET" });
  assert.deepEqual((await s.subscribe(LEAD)).body, { ok: false, error: "sender" });
  assert.equal(writes(s).length, 0);
  s = setup(t, contact("active", "active"), { fail: "PATCH" });
  assert.equal((await s.subscribe(LEAD)).body.ok, false);
  assert.equal(writes(s).length, 1);
});

test("missing setup, test list and other sites: Sender is never contacted", async (t) => {
  for (const env of [{ SENDER_API_TOKEN: "" }, { SENDER_ALLOWED_TO: "zac@example.com" }]) {
    const s = setup(t, {}, { env });
    assert.equal((await s.subscribe(LEAD)).body.ok, false);
    assert.equal(s.calls.length, 0);
  }
  const s = setup(t);
  assert.equal((await s.subscribe(LEAD, { origin: "https://evil.example" })).status, 403);
  assert.equal(s.calls.length, 0);
});

test("results email and guide still go out when enrollment fails", async (t) => {
  const s = setup(t, {}, { fail: "GET" });
  assert.equal((await s.subscribe(LEAD)).body.ok, false);
  s.calls.length = 0;
  assert.equal((await s.results(LEAD)).body.ok, true);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].key, "POST /message/bWWwZQ/send");
  assert.deepEqual(Object.keys(s.calls[0].body.attachments), ["Athlete-4-Life-Comeback-Guide.pdf"]);
});
