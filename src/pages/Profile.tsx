import { useState } from "react";
import { useNavigate } from "react-router";
import { ArrowUpRight, Check, CircleDashed, GraduationCap, Mail, MapPin, Pencil, Phone, Plus, Trash2, Briefcase, IndianRupee, Sparkles } from "lucide-react";
import type { Candidate, Education } from "@/types";
import { ApiError, useAppState } from "@/store/AppState";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { profileCompletion } from "@/lib/matching";
import { LOCATION_OPTIONS, SKILL_SUGGESTIONS } from "@/data/candidates";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Chip, Field, Input } from "@/components/ui/Form";
import { MatchRing } from "@/components/ui/MatchRing";
import { ProgressBar } from "@/components/ui/Feedback";
import { TagInput } from "@/components/profile/TagInput";
import { ResumeUpload } from "@/components/profile/ResumeUpload";
import { ResumeStudio } from "@/components/profile/ResumeStudio";
import { GoalsCard } from "@/components/profile/GoalsCard";
import { SkillGapCard } from "@/components/insights/SkillGapCard";
import { initials } from "@/components/layout/Sidebar";
import { cn } from "@/lib/cn";

type Errors = Partial<Record<keyof Candidate, string>>;

function validate(c: Candidate): Errors {
  const e: Errors = {};
  if (!c.fullName.trim()) e.fullName = "Name is required.";
  if (!/^\S+@\S+\.\S+$/.test(c.email)) e.email = "Enter a valid email address.";
  if (c.phone && c.phone.replace(/\D/g, "").length < 10) e.phone = "Enter a valid phone number.";
  if (c.totalExperienceYears < 0 || c.totalExperienceYears > 50) e.totalExperienceYears = "Enter years between 0 and 50.";
  if (c.expectedSalaryLpa !== null && (c.expectedSalaryLpa < 0 || c.expectedSalaryLpa > 500)) e.expectedSalaryLpa = "Enter a realistic amount in LPA.";
  return e;
}

const ROLE_SUGGESTIONS = ["Full-Stack Developer", "Frontend Engineer", "Backend Engineer", "AI Application Developer", "Data Engineer", "QA Engineer", "DevOps Engineer", "Product Designer"];

