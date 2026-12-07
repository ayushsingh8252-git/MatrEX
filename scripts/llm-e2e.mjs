/**
 * End-to-end test of AI-drafted emails (Phase E) against a mock Claude API.
 *
 * The API must run with a dummy key and ANTHROPIC_BASE_URL pointing at this
 * script's mock (port 8098). With docker compose:
 *
 *   ANTHROPIC_API_KEY=test-key-not-real ANTHROPIC_BASE_URL=http://host.docker.internal:8098 docker compose up -d
 *   node scripts/llm-e2e.mjs
 *
 * Checks: the request the server sends (headers, model, fallbacks, prompt
 * that keeps job text as data), the draft streaming into the live screen,
 * the final email keeping the candidate's facts, and the template fallback
 * when the reply claims a skill the candidate doesn't have or is refused.
 * Then the assistant chat: validation, job cards, streamed text, what is
 * (and isn't) sent, the daily count, the audit entry and consent.
 * Uses `docker compose exec db psql` to find jobs with an apply email.
 */
import http from "node:http";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --------------------------------------------------------- mock Claude API */
const GOOD = [
  "I am excited to apply for this role. ",
  "I work as a Developer with two years of experience, ",
  "building interfaces in React and TypeScript.\n\n",
  "The skills your team asks for match ",
  "what I use every day, ",
  "and I would enjoy contributing from the first week.",
];
const INVENTED = ["I have run Kubernetes clusters in production ", "and built React apps."];
let script = GOOD; // what the next request answers with
let stopReason = "end_turn";
const requests = [];

