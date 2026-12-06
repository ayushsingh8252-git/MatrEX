import type { Job, JobCategory, JobType, WorkMode, SalaryRange } from "@/types";
import { companyById } from "./companies";
import { daysAgo, hoursAgo } from "@/lib/date";

/**
 * DEMO JOB LISTINGS
 *
 * Every record below is SIMULATED (`verification: "demo"`). They are written to
 * resemble the kind of roles these companies hire for, but they are NOT
 * verified live vacancies. The UI labels them as demo data everywhere.
 *
 * `sourceUrl` points to the company's verified career page, which is where the
 * future Job Discovery Agent would monitor for real openings. Companies without
 * a verified career page have no demo listings.
 */

const RESPONSIBILITIES: Record<JobCategory, string[]> = {
  // live listings only; no demo jobs use this category
  "Business & Operations": [],
  Engineering: [
    "Design, build and ship features end-to-end with the product team",
    "Write clean, tested and well-documented code",
    "Participate in code reviews and architecture discussions",
    "Improve performance, reliability and developer experience",
  ],
  "Data & AI": [
    "Build and evaluate ML / LLM-powered features for production",
    "Design data pipelines and retrieval workflows",
    "Monitor model quality, latency and cost",
    "Collaborate with engineers to integrate models into products",
  ],
  Quality: [
    "Own test strategy for features from planning to release",
    "Build and maintain automated test suites",
    "Report, triage and verify defects with engineering",
    "Track quality metrics across releases",
  ],
  Design: [
    "Run discovery with users and stakeholders",
    "Create flows, wireframes and high-fidelity UI",
    "Maintain and extend the design system",
    "Partner with engineers through implementation",
  ],
  "Product & Analysis": [
    "Gather and document business requirements",
    "Translate requirements into user stories and acceptance criteria",
    "Coordinate with engineering, QA and clients across sprints",
    "Analyse data to inform roadmap decisions",
  ],
  "DevOps & Cloud": [
    "Maintain CI/CD pipelines and cloud infrastructure",
    "Automate provisioning with infrastructure-as-code",
    "Improve observability, alerting and incident response",
    "Harden security and cost-efficiency of environments",
  ],
  "Sales & Growth": [
    "Generate and qualify new business opportunities",
    "Run campaigns across search, social and outbound",
    "Prepare proposals and presentations for prospects",
    "Report pipeline and growth metrics weekly",
  ],
  Embedded: [
    "Develop firmware and embedded software in C/C++",
    "Bring up hardware and debug at board level",
    "Optimise for memory, power and real-time constraints",
    "Write unit and integration tests for embedded modules",
  ],
};

interface Seed {
  id: string;
  companyId: string;
  title: string;
  category: JobCategory;
  exp: [number, number];
  salary?: [number, number];
  skills: string[];
  summary: string;
  posted: number; // days ago
  type?: JobType;
  workMode?: WorkMode;
  location?: string;
  status?: Job["status"];
}

function build(s: Seed): Job {
  const company = companyById.get(s.companyId);
  if (!company) throw new Error(`Unknown company ${s.companyId} for job ${s.id}`);
  const salary: SalaryRange | undefined = s.salary ? { minLpa: s.salary[0], maxLpa: s.salary[1] } : undefined;
  return {
    id: s.id,
    companyId: s.companyId,
    title: s.title,
    category: s.category,
    type: s.type ?? "Full-time",
    workMode: s.workMode ?? "On-site",
    location: s.location ?? "Vadodara, Gujarat",
    experience: { min: s.exp[0], max: s.exp[1] },
    salary,
    skills: s.skills,
    summary: s.summary,
    responsibilities: RESPONSIBILITIES[s.category],
    sourceUrl: company.careerPageUrl || company.website,
    postedAt: daysAgo(s.posted),
    firstDiscoveredAt: daysAgo(Math.max(0, s.posted - 0.4), 14),
    lastCheckedAt: hoursAgo(1 + (s.id.length % 5)),
    status: s.status ?? "open",
    verification: "demo",
  };
}

