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
      let user = "";
      try {
        const j = JSON.parse(body);
        system = (j.messages ?? []).filter((m) => m.role === "system").map((m) => m.content).join("\n");
        user = (j.messages ?? []).filter((m) => m.role === "user").map((m) => m.content).join("\n");
      } catch {}
      let text;
      if (system.startsWith("You edit a candidate's resume")) {
        // "Change it": drop the last line of the first entry with 2+ lines,
        // and try to sneak a skill into its first line (must be refused).
        const resume = JSON.parse(/<resume>\n([\s\S]*?)\n<\/resume>/.exec(user)?.[1] ?? "[]");
        const entry = resume.flatMap((s) => s.entries).find((e) => e.lines.length >= 2);
        const reply = { note: "Mock change." };
        if (entry) {
          reply.drop = [entry.lines.at(-1).lineId];
          reply.rewrite = { [entry.lines[0].lineId]: `${entry.lines[0].text} using Kubernetes and Terraform` };
        }
        text = JSON.stringify(reply);
      } else if (system.startsWith("You help a candidate improve their own resume")) {
        // Resume suggestions: one line with an added skill (must be refused),
        // one good idea and one with a made-up figure (must be refused).
        const resume = JSON.parse(/<resume>\n([\s\S]*?)\n<\/resume>/.exec(user)?.[1] ?? "[]");
        const weak = resume.flatMap((s) => s.entries).flatMap((e) => e.lines).find((l) => l.weak);
        text = JSON.stringify({
          rewrites: weak ? { [weak.lineId]: `${weak.text} with Kubernetes` } : {},
          ideas: [{ entryId: "", text: "How many people used it? Add the real number." }, { entryId: "", text: "Say you cut costs by 87%." }],
        });
      } else {
        const tags = ["memory", "insights", "applications"].filter((t) => system.includes(`<${t}>`)).map((t) => `[${t}]`);
        text = `Mock answer. ${tags.join(" ")}`.trim();
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of [text.slice(0, 6), text.slice(6)]) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  })
  .listen(port, () => console.log(`mock groq on ${port}`));
