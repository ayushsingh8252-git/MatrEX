/**
 * A practice careers site, to watch the agent and MATRIX's cloud browser
 * apply without sending anything to a real company.
 *
 *   docker compose --profile worker up -d     (WORKER_TOKEN and WORKER_ALLOW_HOSTS=host.docker.internal in .env)
 *   node scripts/demo-site.mjs
 *
 * Adds "Demo Careers (practice)" with three jobs to the directory, serves their
 * pages on port 8097 and prints every application it receives. Ctrl+C
 * removes them again.
 *   - "Practice: Frontend Developer": the button says "I'm interested" and the
 *     thank-you page uses unusual words (the AI finds and reads them).
 *   - "Practice: Backend Developer": a plain form with a usual confirmation.
 *   - "Practice: Support Engineer": the form has a practice "I'm not a robot"
 *     box, ticked by you in MATRIX's live view before it's sent.
 */
import http from "node:http";
import { execFileSync } from "node:child_process";

const SITE = "http://host.docker.internal:8097";
const CO = "demo-careers-practice";
const psql = (sql) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();

const style = `<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1e293b}
.field{margin:14px 0}label{display:block;font-weight:600;margin-bottom:4px}input,select,textarea{width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:6px}
button,.cta{background:#4f46e5;color:#fff;border:0;padding:12px 20px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block}nav a{margin-right:14px}</style>`;
const ROLE = { frontend: "Frontend Developer", backend: "Backend Developer", support: "Support Engineer" };
// A practice "I'm not a robot" box that works like the real one: once ticked
// it puts a token in the form. (Google's own test box refuses this hostname.)
const robotCheck = `<div class="field"><div class="g-recaptcha" style="width:300px;height:74px;border:1px solid #d3d3d3;border-radius:3px;background:#f9f9f9;display:flex;align-items:center;gap:12px;padding:0 12px;box-sizing:border-box;cursor:pointer;box-shadow:0 0 4px rgba(0,0,0,.08)"
    onclick="const b=this.querySelector('b');if(b.dataset.on)return;b.dataset.on=1;b.style.borderColor='#4f46e5';setTimeout(()=>{b.textContent='✓';b.style.color='#16a34a';b.style.borderColor='transparent';this.querySelector('textarea').value='practice-token-'+Date.now()},700)">
    <b style="width:26px;height:26px;border:2px solid #c1c1c1;border-radius:2px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:22px"></b>
    <span style="font-size:14px">I'm not a robot</span><small style="margin-left:auto;color:#94a3b8;font-size:10px">practice</small>
    <textarea name="g-recaptcha-response" style="display:none"></textarea></div></div>`;
const form = (n) => `<!doctype html><html><head><title>Apply · Demo Careers</title>${style}</head><body>
<h1>Apply: ${ROLE[n] || "Developer"}</h1>
<form method="post" action="/apply/${n}" enctype="multipart/form-data">
  <div class="field"><label for="name">Full name *</label><input id="name" name="name" required></div>
  <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
  <div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
  <div class="field"><label for="notice">Notice period</label>
    <select id="notice" name="notice"><option value="">Select</option><option value="0">Immediate</option><option value="15">15 days</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option></select></div>
  <div class="field"><label for="ctc">Current CTC (LPA)</label><input id="ctc" name="ctc"></div>
  <div class="field"><label for="linkedin">LinkedIn profile</label><input id="linkedin" name="linkedin"></div>
  <div class="field"><label for="cv">Resume *</label><input id="cv" name="cv" type="file" required></div>
  ${n === "support" ? robotCheck : ""}
  <button type="submit">Submit application</button>
</form></body></html>`;

function parseMultipart(body) {
  const text = body.toString("latin1");
  const out = {};
  for (const m of text.matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n--/g)) {
    out[m[1]] = m[2] !== undefined ? `(file) ${m[2]}` : m[3];
  }
  return out;
}

