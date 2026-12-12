import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Form";
import { cn } from "@/lib/cn";
import type { ResumeEntry, ResumeReview, ResumeSection } from "@/services/api";

/** Sections a candidate can add, in the order a resume usually has them. */
const ADDABLE: [kind: string, title: string][] = [
  ["summary", "Summary"],
  ["skills", "Technical skills"],
  ["experience", "Work experience"],
  ["projects", "Projects"],
  ["education", "Education"],
  ["certifications", "Certifications"],
  ["achievements", "Achievements"],
];
/** Sections made of separate entries (a job, a project, a degree). */
const HAS_ENTRIES = new Set(["experience", "projects", "education"]);
const HAS_LINK = new Set(["experience", "projects", "certifications"]);

let counter = 0;
const newId = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`;
const emptyEntry = (): ResumeEntry => ({ id: newId(), heading: "", bullets: [{ id: newId(), text: "" }] });

const swap = <T,>(list: T[], i: number, j: number) => {
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

const iconButton = "rounded-md p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-30 disabled:hover:bg-transparent";
const removeButton = "rounded-md p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600";

/** Edits a resume's sections, entries and lines in place. */
export function ResumeEditor({
  sections,
  onChange,
  flagged,
}: {
  sections: ResumeSection[];
  onChange: (s: ResumeSection[]) => void;
  flagged: ResumeReview["slop"]["flagged"];
}) {
  const reasons = new Map(flagged.map((f) => [f.id, f]));
  const setSection = (i: number, patch: Partial<ResumeSection>) => onChange(sections.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const setEntry = (i: number, j: number, patch: Partial<ResumeEntry>) =>
    setSection(i, { entries: sections[i].entries.map((e, k) => (k === j ? { ...e, ...patch } : e)) });
  const addable = ADDABLE.filter(([kind]) => !sections.some((s) => s.kind === kind));

  return (
    <div className="space-y-6">
      {sections.map((s, si) => (
        <section key={s.id} aria-label={s.title}>
          <div className="flex items-center gap-1 border-b border-ink-200 pb-1">
            <input
              value={s.title}
              maxLength={60}
              onChange={(e) => setSection(si, { title: e.target.value })}
              aria-label="Section title"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] font-semibold text-ink-950 focus:outline-none"
            />
            <button className={iconButton} disabled={si === 0} onClick={() => onChange(swap(sections, si, si - 1))} aria-label={`Move ${s.title} up`}>
              <ArrowUp className="size-3.5" />
            </button>
            <button className={iconButton} disabled={si === sections.length - 1} onClick={() => onChange(swap(sections, si, si + 1))} aria-label={`Move ${s.title} down`}>
              <ArrowDown className="size-3.5" />
            </button>
            <button className={removeButton} onClick={() => onChange(sections.filter((_, k) => k !== si))} aria-label={`Remove ${s.title}`}>
              <Trash2 className="size-3.5" />
            </button>
          </div>

          {s.entries.map((e, ei) => (
            <div key={e.id} id={`entry-${e.id}`} className={cn("mt-3 scroll-mt-28", HAS_ENTRIES.has(s.kind) && "rounded-lg border border-ink-200/80 p-3")}>
              {(HAS_ENTRIES.has(s.kind) || e.heading) && (
                <div className="mb-2 flex items-start gap-1">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Input
                      value={e.heading}
                      maxLength={200}
                      onChange={(ev) => setEntry(si, ei, { heading: ev.target.value })}
                      placeholder={s.kind === "projects" ? "Project name | tools used" : s.kind === "education" ? "Degree, college · 2018 – 2022" : "Role, company · Jan 2022 – Present · City"}
                      aria-label={`Heading in ${s.title}`}
                      className="h-9 text-[13px] font-medium"
                    />
                    {HAS_LINK.has(s.kind) && (s.kind === "projects" || e.link !== undefined) && (
                      <Input
                        value={e.link ?? ""}
                        maxLength={200}
                        onChange={(ev) => setEntry(si, ei, { link: ev.target.value })}
                        placeholder="Link: github.com/you/project or its live address"
                        aria-label={`Link for ${e.heading || "this project"}`}
                        className="h-8 text-[12.5px]"
                      />
                    )}
                  </div>
                  <button className={removeButton} onClick={() => setSection(si, { entries: s.entries.filter((_, k) => k !== ei) })} aria-label="Remove this entry">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              )}
              <ul className="space-y-1.5">
                {e.bullets.map((b, bi) => {
                  const flag = reasons.get(b.id);
                  const shown = flag && flag.text === b.text.trim() ? flag : undefined;
                  return (
                    <li key={b.id} id={`line-${b.id}`} className="scroll-mt-28">
                      <div className="flex items-start gap-1">
                        <textarea
                          value={b.text}
                          maxLength={600}
                          rows={Math.max(1, Math.min(5, Math.ceil(b.text.length / 78)))}
                          onChange={(ev) => setEntry(si, ei, { bullets: e.bullets.map((x, k) => (k === bi ? { ...x, text: ev.target.value.replace(/\n/g, " ") } : x)) })}
                          aria-label={`Line in ${s.title}`}
                          placeholder={s.kind === "skills" ? "Languages: Java, Python, SQL" : "What you did, with what, and the result"}
                          className={cn(
                            "min-w-0 flex-1 resize-y rounded-lg border px-2.5 py-1.5 text-[13px] text-ink-800 focus:border-ink-400 focus:outline-none",
                            shown ? "border-amber-300 bg-amber-50/50" : "border-ink-200 bg-white",
                          )}
                        />
                        <button className={removeButton} onClick={() => setEntry(si, ei, { bullets: e.bullets.filter((_, k) => k !== bi) })} aria-label="Remove line">
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                      {shown && <p className="mt-0.5 pl-1 text-[11.5px] text-amber-800">{shown.reasons.join(" · ")}</p>}
                    </li>
                  );
                })}
              </ul>
              <button
                onClick={() => setEntry(si, ei, { bullets: [...e.bullets, { id: newId(), text: "" }] })}
                className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-ink-500 hover:text-ink-900"
              >
                <Plus className="size-3" /> Add a line
              </button>
            </div>
          ))}
          {(HAS_ENTRIES.has(s.kind) || s.entries.length === 0) && (
            <Button size="sm" variant="secondary" className="mt-3" leftIcon={<Plus className="size-3.5" />} onClick={() => setSection(si, { entries: [...s.entries, emptyEntry()] })}>
              {s.kind === "projects" ? "Add a project" : s.kind === "education" ? "Add a degree" : s.kind === "experience" ? "Add a job" : "Add an entry"}
            </Button>
          )}
        </section>
      ))}

      {addable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
          <span className="text-[12.5px] text-ink-500">Add a section:</span>
          {addable.map(([kind, title]) => (
            <button
              key={kind}
              onClick={() => onChange([...sections, { id: newId(), kind, title, entries: [emptyEntry()] }])}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-ink-200 bg-white px-2.5 text-[12.5px] font-medium text-ink-600 hover:border-ink-300 hover:text-ink-900"
            >
              <Plus className="size-3" /> {title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const linkish = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i;

/** Drops what's still empty (and links still being typed), so it can be checked or saved. */
export function tidy(sections: ResumeSection[], keepBadLinks = false): ResumeSection[] {
  return sections
    .map((s) => ({
      ...s,
      title: s.title.trim() || "Section",
      entries: s.entries
        .map((e) => {
          const link = e.link?.trim();
          const { link: _old, ...rest } = e;
          const bullets = e.bullets.map((b) => ({ ...b, text: b.text.trim() })).filter((b) => b.text);
          return { ...rest, heading: e.heading.trim(), bullets, ...(link && (keepBadLinks || linkish.test(link)) ? { link } : {}) };
        })
        .filter((e) => e.heading || e.bullets.length > 0),
    }))
    .filter((s) => s.entries.length > 0);
}

export const isWebAddress = (s: string) => linkish.test(s.trim());
