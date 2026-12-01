/**
 * Curated employer discovery registry (Epic 7).
 *
 * Government and local-employer discovery targets for the western Oregon
 * operating geography. These are institutions with public career-board sites
 * whose postings are legitimately discoverable through authorized search APIs.
 * They are discovery targets, not claims of current vacancies.
 */

export type LocalEmployerCategory = "government" | "education" | "healthcare" | "school-district" | "local-business";

export type LocalEmployerTarget = {
  employerId: string;
  name: string;
  category: LocalEmployerCategory;
  /** Primary public career-site domain. Used as a Brave `site:` operator. */
  domain: string;
  /** Official public careers URL when one is known. */
  careersUrl?: string;
  /** Geographic scope label for attribution. */
  geographicScope: string;
};

export const LOCAL_EMPLOYER_REGISTRY: readonly LocalEmployerTarget[] = [
  {
    employerId: "oregon-state",
    name: "State of Oregon",
    category: "government",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-treasury",
    name: "Oregon State Treasurer",
    category: "government",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov/treasurer",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-employment",
    name: "Oregon Employment Department",
    category: "government",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov/employment",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-das",
    name: "Oregon Department of Administrative Services",
    category: "government",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov/das",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-commissioner",
    name: "Oregon State Government — County and Regional Agencies",
    category: "government",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "western-oregon-university",
    name: "Western Oregon University",
    category: "education",
    domain: "wou.edu",
    careersUrl: "https://www.wou.edu",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "chekema-community-college",
    name: "Chemeketa Community College",
    category: "education",
    domain: "chemeketa.edu",
    careersUrl: "https://www.chemeketa.edu",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-state-university",
    name: "Oregon State University",
    category: "education",
    domain: "oregonstate.edu",
    careersUrl: "https://www.oregonstate.edu",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-health-authority",
    name: "Oregon Health Authority",
    category: "healthcare",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov/oha",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "oregon-public-health",
    name: "Oregon Public Health Authority",
    category: "healthcare",
    domain: "oregon.gov",
    careersUrl: "https://www.oregon.gov/publichealth",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "wallowa-county",
    name: "Wallowa County",
    category: "government",
    domain: "wallowa-or.gov",
    careersUrl: "https://www.wallowa-or.gov",
    geographicScope: "Western Oregon",
  },
  {
    employerId: "curry-county",
    name: "Curry County",
    category: "government",
    domain: "currycounty.org",
    careersUrl: "https://www.currycounty.org",
    geographicScope: "Western Oregon",
  },
];

/** Categories eligible for local/government employer discovery. */
export const LOCAL_EMPLOYER_CATEGORIES: readonly LocalEmployerCategory[] = [
  "government",
  "education",
  "healthcare",
  "school-district",
  "local-business",
];

export function localEmployersByCategory(category: LocalEmployerCategory): readonly LocalEmployerTarget[] {
  return LOCAL_EMPLOYER_REGISTRY.filter((e) => e.category === category);
}

export function localEmployerById(employerId: string): LocalEmployerTarget | null {
  return LOCAL_EMPLOYER_REGISTRY.find((e) => e.employerId === employerId) ?? null;
}