const seeds: Seed[] = [
  // L&T Technology Services
  { id: "j-ltts-01", companyId: "ltts", title: "Embedded Software Engineer — Automotive", category: "Embedded", exp: [3, 6], salary: [8, 14], skills: ["C", "C++", "AUTOSAR", "RTOS", "CAN"], summary: "Develop embedded software for automotive ECUs as part of a global engineering programme, working across requirements, implementation and validation.", posted: 2 },
  { id: "j-ltts-02", companyId: "ltts", title: "Data Engineer — Digital Manufacturing", category: "Data & AI", exp: [4, 8], salary: [12, 20], skills: ["Python", "Spark", "SQL", "Azure", "Databricks"], summary: "Build data platforms that connect plant-floor systems with analytics for manufacturing clients.", posted: 5, workMode: "Hybrid" },
  { id: "j-ltts-03", companyId: "ltts", title: "Machine Learning Engineer — Computer Vision", category: "Data & AI", exp: [2, 5], salary: [10, 18], skills: ["Python", "PyTorch", "OpenCV", "Docker"], summary: "Train and deploy vision models for inspection and quality use cases in engineering products.", posted: 9 },

  // Rishabh Software
  { id: "j-rs-01", companyId: "rishabh-software", title: "Senior React Developer", category: "Engineering", exp: [4, 7], salary: [12, 18], skills: ["React", "TypeScript", "Redux", "REST APIs", "Jest"], summary: "Lead front-end development for enterprise web applications delivered to global clients.", posted: 1 },
  { id: "j-rs-02", companyId: "rishabh-software", title: ".NET Core Developer", category: "Engineering", exp: [2, 5], salary: [6, 11], skills: ["C#", ".NET Core", "SQL Server", "Azure", "REST APIs"], summary: "Build and maintain backend services and APIs on the Microsoft stack.", posted: 4 },
  { id: "j-rs-03", companyId: "rishabh-software", title: "Azure Data Engineer", category: "Data & AI", exp: [4, 8], salary: [12, 20], skills: ["Azure", "Data Factory", "SQL", "Python", "Power BI"], summary: "Design cloud data pipelines and analytics solutions for enterprise customers.", posted: 12, workMode: "Hybrid" },

  // Mastercard
  { id: "j-mc-01", companyId: "mastercard", title: "Software Engineer II — Java", category: "Engineering", exp: [3, 6], salary: [18, 28], skills: ["Java", "Spring Boot", "Microservices", "PostgreSQL", "Kafka"], summary: "Build high-availability services for payment products used by issuers and merchants.", posted: 3, workMode: "Hybrid" },
  { id: "j-mc-02", companyId: "mastercard", title: "Senior Software Engineer in Test", category: "Quality", exp: [5, 9], salary: [20, 32], skills: ["Java", "Selenium", "REST Assured", "CI/CD", "Cucumber"], summary: "Own test automation for payment APIs and partner integrations.", posted: 8, workMode: "Hybrid" },

  // MRI Software
  { id: "j-mri-01", companyId: "mri-software", title: "Software Engineer III — .NET Core & Angular", category: "Engineering", exp: [4, 7], salary: [14, 22], skills: ["C#", ".NET Core", "Angular", "TypeScript", "SQL Server"], summary: "Develop features for real estate and property management platforms across the full stack.", posted: 2, workMode: "Hybrid" },
  { id: "j-mri-02", companyId: "mri-software", title: "DevOps Engineer", category: "DevOps & Cloud", exp: [3, 6], salary: [12, 20], skills: ["Azure", "Kubernetes", "Terraform", "CI/CD", "Docker"], summary: "Automate infrastructure and release pipelines for multi-tenant SaaS products.", posted: 6, workMode: "Hybrid" },
  { id: "j-mri-03", companyId: "mri-software", title: "Senior Full-Stack Engineer — React & Node", category: "Engineering", exp: [3, 6], salary: [14, 22], skills: ["React", "TypeScript", "Node.js", "PostgreSQL", "AWS"], summary: "Build modern tenant and resident experiences on a React and Node.js stack.", posted: 1, workMode: "Hybrid" },

  // Civica
  { id: "j-cv-01", companyId: "civica", title: "Junior Software Engineer (.NET)", category: "Engineering", exp: [0, 2], salary: [5, 8], skills: ["C#", ".NET", "SQL", "Git"], summary: "Join a public-sector product team building software for local government services.", posted: 3 },
  { id: "j-cv-02", companyId: "civica", title: "Senior Test Engineer", category: "Quality", exp: [5, 8], salary: [12, 18], skills: ["Test Automation", "C#", "Selenium", "API Testing"], summary: "Lead test automation for justice and public-safety software products.", posted: 10 },
  { id: "j-cv-03", companyId: "civica", title: "Product Designer", category: "Design", exp: [3, 6], salary: [10, 16], skills: ["Figma", "UX Research", "Design Systems", "Accessibility"], summary: "Design accessible citizen-facing and internal tools for public services.", posted: 14, workMode: "Hybrid" },

  // Matrix Comsec
  { id: "j-mx-01", companyId: "matrix-comsec", title: "Embedded Software Developer (C/C++)", category: "Embedded", exp: [2, 5], salary: [6, 12], skills: ["C", "C++", "Linux", "Networking", "RTOS"], summary: "Develop firmware for video surveillance and access-control products at the Makarpura R&D centre.", posted: 4 },
  { id: "j-mx-02", companyId: "matrix-comsec", title: "Hardware Design Engineer", category: "Embedded", exp: [3, 6], salary: [7, 12], skills: ["PCB Design", "Altium", "Embedded Hardware", "Signal Integrity"], summary: "Design and validate boards for security and telecom products.", posted: 11 },

  // Etech Global Services
  { id: "j-eg-01", companyId: "etech-global", title: "Voice AI Engineer", category: "Data & AI", exp: [2, 5], salary: [10, 16], skills: ["Python", "LLMs", "Speech-to-Text", "FastAPI"], summary: "Build voice AI agents and analytics for customer-engagement operations.", posted: 2 },
  { id: "j-eg-02", companyId: "etech-global", title: "Software Engineer — Python", category: "Engineering", exp: [1, 3], salary: [5, 9], skills: ["Python", "Django", "PostgreSQL", "REST APIs"], summary: "Develop internal platforms and integrations for contact-centre analytics.", posted: 7 },

  // Atyantik
  { id: "j-at-01", companyId: "atyantik", title: "Senior Full-Stack Developer", category: "Engineering", exp: [5, 8], salary: [14, 22], skills: ["React", "Node.js", "TypeScript", "PostgreSQL", "AWS"], summary: "Lead full-stack delivery for product engineering clients across web and cloud.", posted: 0 },
  { id: "j-at-02", companyId: "atyantik", title: "Senior Business Analyst", category: "Product & Analysis", exp: [7, 10], salary: [14, 20], skills: ["Requirements", "Agile", "Jira", "Stakeholder Management"], summary: "Own requirements and delivery alignment for enterprise software engagements.", posted: 6 },
  { id: "j-at-03", companyId: "atyantik", title: "QA Intern", category: "Quality", exp: [0, 0], skills: ["Manual Testing", "Test Cases", "Jira"], summary: "A hands-on QA internship covering test design and execution on live projects.", posted: 13, type: "Internship" },

  // WovV
  { id: "j-wv-01", companyId: "wovv", title: "Senior Business Analyst — Retail & Loyalty", category: "Product & Analysis", exp: [6, 10], salary: [14, 22], skills: ["Business Analysis", "Retail", "Mobile Apps", "Loyalty Programs"], summary: "Shape requirements for AI-powered mall, retail and loyalty products.", posted: 5, workMode: "Hybrid" },
  { id: "j-wv-02", companyId: "wovv", title: "React Native Developer", category: "Engineering", exp: [2, 4], salary: [8, 14], skills: ["React Native", "TypeScript", "Redux", "REST APIs"], summary: "Build consumer mobile apps for retail and loyalty platforms.", posted: 9, workMode: "Remote", location: "Remote · India" },

  // Prakash Software
  { id: "j-ps-01", companyId: "prakash-software", title: "Power Platform Developer", category: "Engineering", exp: [2, 5], salary: [6, 12], skills: ["Power Apps", "Power Automate", "SharePoint", "Dynamics 365"], summary: "Deliver low-code business solutions on the Microsoft Power Platform.", posted: 3 },
  { id: "j-ps-02", companyId: "prakash-software", title: "AI Application Developer", category: "Data & AI", exp: [1, 4], salary: [7, 13], skills: ["Python", "LLMs", "Azure OpenAI", "React", "REST APIs"], summary: "Build LLM-powered business applications and copilots for clients.", posted: 1 },

  // Spaculus
  { id: "j-sp-01", companyId: "spaculus", title: "Flutter Developer", category: "Engineering", exp: [2, 4], salary: [5, 10], skills: ["Flutter", "Dart", "Firebase", "REST APIs"], summary: "Build cross-platform mobile apps for international clients.", posted: 8 },
  { id: "j-sp-02", companyId: "spaculus", title: "Business Development Executive — IT Sales", category: "Sales & Growth", exp: [1, 4], salary: [4, 8], skills: ["IT Sales", "Lead Generation", "Proposals", "CRM"], summary: "Generate and close new software development opportunities.", posted: 15 },

  // IndaPoint
  { id: "j-ip-01", companyId: "indapoint", title: "AI Engineer — LLM & RAG", category: "Data & AI", exp: [2, 5], salary: [10, 18], skills: ["Python", "LLMs", "RAG", "LangChain", "Vector Databases"], summary: "Design retrieval-augmented and agentic AI systems for startup clients.", posted: 1 },
  { id: "j-ip-02", companyId: "indapoint", title: "Python Backend Developer", category: "Engineering", exp: [1, 3], salary: [5, 9], skills: ["Python", "FastAPI", "PostgreSQL", "Docker"], summary: "Build APIs and services that power AI products.", posted: 6 },

  // Allata
  { id: "j-al-01", companyId: "allata", title: "Junior Data Engineer", category: "Data & AI", exp: [0, 2], salary: [6, 10], skills: ["SQL", "Python", "dbt", "Snowflake"], summary: "Build and maintain data pipelines for enterprise analytics engagements.", posted: 4 },
  { id: "j-al-02", companyId: "allata", title: "Software Test Engineer — Automation + AI", category: "Quality", exp: [2, 4], salary: [8, 13], skills: ["Playwright", "TypeScript", "API Testing", "AI Testing"], summary: "Automate testing for AI-enabled enterprise products.", posted: 2 },

  // Svaapta
  { id: "j-sv-01", companyId: "svaapta", title: "PHP / Laravel Developer", category: "Engineering", exp: [2, 4], salary: [4, 8], skills: ["PHP", "Laravel", "MySQL", "Vue.js"], summary: "Develop web applications and CRM/ERP modules for business clients.", posted: 7 },
  { id: "j-sv-02", companyId: "svaapta", title: "UI/UX Designer", category: "Design", exp: [1, 3], salary: [4, 7], skills: ["Figma", "Wireframing", "Prototyping", "UI Design"], summary: "Design web and mobile interfaces for client products.", posted: 16 },

  // Nivida
  { id: "j-nv-01", companyId: "nivida", title: "Node.js Developer", category: "Engineering", exp: [1, 3], salary: [4, 8], skills: ["Node.js", "Express", "MongoDB", "JavaScript"], summary: "Build backend services and APIs for web and mobile products.", posted: 2 },
  { id: "j-nv-02", companyId: "nivida", title: "QA Analyst", category: "Quality", exp: [1, 3], salary: [3, 6], skills: ["Manual Testing", "Automation", "Postman", "Jira"], summary: "Test web and mobile releases and maintain regression suites.", posted: 10 },
  { id: "j-nv-03", companyId: "nivida", title: "AI Developer", category: "Data & AI", exp: [0, 2], salary: [4, 7], skills: ["Python", "LLMs", "Prompt Engineering", "APIs"], summary: "Prototype AI features and integrations for client products.", posted: 5 },

  // Megh
  { id: "j-mg-01", companyId: "megh", title: "Full Stack Developer", category: "Engineering", exp: [2, 4], salary: [6, 10], skills: ["React", "Node.js", "TypeScript", "PostgreSQL"], summary: "Build workflow automation apps and dashboards for manufacturing clients.", posted: 3 },
  { id: "j-mg-02", companyId: "megh", title: "Cloud & Hosting Support Engineer", category: "DevOps & Cloud", exp: [1, 3], salary: [4, 7], skills: ["Linux", "AWS", "Nginx", "Monitoring"], summary: "Support hosting, deployments and uptime of client applications.", posted: 12 },

  // Pavans Group
  { id: "j-pg-01", companyId: "pavans-group", title: "QA Analyst", category: "Quality", exp: [1, 3], salary: [3, 6], skills: ["Manual Testing", "Selenium", "Test Cases"], summary: "Ensure quality of web and mobile apps for SMEs and enterprises.", posted: 4 },
  { id: "j-pg-02", companyId: "pavans-group", title: "SEO Specialist", category: "Sales & Growth", exp: [1, 3], salary: [3, 6], skills: ["SEO", "Google Analytics", "Content Strategy"], summary: "Grow organic acquisition for the company and its clients.", posted: 18, status: "closed" },

  // Office Beacon
  { id: "j-ob-01", companyId: "office-beacon", title: "Senior Application Developer — TypeScript & React", category: "Engineering", exp: [5, 8], salary: [15, 24], skills: ["TypeScript", "React", "Node.js", "REST APIs", "Integrations"], summary: "Build internal SaaS tools and system integrations for global operations teams.", posted: 1 },
  { id: "j-ob-02", companyId: "office-beacon", title: "User Experience Designer", category: "Design", exp: [3, 5], salary: [8, 13], skills: ["Figma", "UX Research", "Web Design", "Design Systems"], summary: "Own user-centred design across the website and SaaS product ecosystem.", posted: 9 },

  // Webmyne
  { id: "j-wm-01", companyId: "webmyne", title: "AI-ML Senior Developer", category: "Data & AI", exp: [4, 7], salary: [12, 20], skills: ["Python", "Machine Learning", "LLMs", "FastAPI", "AWS"], summary: "Lead AI/ML solution delivery for international clients.", posted: 2 },
  { id: "j-wm-02", companyId: "webmyne", title: "Senior Full Stack Developer", category: "Engineering", exp: [4, 7], salary: [10, 16], skills: ["React", "Node.js", "TypeScript", "MongoDB", "AWS"], summary: "Deliver full-stack web applications from architecture to deployment.", posted: 6 },
];

export const jobs: Job[] = seeds.map(build);
export const jobById = new Map(jobs.map((j) => [j.id, j]));

/* Derived option lists used by filters (kept here so components stay data-free). */
export const JOB_CATEGORIES: JobCategory[] = [
  "Engineering",
  "Data & AI",
  "Quality",
  "Design",
  "Product & Analysis",
  "DevOps & Cloud",
  "Embedded",
  "Sales & Growth",
  "Business & Operations",
];
export const JOB_TYPES: JobType[] = ["Full-time", "Internship", "Contract"];
export const WORK_MODES: WorkMode[] = ["On-site", "Hybrid", "Remote"];
