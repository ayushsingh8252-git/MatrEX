/** Plain names for the role kinds market stats are grouped by. */
const ROLE_KIND: Record<string, string> = {
  frontend: "frontend", backend: "backend", fullstack: "full-stack", node: "Node.js", java: "Java", python: "Python",
  php: "PHP", dotnet: ".NET", golang: "Go", mobile: "mobile", qa: "QA and testing", devops: "DevOps", ai: "AI and ML",
  data: "data", embedded: "embedded", hardware: "hardware", mechanical: "mechanical", design: "design", analyst: "analyst",
  product: "product", project: "project management", sales: "sales", marketing: "marketing", content: "content",
  recruiting: "recruiting", hr: "HR", finance: "finance", support: "support", security: "security", erp: "ERP",
};

export function roleKindLabel(kind: string): string {
  return ROLE_KIND[kind] ?? kind;
}

/** "6–9 LPA" from p25 and p75. */
export function payRange(s: { p25: number; p75: number }): string {
  const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return s.p25 === s.p75 ? `${f(s.p25)} LPA` : `${f(s.p25)}–${f(s.p75)} LPA`;
}