const site = http.createServer((req, res) => {
  let body = Buffer.alloc(0);
  req.on("data", (c) => (body = Buffer.concat([body, c])));
  req.on("end", () => {
    const url = new URL(req.url, SITE);
    const n = url.pathname.split("/").pop();
    res.setHeader("content-type", "text/html; charset=utf-8");
    console.log(`${new Date().toLocaleTimeString()}  ${req.method} ${url.pathname}`);
    if (req.method === "POST" && url.pathname.startsWith("/apply/")) {
      const got = parseMultipart(body);
      if ("g-recaptcha-response" in got) got["g-recaptcha-response"] = got["g-recaptcha-response"] ? "(ticked)" : "(not ticked)";
      console.log("\n  ✉  Application received:\n" + Object.entries(got).map(([k, v]) => `     ${k}: ${v}`).join("\n") + "\n");
      return res.end(
        n === "frontend"
          ? `<!doctype html><title>Demo Careers</title>${style}<h1>We got it!</h1><p>Our recruiters will review your profile within 5 working days and write to you by email.</p>`
          : `<!doctype html><title>Demo Careers</title>${style}<h1>Thank you for applying!</h1><p>We have received your application.</p>`,
      );
    }
    if (url.pathname === "/jobs/frontend") {
      return res.end(`<!doctype html><html><head><title>Frontend Developer · Demo Careers</title>${style}</head><body>
<nav><a href="/">Careers home</a><a href="/login">Sign in</a></nav>
<h1>Frontend Developer</h1><p>Vadodara · Full-time · 1–4 years</p>
<p>Build React and TypeScript screens for our customers. This is a practice job on your own computer.</p>
<p><a class="cta" href="/apply/frontend">I'm interested</a></p></body></html>`);
    }
    if (url.pathname.startsWith("/apply/")) return res.end(form(n));
    res.statusCode = 404;
    res.end("Practice site: nothing here.");
  });
});

const cleanup = () => {
  try {
    psql(`DELETE FROM companies WHERE id = '${CO}'`);
    console.log("\nRemoved the practice company and its jobs.");
  } catch {}
  process.exit(0);
};
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

await new Promise((r) => site.listen(8097, "0.0.0.0", r));
psql(`DELETE FROM companies WHERE id = '${CO}'`);
psql(
  `INSERT INTO companies (id, name, initials, tint, website, career_page_status, industry, presence, headquarters, description, verified_on, city) ` +
    `VALUES ('${CO}', 'Demo Careers (practice)', 'DC', '#4f46e5', '${SITE}', 'not_verified', 'Software', 'Office', 'Vadodara', 'A practice company on your own computer. Applications go nowhere.', current_date, 'Vadodara')`,
);
for (const [id, title, url, summary] of [
  ["frontend", "Practice: Frontend Developer", `${SITE}/jobs/frontend`, "Build React and TypeScript screens. Practice job: applications stay on your computer."],
  ["backend", "Practice: Backend Developer", `${SITE}/apply/backend`, "Build APIs in Node.js and PostgreSQL. Practice job: applications stay on your computer."],
  ["support", "Practice: Support Engineer", `${SITE}/apply/support`, "Help customers with our product. The form has an I''m not a robot box (a practice one). Practice job: applications stay on your computer."],
]) {
  psql(
    `INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, summary, source_url, posted_at, first_discovered_at, last_checked_at, status, verification) ` +
      `VALUES ('${CO}-${id}', '${CO}', '${title}', 'Engineering', 'Full-time', 'On-site', 'Vadodara', 0, 5, '${summary}', '${url}', now(), now(), now(), 'open', 'live')`,
  );
}
console.log(`Practice careers site on http://localhost:8097 (the browser opens it as ${SITE}).`);
console.log(`Added "Demo Careers (practice)" with three jobs. Search "Practice" on the Jobs page.`);
console.log(`"Practice: Support Engineer" has an "I'm not a robot" box: tick it in MATRIX's live view.`);
console.log("Applications it receives are printed here. Ctrl+C to stop and remove them.\n");
