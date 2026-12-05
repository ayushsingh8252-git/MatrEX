import type { Candidate } from "@/types";
import { daysAgo } from "@/lib/date";

/** One demo candidate with a realistic Vadodara technology profile. */
export const demoCandidate: Candidate = {
  id: "cand-demo-01",
  fullName: "Aarav Shah",
  email: "aarav.shah@example.com",
  phone: "+91 98765 43210",
  currentLocation: "Vadodara, Gujarat",
  preferredLocations: ["Vadodara", "Ahmedabad", "Remote"],
  totalExperienceYears: 3.5,
  currentRole: "Full-Stack Developer",
  expectedSalaryLpa: 14,
  headline: "Full-stack developer · React, TypeScript, Node.js · exploring AI products",
  skills: [
    "React",
    "TypeScript",
    "JavaScript",
    "Node.js",
    "Express",
    "PostgreSQL",
    "Python",
    "REST APIs",
    "Docker",
    "AWS",
    "Tailwind CSS",
    "Git",
    "Jest",
  ],
  preferredRoles: ["Full-Stack Developer", "Frontend Engineer", "AI Application Developer"],
  education: [
    {
      degree: "B.Tech, Computer Science & Engineering",
      institution: "The Maharaja Sayajirao University of Baroda",
      year: "2022",
    },
  ],
  resume: { name: "Aarav_Shah_Resume_2026.pdf", sizeKb: 184, uploadedAt: daysAgo(6) },
};

/** Common suggestions for the profile editor. */
export const SKILL_SUGGESTIONS = [
  "React", "TypeScript", "JavaScript", "Node.js", "Python", "Java", "C#", ".NET Core", "Angular",
  "Vue.js", "Next.js", "PostgreSQL", "MongoDB", "SQL Server", "AWS", "Azure", "Docker", "Kubernetes",
  "Terraform", "FastAPI", "Django", "Spring Boot", "LLMs", "RAG", "LangChain", "PyTorch", "Figma",
  "Selenium", "Playwright", "Flutter", "React Native", "Power BI", "C", "C++", "Linux",
];

export const LOCATION_OPTIONS = ["Vadodara", "Ahmedabad", "Gandhinagar", "Surat", "Rajkot", "Remote"];
