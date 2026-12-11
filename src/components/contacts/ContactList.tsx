import { useState } from "react";
import { Check, Copy, ExternalLink, Flag, Link2, Mail, Phone } from "lucide-react";
import { api, ApiError, type CompanyContact, type ContactReportReason } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { formatRelative } from "@/lib/date";
import { hostname } from "@/lib/format";
import { cn } from "@/lib/cn";

const ROLE: Record<CompanyContact["role"], string> = { hr: "HR / careers", founder: "Founder", leadership: "Leadership", general: "Company" };
const ICON = { email: Mail, phone: Phone, linkedin: Link2 };

/** A short intro the candidate can send (their own facts; edit before sending). */
export function introFor(opts: { name: string; role: string; years: number; skills: string[]; company: string; jobTitle?: string; phone?: string; to?: string | null }) {
  const greeting = opts.to ? `Hi ${opts.to.split(" ")[0]},` : `Hi ${opts.company} team,`;
  const about = [opts.role, opts.years > 0 ? `with ${opts.years} years of experience` : "", opts.skills.length ? `in ${opts.skills.slice(0, 3).join(", ")}` : ""].filter(Boolean).join(" ");
  const subject = opts.jobTitle ? `${opts.jobTitle} at ${opts.company}: ${opts.name}` : `Opportunities at ${opts.company}: ${opts.name}`;
  const body = [
    greeting,
    "",
    `I'm ${opts.name}${about ? `, a ${about}` : ""}. ${opts.jobTitle ? `I saw the ${opts.jobTitle} opening at ${opts.company} and I'd like to be considered.` : `I'd like to be considered for roles at ${opts.company}.`}`,
    "",
    "I've attached my resume. Would you have a few minutes for a short call this week?",
    "",
    "Thank you,",
    opts.name,
    opts.phone ?? "",
  ].join("\n").trim();
  return { subject, body };
}

/**
 * A company's published contacts: what each is, where MATRIX found it (a
 * link to the company's own page) and when it was last checked. Copy, open,
 * mark contacted, or report a wrong one.
 */
export function ContactList({
  contacts,
  company,
  jobTitle,
  onChange,
}: {
  contacts: CompanyContact[];
  company: string;
  jobTitle?: string;
  onChange?: (c: CompanyContact) => void;
}) {
  const { candidate, notify } = useAppState();
  const [busy, setBusy] = useState<string>();
  const [reporting, setReporting] = useState<string>();

  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    notify({ tone: "success", title: `${what} copied` });
  };
  const intro = (c: CompanyContact) =>
    introFor({
      name: candidate.fullName,
      role: candidate.currentRole,
      years: candidate.totalExperienceYears,
      skills: candidate.skills,
      company,
      jobTitle,
      phone: candidate.phone,
      to: c.role === "general" ? null : c.personName,
    });
  const mark = async (c: CompanyContact) => {
    setBusy(c.id);
    try {
      if (c.contacted) await api.unmarkContacted(c.id);
      else await api.markContacted(c.id);
      onChange?.({ ...c, contacted: !c.contacted });
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't do that", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(undefined);
    }
  };
  const report = async (c: CompanyContact, reason: ContactReportReason) => {
    setReporting(undefined);
    try {
      await api.reportContact(c.id, reason);
      onChange?.({ ...c, reported: true });
      notify({ tone: "success", title: "Thanks, reported", description: "MATRIX re-checks it on the company's site before showing it again." });
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't report it", description: e instanceof ApiError ? e.message : undefined });
    }
  };

  return (
    <ul className="divide-y divide-ink-100">
      {contacts.map((c) => {
        const Icon = ICON[c.kind];
        const href = c.kind === "email" ? (() => {
          const i = intro(c);
          return `mailto:${c.value}?subject=${encodeURIComponent(i.subject)}&body=${encodeURIComponent(i.body)}`;
        })() : c.kind === "phone" ? `tel:${c.value}` : c.value;
        const shown = c.kind === "linkedin" ? c.value.replace(/^https:\/\/www\.linkedin\.com\//, "linkedin/") : c.kind === "phone" ? c.value.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2") : c.value;
        return (
          <li key={c.id} className={cn("py-2.5", c.reported && "opacity-50")}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Icon className="size-3.5 shrink-0 text-ink-500" />
              <a href={href} target={c.kind === "linkedin" ? "_blank" : undefined} rel="noreferrer" className="font-medium break-all text-ink-900 hover:underline">
                {shown}
              </a>
              <span className="rounded bg-ink-100 px-1.5 text-[10.5px] font-medium text-ink-600">{ROLE[c.role]}</span>
              {c.personName && (
                <span className="text-[12px] text-ink-600">
                  {c.personName}
                  {c.personTitle ? `, ${c.personTitle}` : ""}
                </span>
              )}
            </div>
            <p className="mt-0.5 pl-5 text-[11.5px] text-ink-400">
              Listed on{" "}
              <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline hover:text-ink-700">
                {hostname(c.sourceUrl)}
                {new URL(c.sourceUrl).pathname !== "/" ? new URL(c.sourceUrl).pathname : ""} <ExternalLink className="size-2.5" />
              </a>{" "}
              · checked {formatRelative(c.lastVerifiedAt)}
              {c.kind === "email" && c.domainOk && " · domain accepts mail"}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-3 pl-5 text-[12px]">
              <button onClick={() => copy(c.value, c.kind === "email" ? "Email" : c.kind === "phone" ? "Number" : "Link")} className="inline-flex items-center gap-1 text-ink-500 hover:text-ink-900">
                <Copy className="size-3" /> Copy
              </button>
              {c.kind !== "phone" && (
                <button
                  onClick={() => {
                    const i = intro(c);
                    void copy(c.kind === "email" ? `${i.subject}\n\n${i.body}` : i.body, "Intro message");
                  }}
                  className="text-ink-500 hover:text-ink-900"
                >
                  Copy an intro
                </button>
              )}
              <button disabled={busy === c.id} onClick={() => mark(c)} className={cn("inline-flex items-center gap-1", c.contacted ? "font-medium text-signal-700" : "text-ink-500 hover:text-ink-900")}>
                <Check className="size-3" /> {c.contacted ? "Contacted" : "Mark contacted"}
              </button>
              {!c.reported &&
                (reporting === c.id ? (
                  <span className="inline-flex flex-wrap gap-2 text-ink-500">
                    {(
                      [
                        ["bounced", "Bounced / not working"],
                        ["wrong", "Wrong company"],
                        ["not_hr", "Not the right person"],
                      ] as const
                    ).map(([r, l]) => (
                      <button key={r} onClick={() => report(c, r)} className="underline hover:text-red-600">
                        {l}
                      </button>
                    ))}
                    <button onClick={() => setReporting(undefined)} className="hover:text-ink-900">Cancel</button>
                  </span>
                ) : (
                  <button onClick={() => setReporting(c.id)} className="inline-flex items-center gap-1 text-ink-400 hover:text-red-600">
                    <Flag className="size-3" /> Wrong?
                  </button>
                ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
