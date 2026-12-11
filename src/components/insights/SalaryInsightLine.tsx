import { useAsync } from "@/hooks/useAsync";
import { api } from "@/services/api";
import { payRange, roleKindLabel } from "@/lib/insights";

/** "Typical for Java roles in Ahmedabad: 6–9 LPA (from 23 listings)", or nothing. */
export function SalaryInsightLine({ jobId }: { jobId: string }) {
  const { data } = useAsync(() => api.jobSalaryInsight(jobId), [jobId]);
  if (!data?.salary) return null;
  return (
    <p className="mt-3 text-[12.5px] text-ink-500">
      Typical for {roleKindLabel(data.roleKind)} roles{data.city ? ` in ${data.city}` : ""}:{" "}
      <span className="font-medium text-ink-800">{payRange(data.salary)}</span> (from {data.salary.listings} listings)
    </p>
  );
}
