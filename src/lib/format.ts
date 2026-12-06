import type { Job, SalaryRange } from "@/types";

export function formatSalary(s?: SalaryRange): string {
  if (!s) return "Not disclosed";
  if (s.minLpa === s.maxLpa) return `₹${s.minLpa} LPA`;
  return `₹${s.minLpa}–${s.maxLpa} LPA`;
}

export function formatExperience(e: Job["experience"]): string {
  if (!e) return "Experience not stated";
  if (e.max === 0) return "Fresher";
  if (e.max >= 30) return `${e.min}+ yrs`;
  if (e.min === 0) return `0–${e.max} yrs`;
  return `${e.min}–${e.max} yrs`;
}

export function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
