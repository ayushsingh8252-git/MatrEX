/**
 * A stand-in for Groq's streaming chat API, for tests (GROQ_BASE_URL).
 * Replies "Mock answer." plus tags saying which data blocks the system
 * prompt carried, so tests can check what the assistant was given.
 * Usage: node scripts/mock-groq.mjs [port]
 */
import http from "node:http";

const port = Number(process.argv[2] ?? 18090);
http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let system = "";
      try {
        const j = JSON.parse(body);
        system = (j.messages ?? []).filter((m) => m.role === "system").map((m) => m.content).join("\n");
      } catch {}
      const tags = ["memory", "insights", "applications"].filter((t) => system.includes(`<${t}>`)).map((t) => `[${t}]`);
      const text = `Mock answer. ${tags.join(" ")}`.trim();
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of [text.slice(0, 6), text.slice(6)]) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  })
  .listen(port, () => console.log(`mock groq on ${port}`));