export default function Profile() {
  useDocumentTitle("Resume & profile");
  const { candidate, settings, saveProfile, uploadResume, removeResume, notify } = useAppState();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Candidate>(candidate);
  const [errors, setErrors] = useState<Errors>({});
  const view = editing ? draft : candidate;
  const completion = profileCompletion(view);

  const set = <K extends keyof Candidate>(k: K, v: Candidate[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const startEdit = () => {
    setDraft(candidate);
    setErrors({});
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    setErrors({});
  };
  const save = async () => {
    const e = validate(draft);
    setErrors(e);
    if (Object.keys(e).length) {
      notify({ tone: "warning", title: "Please fix the highlighted fields" });
      return;
    }
    setSaving(true);
    try {
      await saveProfile(draft);
      setEditing(false);
      notify({ tone: "success", title: "Profile saved", description: "Match scores have been recalculated." });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields as Errors);
      notify({ tone: "warning", title: "Profile not saved", description: err instanceof Error ? err.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const setEducation = (i: number, patch: Partial<Education>) =>
    set("education", draft.education.map((ed, idx) => (idx === i ? { ...ed, ...patch } : ed)));

  return (
    <>
      <PageHeader
        title="Resume & profile"
        description="What MATRIX uses to score jobs and fill in applications. It never invents experience."
        actions={
          editing ? (
            <>
              <Button variant="secondary" onClick={cancel}>Cancel</Button>
              <Button onClick={save} disabled={saving} leftIcon={<Check className="size-4" />}>{saving ? "Saving…" : "Save changes"}</Button>
            </>
          ) : (
            <Button onClick={startEdit} leftIcon={<Pencil className="size-4" />}>Edit profile</Button>
          )
        }
      />

      <ResumeWorkspace
        candidate={candidate}
        aiEnabled={settings.aiDrafts}
        disabled={editing || saving}
        onEdit={() => {
          startEdit();
          document.getElementById("profile-fields")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
        onUpload={async (file) => {
          const ok = await uploadResume(file);
          if (ok) notify({ tone: "success", title: "Resume uploaded", description: "Review detected details below and correct anything that needs your confirmation." });
          return ok;
        }}
        onRemove={async () => {
          const ok = await removeResume();
          if (ok) notify({ title: "Resume removed" });
          return ok;
        }}
        onAsk={(question) => navigate("/assistant", { state: { resumeQuestion: question } })}
        onAddSkills={async (skills) => {
          try {
            await saveProfile({ ...candidate, skills: [...candidate.skills, ...skills] });
            notify({ tone: "success", title: skills.length === 1 ? `Added ${skills[0]}` : `Added ${skills.length} skills`, description: "Your profile is ready to use for application autofill." });
          } catch (err) {
            notify({ tone: "warning", title: "Could not add skills", description: err instanceof Error ? err.message : undefined });
          }
        }}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {/* identity */}
          <Card className="p-5">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-ink-950 text-xl font-semibold text-white">
                {initials(view.fullName)}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-semibold tracking-tight text-ink-950">{view.fullName || "Your name"}</h2>
                <p className="text-[14px] text-ink-500">
                  {view.currentRole || "Current role"} · {view.totalExperienceYears} yrs experience
                </p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-600">
                  <span className="inline-flex items-center gap-1.5"><Mail className="size-3.5 text-ink-400" />{view.email}</span>
                  {view.phone && <span className="inline-flex items-center gap-1.5"><Phone className="size-3.5 text-ink-400" />{view.phone}</span>}
                  <span className="inline-flex items-center gap-1.5"><MapPin className="size-3.5 text-ink-400" />{view.currentLocation}</span>
                </div>
              </div>
            </div>
          </Card>

          <div id="profile-fields" className="scroll-mt-24" />
          <Section title="Personal details" description="How employers and MATRIX can reach you.">
            {editing ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Full name" htmlFor="p-name" error={errors.fullName}>
                  <Input id="p-name" value={draft.fullName} onChange={(e) => set("fullName", e.target.value)} />
                </Field>
                <Field label="Email" htmlFor="p-email" error={errors.email}>
                  <Input id="p-email" type="email" value={draft.email} onChange={(e) => set("email", e.target.value)} />
                </Field>
                <Field label="Phone" htmlFor="p-phone" error={errors.phone}>
                  <Input id="p-phone" type="tel" value={draft.phone} onChange={(e) => set("phone", e.target.value)} />
                </Field>
                <Field label="Current location" htmlFor="p-loc">
                  <Input id="p-loc" value={draft.currentLocation} onChange={(e) => set("currentLocation", e.target.value)} />
                </Field>
              </div>
            ) : (
              <Grid
                items={[
                  ["Full name", view.fullName],
                  ["Email", view.email],
                  ["Phone", view.phone || "—"],
                  ["Current location", view.currentLocation || "—"],
                ]}
              />
            )}
          </Section>

          <Section title="Career" description="Used to match experience requirements and salary ranges.">
            {editing ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Current role" htmlFor="p-role">
                  <Input id="p-role" value={draft.currentRole} onChange={(e) => set("currentRole", e.target.value)} />
                </Field>
                <Field label="Total experience (years)" htmlFor="p-exp" error={errors.totalExperienceYears}>
                  <Input id="p-exp" type="number" min={0} max={50} step={0.5} value={draft.totalExperienceYears} onChange={(e) => set("totalExperienceYears", Number(e.target.value))} />
                </Field>
                <Field label="Expected salary (LPA)" htmlFor="p-sal" error={errors.expectedSalaryLpa}>
                  <Input
                    id="p-sal"
                    type="number"
                    min={0}
                    value={draft.expectedSalaryLpa ?? ""}
                    onChange={(e) => set("expectedSalaryLpa", e.target.value === "" ? null : Number(e.target.value))}
                  />
                </Field>
              </div>
            ) : (
              <Grid
                items={[
                  ["Current role", view.currentRole || "—", <Briefcase key="i" className="size-3.5" />],
                  ["Total experience", `${view.totalExperienceYears} years`],
                  ["Expected salary", view.expectedSalaryLpa ? `₹${view.expectedSalaryLpa} LPA` : "—", <IndianRupee key="r" className="size-3.5" />],
                ]}
              />
            )}
          </Section>

          <Section title="Job preferences" description="Where and what you want to work on next.">
            <div className="space-y-5">
              <Field label="Preferred job locations">
                <div className="flex flex-wrap gap-1.5">
                  {LOCATION_OPTIONS.map((l) =>
                    editing ? (
                      <Chip
                        key={l}
                        active={draft.preferredLocations.includes(l)}
                        onClick={() =>
                          set(
                            "preferredLocations",
                            draft.preferredLocations.includes(l) ? draft.preferredLocations.filter((x) => x !== l) : [...draft.preferredLocations, l],
                          )
                        }
                      >
                        {l}
                      </Chip>
                    ) : view.preferredLocations.includes(l) ? (
                      <Tag key={l}>{l}</Tag>
                    ) : null,
                  )}
                  {!editing && !view.preferredLocations.length && <Empty>No locations selected</Empty>}
                </div>
              </Field>
              <Field label="Preferred roles" htmlFor="p-roles">
                {editing ? (
                  <TagInput id="p-roles" values={draft.preferredRoles} onChange={(v) => set("preferredRoles", v)} suggestions={ROLE_SUGGESTIONS} placeholder="e.g. Frontend Engineer" />
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {view.preferredRoles.length ? view.preferredRoles.map((r) => <Tag key={r}>{r}</Tag>) : <Empty>No roles added</Empty>}
                  </div>
                )}
              </Field>
            </div>
          </Section>

          <Section title="Skills" description={`${view.skills.length} skills · these drive your match scores`}>
            {editing ? (
              <TagInput values={draft.skills} onChange={(v) => set("skills", v)} suggestions={SKILL_SUGGESTIONS} placeholder="Add a skill" />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {view.skills.length ? view.skills.map((s) => <Tag key={s}>{s}</Tag>) : <Empty>No skills added</Empty>}
              </div>
            )}
          </Section>

          <Section
            title="Education"
            action={
              editing && (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Plus className="size-3.5" />}
                  onClick={() => set("education", [...draft.education, { degree: "", institution: "", year: "" }])}
                >
                  Add
                </Button>
              )
            }
          >
            {editing ? (
              <div className="space-y-4">
                {draft.education.map((ed, i) => (
                  <div key={i} className="grid gap-3 rounded-lg border border-ink-200 bg-ink-50/50 p-3 sm:grid-cols-[1.3fr_1.3fr_90px_auto]">
                    <Input aria-label="Degree" placeholder="Degree" value={ed.degree} onChange={(e) => setEducation(i, { degree: e.target.value })} />
                    <Input aria-label="Institution" placeholder="Institution" value={ed.institution} onChange={(e) => setEducation(i, { institution: e.target.value })} />
                    <Input aria-label="Year" placeholder="Year" value={ed.year} onChange={(e) => setEducation(i, { year: e.target.value })} />
                    <Button variant="ghost" aria-label="Remove education" onClick={() => set("education", draft.education.filter((_, idx) => idx !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
                {!draft.education.length && <Empty>No education added yet.</Empty>}
              </div>
            ) : view.education.length ? (
              <ul className="space-y-3">
                {view.education.map((ed, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-50 text-ink-500 ring-1 ring-ink-200">
                      <GraduationCap className="size-4" />
                    </span>
                    <div>
                      <p className="text-[14px] font-medium text-ink-900">{ed.degree || "Degree"}</p>
                      <p className="text-[13px] text-ink-500">
                        {ed.institution} {ed.year && `· ${ed.year}`}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No education added yet.</Empty>
            )}
          </Section>

          {editing && (
            <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-xl border border-ink-200 bg-white/95 p-3 shadow-float backdrop-blur">
              <p className="pl-2 text-[13px] text-ink-600">You have unsaved changes</p>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={cancel}>Cancel</Button>
                <Button onClick={save}>Save changes</Button>
              </div>
            </div>
          )}
        </div>

        {/* right rail */}
        <aside className="space-y-6 xl:sticky xl:top-24 xl:self-start">
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <MatchRing score={completion.percent} size={60} />
              <div>
                <p className="text-[15px] font-semibold text-ink-950">Profile completion</p>
                <p className="text-[13px] text-ink-500">
                  {completion.missing.length ? `${completion.missing.length} items left` : "All set"}
                </p>
              </div>
            </div>
            <ProgressBar value={completion.percent} className="mt-4" />
            {completion.missing.length > 0 && (
              <ul className="mt-4 space-y-1.5">
                {completion.missing.map((m) => (
                  <li key={m} className="flex items-center gap-2 text-[13px] text-ink-600">
                    <CircleDashed className="size-3.5 text-amber-500" /> {m}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <GoalsCard />
          <SkillGapCard />
        </aside>
      </div>
    </>
  );
}

function ResumeWorkspace({
  candidate,
  aiEnabled,
  disabled,
  onUpload,
  onRemove,
  onAsk,
  onAddSkills,
  onEdit,
}: {
  candidate: Candidate;
  aiEnabled: boolean;
  disabled: boolean;
  onEdit: () => void;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
  onAsk: (question: string) => void;
  onAddSkills: (skills: string[]) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const [showStudio, setShowStudio] = useState(false);
  const resume = candidate.resume;
  const submitQuestion = (event: React.FormEvent) => {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    onAsk(`I just uploaded my resume. Please answer this follow-up using my MATRIX profile facts, and point out anything that needs my confirmation: ${text}`);
  };

  return (
    <Card className="mb-6 overflow-hidden">
      <CardHeader
        title="Start with your resume"
        description="MATRIX reads your skills from it. With AI help on, it also fills in blank role, company, experience, education and headline fields."
      />
      <div className="space-y-5 p-5 pt-4">
        <ResumeUpload resume={resume} onUpload={onUpload} onRemove={onRemove} />

        {resume && (
          <>
            <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-ink-950">Profile details ready for applications</h3>
                  <p className="mt-0.5 text-[12px] text-ink-500">Existing details are kept. Check anything MATRIX could not read.</p>
                </div>
                <span className={cn(
                  "rounded-full px-2.5 py-1 text-[12px] font-medium",
                  resume.parseStatus === "parsed" ? "bg-signal-50 text-signal-700" : "bg-amber-50 text-amber-800",
                )}>
                  {resume.parseStatus === "parsed" ? "Resume read" : resume.parseStatus === "unsupported" ? "Format needs review" : "Could not read resume"}
                </span>
              </div>
              {resume.parseStatus === "parsed" ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <SummaryItem label="Headline" value={candidate.headline} onAdd={disabled ? undefined : onEdit} />
                  <SummaryItem label="Role" value={candidate.currentRole} onAdd={disabled ? undefined : onEdit} />
                  <SummaryItem label="Company" value={candidate.currentCompany} onAdd={disabled ? undefined : onEdit} missing="None yet" />
                  <SummaryItem label="Experience" value={candidate.totalExperienceYears ? `${candidate.totalExperienceYears} years` : ""} onAdd={disabled ? undefined : onEdit} missing="None yet" />
                  <SummaryItem label="Education" value={candidate.education.map((e) => [e.degree, e.institution, e.year].filter(Boolean).join(" · ")).join("; ")} onAdd={disabled ? undefined : onEdit} />
                  <SummaryItem label="Phone" value={candidate.phone} onAdd={disabled ? undefined : onEdit} />
                  <div className="sm:col-span-2 lg:col-span-3">
                    <SummaryItem label="Skills on your profile" value={candidate.skills.join(" · ")} missing="None yet. Pick from the skills found below." />
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-[13px] text-ink-600">
                  {resume.parseStatus === "unsupported"
                    ? "This older Word format could not be read. Upload a PDF or DOCX instead."
                    : "Try a text-based PDF or DOCX. Scanned PDFs are read with OCR; if this file still fails, add details in your profile."}
                </p>
              )}
              {resume.parseStatus === "parsed" && !aiEnabled && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink-200 bg-white p-3">
                  <p className="text-[13px] leading-relaxed text-ink-600">
                    AI help is off, so only skills and phone were read. Turn it on to fill in role, company, experience, education and headline too.
                  </p>
                  <ButtonLink to="/settings" variant="secondary" size="sm">AI settings</ButtonLink>
                </div>
              )}
              {resume.parseStatus === "parsed" && (
                <p className="mt-3 text-[12px] text-ink-500">Salary, job preferences and location aren't guessed. Set them below.</p>
              )}
            </div>

            {resume.parseStatus === "parsed" && (
              <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
                <div className="rounded-xl border border-ink-200 p-4">
                  <h3 className="text-[14px] font-semibold text-ink-950">Skills found in the resume</h3>
                  <p className="mt-0.5 text-[12px] text-ink-500">Add any detected skills you want included in your profile.</p>
                  <div className="mt-3">
                    <ResumeSkills candidate={candidate} onAdd={onAddSkills} disabled={disabled} />
                  </div>
                </div>
                <form onSubmit={submitQuestion} className="rounded-xl border border-ink-200 bg-signal-50/40 p-4">
                  <label htmlFor="resume-follow-up" className="text-[14px] font-semibold text-ink-950">Ask a follow-up</label>
                  <p className="mt-0.5 text-[12px] text-ink-500">Ask MATRIX about your profile or what needs your confirmation.</p>
                  <div className="mt-3 flex gap-2">
                    <input
                      id="resume-follow-up"
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      maxLength={1800}
                      placeholder="e.g. What profile details should I check?"
                      className="h-10 min-w-0 flex-1 rounded-lg border border-ink-200 bg-white px-3 text-[13px] text-ink-900 outline-none placeholder:text-ink-400 focus:border-signal-500"
                    />
                    <Button type="submit" disabled={!question.trim()} rightIcon={<ArrowUpRight className="size-3.5" />}>Ask MATRIX</Button>
                  </div>
                  <p className="mt-2 flex items-center gap-1 text-[12px] text-ink-400"><Sparkles className="size-3" /> Continues in Ask MATRIX with your profile context.</p>
                </form>
              </div>
            )}

            <div className="border-t border-ink-100 pt-3">
              <button type="button" onClick={() => setShowStudio((open) => !open)} aria-expanded={showStudio} className="text-[13px] font-medium text-ink-600 underline hover:text-ink-950">
                {showStudio ? "Hide resume tools" : "Open resume editing and ATS tools"}
              </button>
            </div>
            {showStudio && <ResumeStudio resumeKey={resume.uploadedAt} />}
          </>
        )}
      </div>
    </Card>
  );
}

/** One detail read from the resume; a blank one says so plainly and offers to fill it in. */
function SummaryItem({ label, value, missing = "Not in your resume", onAdd }: { label: string; value?: string; missing?: string; onAdd?: () => void }) {
  return (
    <div className="min-w-0 rounded-lg bg-white px-3 py-2.5">
      <p className="text-[12px] font-semibold tracking-wide text-ink-500 uppercase">{label}</p>
      {value ? (
        <p className="mt-1 text-[13px] leading-snug break-words text-ink-800">{value}</p>
      ) : (
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px] leading-snug text-ink-500">
          {missing}
          {onAdd && (
            <button type="button" onClick={onAdd} className="-mx-1 -my-1.5 px-1 py-1.5 font-medium text-ink-900 underline underline-offset-2 hover:text-ink-700">
              Add
            </button>
          )}
        </p>
      )}
    </div>
  );
}

function ResumeSkills({
  candidate,
  onAdd,
  disabled,
}: {
  candidate: Candidate;
  onAdd: (skills: string[]) => Promise<void>;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const resume = candidate.resume;
  if (!resume) return null;
  const have = new Set(candidate.skills.map((s) => s.toLowerCase()));
  const found = resume.extractedSkills ?? [];
  const missing = found.filter((s) => !have.has(s.toLowerCase()));
  const add = async (skills: string[]) => {
    setBusy(true);
    await onAdd(skills);
    setBusy(false);
  };

  if (resume.parseStatus === "unsupported")
    return <p className="text-[13px] text-ink-500">Older .doc files can't be read automatically. Upload a PDF or DOCX to get skill suggestions.</p>;
  if (resume.parseStatus === "failed")
    return (
      <p className="text-[13px] text-ink-500">
        We couldn't read text from this file. Try a text-based PDF or DOCX, or add your details in the profile instead.
      </p>
    );
  if (found.length === 0) return <p className="text-[13px] text-ink-500">No skills from MATRIX's skill list were found in this resume.</p>;

  return (
    <div>
      {missing.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {missing.map((s) => (
              <button
                key={s}
                disabled={busy || disabled}
                onClick={() => add([s])}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-ink-300 bg-white px-2 py-1 text-[13px] text-ink-700 transition hover:border-signal-400 hover:bg-signal-50 hover:text-signal-800 disabled:opacity-50"
                aria-label={`Add ${s} to your skills`}
              >
                <Plus className="size-3" /> {s}
              </button>
            ))}
          </div>
          <Button size="sm" variant="secondary" className="mt-3" disabled={busy || disabled} onClick={() => add(missing)}>
            Add all {missing.length}
          </Button>
        </>
      ) : (
        <p className="flex items-center gap-1.5 text-[13px] text-signal-700">
          <Check className="size-3.5" /> All {found.length} skills found in your resume are in your profile.
        </p>
      )}
      <p className="mt-3 text-[12px] text-ink-500">MATRIX stores extracted profile details and skill names, not the resume text used to read them.</p>
    </div>
  );
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} action={action} />
      <div className="p-5 pt-4">{children}</div>
    </Card>
  );
}

function Grid({ items }: { items: Array<[string, string, React.ReactNode?]> }) {
  return (
    <dl className={cn("grid gap-4", items.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-[12px] text-ink-500">{label}</dt>
          <dd className="mt-0.5 text-[14px] font-medium break-words text-ink-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded-md bg-ink-50 px-2.5 py-1 text-[13px] text-ink-700 ring-1 ring-ink-200 ring-inset">{children}</span>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-ink-400">{children}</p>;
}
