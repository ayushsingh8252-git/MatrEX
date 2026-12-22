import { Link } from "react-router";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

/**
 * Public: what MATRIX keeps, who sees it, and how to take it back.
 * Written from what the code does (docs/DPDP-REVIEW.md lists the same items);
 * change it when the code changes. It is a plain-language notice for the
 * beta, not a reviewed legal document.
 */
export default function Privacy() {
  useDocumentTitle("Privacy");
  return (
    <div className="mx-auto max-w-2xl px-5 py-14 text-[14.5px] leading-relaxed text-ink-700">
      <p className="font-mono text-[11px] tracking-[0.14em] text-ink-400 uppercase">Beta · last updated December 2026</p>
      <h1 className="mt-2 font-serif text-[2.2rem] leading-tight text-ink-950">How MATRIX handles your data</h1>
      <p className="mt-4">
        MATRIX is in a small, supervised beta. This page says, in plain words, what it keeps about you, who else sees it, and how to
        download or delete it. It has not been reviewed by a lawyer yet.
      </p>

      <Section title="What MATRIX keeps">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Your account: email address, a password hash (never the password), or your Google account id if you sign in with Google.</li>
          <li>Your profile, resume file, the answers you save for application forms, and the jobs you save or hide.</li>
          <li>Your applications and the agent's runs: each step, what was filled, and what happened after Submit.</li>
          <li>
            Screenshots MATRIX's browser takes of a form it fills for you. They show your answers, contact details included. They are deleted{" "}
            <strong>30 days</strong> after the run ends.
          </li>
          <li>What MATRIX remembers (goals and answers you gave), and your profile's change history (kept two years). You can see and delete these in Settings.</li>
          <li>Assistant chats only if you turn on "Keep my chat history" (kept 90 days after the last message).</li>
          <li>Feedback you send from Settings.</li>
          <li>A log of what MATRIX did for you (Settings → "What MATRIX did for you").</li>
        </ul>
      </Section>

      <Section title="Who else sees it">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Employers</strong> get an application only after you approve that application. Once sent, the employer keeps it under its own
            policy.
          </li>
          <li>
            <strong>AI providers, only if you turn on AI help</strong> (it is off until you do). The text AI (Groq, or Anthropic on deployments set up
            for it) gets profile facts and job details, never your phone number, email address or resume file. Google Gemini reads screenshots of a
            form MATRIX's browser fills, which show your answers and contact details. These providers process data outside India, mainly in the US.
          </li>
          <li>
            <strong>Langfuse</strong>, if the operator turns on AI monitoring, gets facts about each AI call (model, cost, timing, outcome) under a
            pseudonymous id. Not your prompts, replies or screenshots.
          </li>
          <li>
            <strong>Telegram</strong>, only if you connect it, carries the messages you chose to get there.
          </li>
          <li>
            <strong>Hosting.</strong> MATRIX runs on Amazon Web Services. The beta server is in AWS's Sydney (Australia) region, outside India.
          </li>
        </ul>
        <p className="mt-3">MATRIX does not sell your data or show you ads.</p>
      </Section>

      <Section title="Your choices">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Nothing is sent to an employer without your approval, and you can stop a run at any point before Submit.</li>
          <li>Turn AI help on or off at any time in Settings.</li>
          <li>
            <strong>Download</strong> everything MATRIX holds about you as one file: Settings → "Your data &amp; account" → Download my data.
          </li>
          <li>
            <strong>Delete</strong> your account in the same place. Your profile, resume, applications, runs, screenshots and feedback are removed at
            once; the activity log keeps only "what happened when", without who. Copies in the server's backups are kept 7 days, and up to 30 days
            where an off-site (encrypted) backup copy is turned on; deleted data leaves the backups when those copies expire.
          </li>
          <li>Signed in on a device you no longer use? Settings → "Sign out of all devices".</li>
        </ul>
      </Section>

      <Section title="Questions or complaints">
        <p>
          Signed in, use Settings → "Beta feedback": the operator reads every message. Or contact the person who invited you to the beta. Anyone can
          ask MATRIX to stop showing a work contact of theirs at <Link to="/remove-contact" className="underline">/remove-contact</Link>.
        </p>
        <p className="mt-3">MATRIX is for job seekers aged 18 or over.</p>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="font-serif text-[1.35rem] text-ink-950">{title}</h2>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}
