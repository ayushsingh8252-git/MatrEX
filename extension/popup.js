import { matrixFill } from "./fill.js";
import { client, fillTab } from "./flow.js";

const $ = (id) => document.getElementById(id);
const show = (id) => ["connect", "main", "result"].forEach((s) => ($(s).hidden = s !== id));
const error = (msg) => {
  $("error").hidden = !msg;
  $("error").textContent = msg || "";
};

let settings = await chrome.storage.local.get(["base", "token", "name"]);
let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
// Pages already filled per run, for multi-page applications (Workday).
let { pages = {} } = await chrome.storage.local.get("pages");

async function start() {
  error("");
  if (!settings.token) {
    if (settings.base) $("base").value = settings.base;
    return show("connect");
  }
  $("who").textContent = settings.name || "";
  show("main");
  try {
    const runs = await client(settings.base, settings.token).runs(tab?.url);
    renderRuns(runs);
  } catch (e) {
    if (e.status === 401) await forget();
    error(e.message);
  }
}

function renderRuns(runs) {
  const list = $("runs");
  list.replaceChildren();
  $("empty").hidden = runs.length > 0;
  for (const r of runs) {
    const card = document.createElement("div");
    card.className = "run" + (r.matches ? " here" : "");
    const h = document.createElement("h3");
    h.textContent = r.jobTitle;
    if (r.matches) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = "This site";
      h.append(b);
    }
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = r.status === "handoff" ? r.company : `${r.company} · approve the answers in MATRIX first`;
    const btn = document.createElement("button");
    const done = pages[r.id] || 0;
    btn.textContent = done ? `Fill page ${done + 1}` : "Fill this form";
    btn.disabled = r.status !== "handoff";
    btn.onclick = () => fill(r, btn);
    card.append(h, p, btn);
    list.append(card);
  }
}

async function fill(run, btn) {
  error("");
  const before = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Filling…";
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); // the page may have moved on (Next)
    const api = client(settings.base, settings.token);
    const inject = async (input) => {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: matrixFill, args: [input] });
      if (!res || !res.result) throw new Error("This page can't be filled (browser pages and the Chrome Web Store are off limits).");
      return res.result;
    };
    const step = (pages[run.id] || 0) + 1;
    const out = await fillTab(api, run.id, tab.url, inject, step);
    pages = { ...pages, [run.id]: step };
    await chrome.storage.local.set({ pages });
    $("result-title").textContent = `${step > 1 ? `Page ${step}: f` : "F"}illed ${out.filled.length} field${out.filled.length === 1 ? "" : "s"}${out.resume ? " and attached your resume" : ""}`;
    const items = out.left.length ? out.left.map((l) => `Left for you: ${l}`) : ["Every field we found is filled."];
    if (out.resumeProblem) items.unshift(`Resume not attached: ${out.resumeProblem}`);
    $("result-list").replaceChildren(
      ...items.map((t) => {
        const li = document.createElement("li");
        li.textContent = t;
        return li;
      }),
    );
    $("live").href = `${settings.base.replace(/\/+$/, "")}/agent/${run.id}`;
    // Multi-page forms: after pressing Next on the page, fill the next one.
    $("again").textContent = `Fill page ${step + 1}`;
    $("again").onclick = () => fill(run, $("again"));
    $("submitted").disabled = false;
    $("submitted").onclick = async () => {
      $("submitted").disabled = true;
      try {
        await api.confirm(run.id);
        delete pages[run.id];
        await chrome.storage.local.set({ pages });
        $("result-title").textContent = "Recorded as submitted. Good luck!";
      } catch (e) {
        error(e.message);
        $("submitted").disabled = false;
      }
    };
    show("result");
  } catch (e) {
    error(e.message);
    btn.disabled = false;
    btn.textContent = before;
  }
}

async function forget() {
  await chrome.storage.local.remove(["token", "name"]);
  settings = { base: settings.base };
}

$("connect-btn").onclick = async () => {
  error("");
  const base = $("base").value.trim().replace(/\/+$/, "");
  const token = $("code").value.trim();
  let origin;
  try {
    origin = new URL(base).origin;
  } catch {
    return error("Enter the MATRIX address, like https://matrix.example.com.");
  }
  // Ask for access to MATRIX only (not to every site).
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) return error("The extension needs access to your MATRIX address to connect.");
  try {
    const me = await client(base, token).me();
    settings = { base, token, name: me.name };
    await chrome.storage.local.set(settings);
    start();
  } catch (e) {
    error(e.message);
  }
};
$("disconnect").onclick = async () => {
  await forget();
  start();
};
$("back").onclick = start;

start();