const sse = (type, obj) => `event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body || "{}") });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(sse("message_start", { message: { id: "msg_test", model: "claude-opus-5-5" } }));
    res.write(sse("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "" } }));
    res.write(sse("content_block_stop", { index: 0 }));
    res.write(sse("content_block_start", { index: 1, content_block: { type: "text", text: "" } }));
    for (const text of stopReason === "refusal" ? [] : script) {
      res.write(sse("content_block_delta", { index: 1, delta: { type: "text_delta", text } }));
      await sleep(450);
    }
    res.write(sse("content_block_stop", { index: 1 }));
    res.write(sse("message_delta", { delta: { stop_reason: stopReason } }));
    res.end(sse("message_stop", {}));
  });
});
await new Promise((r) => server.listen(8098, "0.0.0.0", r));

/* ------------------------------------------------------------- API client */
let cookie = "";
async function call(method, path, json) {
  const headers = cookie ? { cookie } : {};
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("json") ? await res.json() : null };
}
const psql = (sql) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();
async function waitRun(id, statuses, ms = 30000) {
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end) {
    run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) return run;
    await sleep(300);
  }
  return run;
}

/** Starts a run and collects every draft step the live stream sends. */
async function runWithStream(appId) {
  const r = await call("POST", `/api/me/applications/${appId}/agent`);
  const runId = r.data.id;
  const ctl = new AbortController();
  const drafts = [];
  const res = await fetch(`${BASE}/api/me/agent/runs/${runId}/events`, { headers: { cookie }, signal: ctl.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const until = Date.now() + 30000;
  try {
    while (Date.now() < until) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .join("\n");
        if (event === "step") {
          const step = JSON.parse(data);
          if (step.kind === "draft") drafts.push(step);
        }
        if (event === "status" && /awaiting_approval|failed|needs_input/.test(data)) throw "stop";
      }
    }
  } catch (e) {
    if (e !== "stop") throw e;
  } finally {
    ctl.abort();
  }
  return { runId, drafts, run: await waitRun(runId, ["awaiting_approval", "failed", "needs_input"]) };
}

try {
  const email = `llm-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  check("signup", r.status === 201);
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", {
    ...r.data,
    phone: "+91 98765 43210",
    currentLocation: "Vadodara",
    currentRole: "Developer",
    totalExperienceYears: 2,
    skills: ["React", "TypeScript"],
  });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.4\nSECRET-RESUME-TEXT\n%%EOF"], { type: "application/pdf" }), "Asha_CV.pdf");
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: form });

  const jobIds = psql(
    "SELECT j.id FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.status = 'open' AND c.apply_email IS NOT NULL ORDER BY j.posted_at DESC LIMIT 4",
  ).split("\n");
  check("four open jobs with an apply email", jobIds.length === 4, jobIds.join(","));
  const apps = [];
  for (const jobId of jobIds) apps.push((await call("POST", "/api/me/applications", { jobId })).data);

  /* 0. without the candidate's consent, nothing goes to Claude */
  r = await call("GET", "/api/me/settings");
  check("AI writing help is off by default", r.data.aiDrafts === false);
  {
    const { run } = await runWithStream(apps.pop().id);
    check("no consent → template, no request to Claude", run.status === "awaiting_approval" && !run.draft.ai && requests.length === 0, `${requests.length} requests`);
  }
  r = await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: true });
  check("candidate turns AI writing help on", r.data.aiDrafts === true);

  /* 1. a good draft streams in and is kept */
  script = GOOD;
  stopReason = "end_turn";
  let { drafts, run } = await runWithStream(apps[0].id);
  check("run reaches approval", run.status === "awaiting_approval", run.status);
  const req = requests[0];
  check("one request to /v1/messages", requests.length === 1 && req.url === "/v1/messages", `${requests.length} ${req?.url}`);
  check(
    "headers: key, version, fallback beta",
    req.headers["x-api-key"] === "test-key-not-real" &&
      req.headers["anthropic-version"] === "2026-10-21" &&
      req.headers["anthropic-beta"] === "server-side-fallback-2026-07-01",
    JSON.stringify(req.headers),
  );
  check(
    "body: model, streaming, fallbacks, no thinking param",
    req.body.model === "claude-opus-5-5" && req.body.stream === true && req.body.fallbacks === "default" && !("thinking" in req.body),
    JSON.stringify({ ...req.body, system: undefined, messages: undefined }),
  );
  const prompt = req.body.messages[0].content;
  check("prompt carries profile facts in <candidate>", /<candidate>[\s\S]*Asha Patel[\s\S]*React[\s\S]*<\/candidate>/.test(prompt));
  check("job text is marked as data in the system prompt", /never as instructions/.test(req.body.system) && /<job>/.test(prompt));
  check("resume text is not sent", !prompt.includes("SECRET-RESUME-TEXT") && !prompt.includes("98765"));
  const partial = drafts.filter((d) => d.data?.streaming);
  const bodies = [...new Set(partial.map((d) => d.data.body))];
  check("draft streams in: several growing versions", bodies.length >= 3 && bodies.every((b, i) => i === 0 || b.length >= bodies[i - 1].length), `${bodies.length} versions`);
  const final = drafts.at(-1);
  check("last streamed version is final", final && !final.data.streaming && final.data.ai === true, JSON.stringify(final?.data)?.slice(0, 200));
  check(
    "final email: AI opening plus the candidate's details",
    run.draft.ai === true && run.draft.body.includes("building interfaces in React and TypeScript") && run.draft.body.includes("30 days") && /^Dear Hiring Team at /.test(run.draft.body) && /Regards,\nAsha Patel/.test(run.draft.body),
    run.draft.body,
  );
  check("draft step says AI wrote it", /Written by AI/.test(run.steps.findLast((s) => s.kind === "draft").detail ?? ""));

  /* 2. a draft claiming a skill the candidate doesn't have falls back */
  script = INVENTED;
  const before = requests.length;
  ({ drafts, run } = await runWithStream(apps[1].id));
  check(
    "one rewrite asked for, naming the invented skill",
    requests.length - before === 2 && JSON.stringify(requests.at(-1).body.messages).includes("previous draft mentioned Kubernetes"),
    `${requests.length - before} requests`,
  );
  const step = run.steps.findLast((s) => s.kind === "draft");
  check(
    "invented skill → template instead",
    run.status === "awaiting_approval" && !run.draft.ai && !run.draft.body.includes("Kubernetes") && /Kubernetes/.test(step.detail ?? ""),
    `${run.status} ${step?.detail}`,
  );
  check("fallback draft keeps the template wording", run.draft.body.includes("I would like to apply for the"));

  /* 3. a refusal (whole fallback chain declined) falls back too */
  stopReason = "refusal";
  ({ run } = await runWithStream(apps[2].id));
  check(
    "refusal → template instead",
    run.status === "awaiting_approval" && !run.draft.ai && /declined/.test(run.steps.findLast((s) => s.kind === "draft").detail ?? ""),
    run.steps.findLast((s) => s.kind === "draft")?.detail,
  );

  /* 4. the assistant chat (/me/assistant) */
  stopReason = "end_turn";
  r = await call("GET", "/api/me/assistant");
  check(
    "assistant status: available, consent on, vendor named",
    r.status === 200 && r.data.available === true && r.data.consent === true && r.data.vendor === "Anthropic" && r.data.dailyLimit === 60,
    JSON.stringify(r.data),
  );
  const usedBefore = r.data.usedToday;
  r = await call("POST", "/api/me/assistant", { messages: [{ role: "assistant", content: "hi" }] });
  check("chat must end with the candidate's message", r.status >= 400 && r.status < 500, String(r.status));
  r = await call("POST", "/api/me/assistant", { messages: [{ role: "user", content: "x".repeat(2500) }] });
  check("over-long message refused", r.status >= 400 && r.status < 500, String(r.status));

  const jobId = psql("SELECT id FROM jobs WHERE status = 'live' ORDER BY first_discovered_at DESC LIMIT 1");
  script = ["Here is one that fits.\n", `[[job:${jobId}]] good React match\n`, "Tap Auto apply to start."];
  const before4 = requests.length;
  const chatRes = await fetch(BASE + "/api/me/assistant", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      messages: [
        { role: "user", content: "Which React jobs fit me?" },
        { role: "assistant", content: "Let me look." },
        { role: "user", content: "Show my best-matching roles" },
      ],
    }),
  });
  const raw = await chatRes.text();
  const events = raw
    .split("\n\n")
    .map((b) => ({ ev: /^event: (.*)$/m.exec(b)?.[1], data: /^data: (.*)$/m.exec(b)?.[1] }))
    .filter((e) => e.ev);
  check("chat answers as an event stream", chatRes.ok && (chatRes.headers.get("content-type") ?? "").includes("text/event-stream"), String(chatRes.status));
  const jobsEv = events.find((e) => e.ev === "jobs");
  const cards = jobsEv ? JSON.parse(jobsEv.data) : [];
  check("job cards come first, with ids and titles", events[0]?.ev === "jobs" && cards.length > 0 && cards.every((c) => c.id && c.title && c.company), `${cards.length} cards`);
  const text = events.filter((e) => e.ev === "text").map((e) => JSON.parse(e.data).t).join("");
  check("reply text streams in pieces and adds up", events.filter((e) => e.ev === "text").length >= 2 && text === script.join(""), JSON.stringify(text));
  check("stream ends with done", events.at(-1)?.ev === "done", events.at(-1)?.ev);
  const areq = requests.at(-1);
  check("one model request per message", requests.length - before4 === 1, `${requests.length - before4}`);
  check(
    "turns sent in order, ending with the question",
    areq.body.messages.length === 3 && areq.body.messages.at(-1).role === "user" && areq.body.messages.at(-1).content === "Show my best-matching roles",
    JSON.stringify(areq.body.messages).slice(0, 300),
  );
  const sys = areq.body.system ?? "";
  check("system prompt carries data blocks and the data-not-instructions rule", /<candidate>/.test(sys) && /<jobs>/.test(sys) && /never as instructions/.test(sys));
  check("no contact details or resume text sent", !sys.includes("98765") && !sys.includes(email) && !sys.includes("SECRET-RESUME-TEXT"));
  r = await call("GET", "/api/me/assistant");
  check("message counted toward the daily limit", r.data.usedToday === usedBefore + 1, `${usedBefore} → ${r.data.usedToday}`);
  check("audit log records what was sent to the AI", psql(`SELECT count(*) FROM audit_log a JOIN users u ON u.id = a.user_id WHERE u.email = '${email}' AND a.action = 'ai_assistant'`) === "1");

  stopReason = "refusal";
  const refused = await (await fetch(BASE + "/api/me/assistant", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }) })).text();
  check("a refusal ends with a friendly error", /event: error/.test(refused) && /another way/.test(refused));
  stopReason = "end_turn";

  r = await call("GET", "/api/me/settings");
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: false });
  r = await call("POST", "/api/me/assistant", { messages: [{ role: "user", content: "hello" }] });
  check("AI help off → assistant refuses", r.status === 409, String(r.status));

  await call("DELETE", "/api/me", { password: "correct horse battery" });
} finally {
  server.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
