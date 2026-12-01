/**
 * Occupation taxonomy for intelligent query generation (Epic 8).
 *
 * Each occupation family lists the primary title(s), alternate titles
 * discovered from real postings, representative skills, and responsibility
 * phrases. The taxonomy is the vocabulary the planner uses to build diverse
 * queries — a query built only on exact titles misses most relevant postings.
 *
 * This is a static, explainable taxonomy. It does not infer missing facts
 * from an employer or from ambiguous titles. Seniority language is a hint,
 * not a decision: an "Associate" title is still searched because a role can
 * be entry-level even when the title does not say so.
 */

export type OccupationFamily = {
  id: string;
  name: string;
  /** The most common title for the family. */
  primaryTitles: string[];
  /** Other real titles that belong to the same family. */
  alternateTitles: string[];
  /** Representative skills employers ask for. */
  skills: string[];
  /** Phrases from responsibilities sections. */
  responsibilities: string[];
  /** Optional education/certification signals. */
  educationSignals: string[];
  /** Seniority bands observed in real postings. */
  seniorityBands: string[];
};

export const OCCUPATION_TAXONOMY: readonly OccupationFamily[] = [
  {
    id: "business-apps-developer",
    name: "Business Applications Developer",
    primaryTitles: ["Business Applications Developer", "Business Application Developer"],
    alternateTitles: [
      "Internal Tools Developer",
      "Business Software Developer",
      "Application Developer",
      "Business Systems Developer",
    ],
    skills: ["Python", "SQL", "REST API", "Flask", "automation", "PostgreSQL", "JavaScript"],
    responsibilities: [
      "develop internal applications",
      "business process automation",
      "build internal tools",
      "integrate business systems",
    ],
    educationSignals: ["bachelor's degree", "computer science", "related field"],
    seniorityBands: ["junior", "associate", "mid-level"],
  },
  {
    id: "python-developer",
    name: "Python Developer",
    primaryTitles: ["Python Developer", "Junior Python Developer", "Associate Python Developer"],
    alternateTitles: [
      "Python Software Engineer",
      "Python Application Developer",
      "Backend Python Developer",
    ],
    skills: ["Python", "Flask", "Django", "SQL", "REST API", "PostgreSQL", "Docker"],
    responsibilities: ["build web applications", "develop APIs", "data pipelines"],
    educationSignals: ["bachelor's degree", "computer science"],
    seniorityBands: ["junior", "associate"],
  },
  {
    id: "application-support-analyst",
    name: "Application Support Analyst",
    primaryTitles: ["Application Support Analyst", "Applications Analyst"],
    alternateTitles: [
      "Software Support Specialist",
      "Application Support Engineer",
      "IT Support Analyst",
      "Application Support Technician",
    ],
    skills: ["SQL", "troubleshooting", "incident management", "Python", "logging"],
    responsibilities: ["troubleshoot applications", "resolve production issues", "support business users"],
    educationSignals: ["associate degree", "bachelor's degree", "related experience"],
    seniorityBands: ["entry-level", "junior", "mid-level"],
  },
  {
    id: "workflow-automation-developer",
    name: "Workflow Automation Developer",
    primaryTitles: ["Workflow Automation Developer", "Process Automation Developer"],
    alternateTitles: [
      "Business Automation Specialist",
      "RPA Developer",
      "Automation Engineer",
      "Process Automation Engineer",
    ],
    skills: ["Python", "SQL", "automation", "API integration", "scripting"],
    responsibilities: ["automate business processes", "build workflows", "eliminate manual tasks"],
    educationSignals: ["bachelor's degree", "technical training"],
    seniorityBands: ["junior", "associate", "mid-level"],
  },
  {
    id: "sql-developer",
    name: "SQL Developer",
    primaryTitles: ["SQL Developer", "Junior SQL Developer", "Associate SQL Developer"],
    alternateTitles: ["Database Programmer", "T-SQL Developer", "PostgreSQL Developer"],
    skills: ["SQL", "PostgreSQL", "database design", "stored procedures", "ETL"],
    responsibilities: ["write complex queries", "optimize database performance", "build reports"],
    educationSignals: ["associate degree", "bachelor's degree", "technical certificate"],
    seniorityBands: ["junior", "associate", "mid-level"],
  },
  {
    id: "business-systems-analyst",
    name: "Business Systems Analyst",
    primaryTitles: ["Business Systems Analyst", "Junior Business Systems Analyst"],
    alternateTitles: [
      "IT Business Analyst",
      "Business Technology Analyst",
      "Systems Analyst",
      "Information Systems Analyst",
    ],
    skills: ["SQL", "requirements gathering", "process documentation", "data analysis"],
    responsibilities: ["analyze business requirements", "translate requirements to systems", "document processes"],
    educationSignals: ["bachelor's degree", "business or IT"],
    seniorityBands: ["junior", "associate", "mid-level"],
  },
  {
    id: "software-implementation-specialist",
    name: "Software Implementation Specialist",
    primaryTitles: ["Software Implementation Specialist", "Software Implementation Analyst"],
    alternateTitles: [
      "Implementation Consultant",
      "Technical Implementation Analyst",
      "Solutions Implementation Specialist",
    ],
    skills: ["SQL", "API integration", "troubleshooting", "technical support", "documentation"],
    responsibilities: ["implement software solutions", "onboard clients", "configure systems"],
    educationSignals: ["bachelor's degree", "technical background"],
    seniorityBands: ["junior", "associate", "mid-level"],
  },
  {
    id: "technical-support-engineer",
    name: "Technical Support Engineer (Software)",
    primaryTitles: ["Technical Support Engineer", "Software Support Engineer"],
    alternateTitles: ["SaaS Support Engineer", "Software Support Specialist", "Technical Support Specialist"],
    skills: ["troubleshooting", "SQL", "API", "log analysis", "customer communication"],
    responsibilities: ["resolve technical issues", "support software products", "debug applications"],
    educationSignals: ["associate degree", "technical training"],
    seniorityBands: ["entry-level", "junior", "mid-level"],
  },
  {
    id: "qa-automation-engineer",
    name: "Junior QA Automation Engineer",
    primaryTitles: ["Junior QA Automation Engineer", "Junior QA Engineer"],
    alternateTitles: [
      "Software Test Automation Engineer",
      "QA Analyst",
      "Test Automation Developer",
    ],
    skills: ["Python", "Selenium", "test automation", "SQL", "CI/CD"],
    responsibilities: ["build automated tests", "test software", "report defects"],
    educationSignals: ["associate degree", "bachelor's degree"],
    seniorityBands: ["junior", "associate"],
  },
  {
    id: "data-analyst",
    name: "Junior/Associate Data Analyst",
    primaryTitles: ["Junior Data Analyst", "Associate Data Analyst"],
    alternateTitles: ["Reporting Analyst", "Business Intelligence Analyst", "Data Analyst"],
    skills: ["SQL", "Python", "data visualization", "statistics", "Excel"],
    responsibilities: ["analyze data", "build reports", "support decisions"],
    educationSignals: ["bachelor's degree", "statistics", "business"],
    seniorityBands: ["junior", "associate"],
  },
];

export function occupationById(id: string): OccupationFamily | null {
  return OCCUPATION_TAXONOMY.find((f) => f.id === id) ?? null;
}

export function occupationByName(name: string): OccupationFamily | null {
  const lower = name.toLowerCase();
  return (
    OCCUPATION_TAXONOMY.find((f) => f.name.toLowerCase() === lower) ?? null
  );
}

/** All titles (primary + alternate) for a family, for query construction. */
export function allTitlesForFamily(family: OccupationFamily): string[] {
  return [...family.primaryTitles, ...family.alternateTitles];
}