import { useState } from "react";
import type { Company, JobCategory, JobType, WorkMode } from "@/types";
import {
  DATE_OPTIONS,
  EXPERIENCE_OPTIONS,
  SALARY_OPTIONS,
  type DatePosted,
  type ExperienceBand,
  type JobFilters,
} from "@/lib/jobFilters";
import { JOB_CATEGORIES, JOB_TYPES, WORK_MODES } from "@/data/jobs";
import { Chip, Select, Switch } from "@/components/ui/Form";
import { cn } from "@/lib/cn";

interface Props {
  filters: JobFilters;
  onChange: (patch: Partial<JobFilters>) => void;
  companies: Company[];
  skills: string[];
  locations: string[];
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function JobFiltersPanel({ filters: f, onChange, companies, skills, locations }: Props) {
  const [showAllSkills, setShowAllSkills] = useState(false);
  const visibleSkills = showAllSkills ? skills : skills.slice(0, 10);

  return (
    <div className="space-y-6">
      <Group label="Location">
        <div className="flex flex-wrap gap-1.5">
          {locations.map((l) => (
            <Chip key={l} active={f.locations.includes(l)} onClick={() => onChange({ locations: toggle(f.locations, l) })}>
              {l}
            </Chip>
          ))}
        </div>
        <p className="mt-3 mb-1.5 text-[11.5px] text-ink-500">Work mode</p>
        <div className="flex flex-wrap gap-1.5">
          {WORK_MODES.map((m: WorkMode) => (
            <Chip key={m} active={f.workModes.includes(m)} onClick={() => onChange({ workModes: toggle(f.workModes, m) })}>
              {m}
            </Chip>
          ))}
        </div>
      </Group>

      <Group label="Experience" htmlFor="f-exp">
        <Select id="f-exp" value={f.experience} onChange={(e) => onChange({ experience: e.target.value as ExperienceBand })}>
          {EXPERIENCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Group>

      <Group label="Job type">
        <div className="flex flex-wrap gap-1.5">
          {JOB_TYPES.map((t: JobType) => (
            <Chip key={t} active={f.types.includes(t)} onClick={() => onChange({ types: toggle(f.types, t) })}>
              {t}
            </Chip>
          ))}
        </div>
      </Group>

      <Group label="Category">
        <div className="flex flex-wrap gap-1.5">
          {JOB_CATEGORIES.map((c: JobCategory) => (
            <Chip key={c} active={f.categories.includes(c)} onClick={() => onChange({ categories: toggle(f.categories, c) })}>
              {c}
            </Chip>
          ))}
        </div>
      </Group>

      <Group label="Skills" hint={f.skills.length > 1 ? "Showing jobs that need all selected skills" : undefined}>
        <div className="flex flex-wrap gap-1.5">
          {visibleSkills.map((s) => (
            <Chip key={s} active={f.skills.includes(s)} onClick={() => onChange({ skills: toggle(f.skills, s) })}>
              {s}
            </Chip>
          ))}
        </div>
        {skills.length > 10 && (
          <button onClick={() => setShowAllSkills((v) => !v)} className="mt-2 text-[12.5px] font-medium text-ink-600 hover:text-ink-950">
            {showAllSkills ? "Show fewer" : `Show ${skills.length - 10} more`}
          </button>
        )}
      </Group>

      <Group label="Minimum salary" htmlFor="f-sal">
        <Select id="f-sal" value={f.minSalary} onChange={(e) => onChange({ minSalary: Number(e.target.value) })}>
          {SALARY_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s === 0 ? "Any salary" : `₹${s}+ LPA`}
            </option>
          ))}
        </Select>
      </Group>

      <Group label="Company" htmlFor="f-company">
        <Select id="f-company" value={f.companyId} onChange={(e) => onChange({ companyId: e.target.value })}>
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Group>

      <Group label="Date posted" htmlFor="f-date">
        <Select id="f-date" value={f.datePosted} onChange={(e) => onChange({ datePosted: e.target.value as DatePosted })}>
          {DATE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Group>

      <div className="flex items-center justify-between rounded-lg border border-ink-200 bg-white px-3 py-2.5">
        <span className="text-[13px] text-ink-700">Include closed listings</span>
        <Switch label="Include closed listings" checked={f.includeClosed} onChange={(v) => onChange({ includeClosed: v })} />
      </div>
    </div>
  );
}

function Group({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(className)}>
      <label htmlFor={htmlFor} className="mb-2 block font-mono text-[10.5px] font-medium tracking-[0.14em] text-ink-500 uppercase">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-[11.5px] text-ink-500">{hint}</p>}
    </div>
  );
}
