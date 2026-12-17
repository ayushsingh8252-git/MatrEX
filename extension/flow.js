/**
 * The extension's calls to MATRIX and the fill flow, free of chrome.* APIs so
 * scripts/extension-e2e.mjs can run the same code.
 */

export function client(base, token) {
  const root = base.replace(/\/+$/, "") + "/api";
  async function call(method, path, body) {
    const headers = { authorization: `Bearer ${token}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(root + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) {
      let message = `MATRIX answered ${res.status}`;
      try {
        message = (await res.json()).error.message;
      } catch {
        /* not JSON */
      }
      const err = new Error(res.status === 401 ? "The connection code is no longer valid. Connect again." : message);
      err.status = res.status;
      throw err;
    }
    return res;
  }
  const json = (p) => p.then((r) => r.json());
  return {
    me: () => json(call("GET", "/ext/me")),
    runs: (url) => json(call("GET", `/ext/runs?url=${encodeURIComponent(url || "")}`)),
    plan: (id) => json(call("GET", `/ext/runs/${id}/fill`)),
    async resume(runId) {
      // The resume chosen for this application: tailored, or the uploaded one.
      const r = await call("GET", runId ? `/ext/resume?run=${encodeURIComponent(runId)}` : "/ext/resume");
      const bytes = new Uint8Array(await r.arrayBuffer());
      return { type: r.headers.get("content-type") || "application/pdf", base64: toBase64(bytes) };
    },
    map: (id, labels) => json(call("POST", `/ext/runs/${id}/map`, { labels })),
    report: (id, body) => json(call("POST", `/ext/runs/${id}/report`, body)),
    confirm: (id) => json(call("POST", `/ext/runs/${id}/confirm`)),
  };
}

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Fills the open tab for one approved run and reports it to MATRIX.
 * `inject(input)` runs matrixFill(input) in the tab and returns its result.
 * `step`: which page of a multi-page application this is (Workday's wizard),
 * counted from 1.
 */
export async function fillTab(api, runId, tabUrl, inject, step = 1) {
  const plan = await api.plan(runId);
  const resume = plan.resume ? { name: plan.resume, ...(await api.resume(runId)) } : null;
  const first = await inject({ fields: plan.fields, resume });
  let filled = first.filled;
  let left = first.left;
  // Labels no rule matched: ask MATRIX (Claude) which saved answer they mean.
  // Only keys come back; the values are still the approved answers.
  if (plan.ai && first.unmatched.length) {
    const { mapping } = await api.map(runId, first.unmatched);
    if (mapping && Object.keys(mapping).length) {
      const second = await inject({ fields: plan.fields, mapping });
      filled = filled.concat(second.filled);
      left = second.left;
    }
  }
  const run = await api.report(runId, {
    page: tabUrl,
    step,
    filled: filled.map(({ label, key, how }) => ({ label, key, how })),
    left,
    resume: first.resume,
  });
  return { filled, left, resume: first.resume, resumeProblem: first.resumeProblem, run };
}
