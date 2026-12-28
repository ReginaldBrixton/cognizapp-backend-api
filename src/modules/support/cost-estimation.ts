type CostEstimateInput = {
  academicLevel?: string;
  serviceCategory?: string;
  serviceTags?: string[];
  chapters?: string[];
  selectedChapters?: string[];
  budget?: number;
  budgetMin?: number;
  budgetMax?: number;
  dataCollection?: string;
  dataCollectionOwner?: string;
  analysisOwner?: string;
  powerpoint?: boolean;
  includeSlides?: boolean;
  assistance?: boolean;
  assistance24x7?: boolean;
  description?: string;
  pages?: number;
  wordCount?: number;
  deadlineAt?: string;
  correctionCommentCount?: number;
  slideCount?: number;
  analysisTypeCount?: number;
  outputFormatCount?: number;
  deliverableCount?: number;
  documentChapterCount?: number;
  methodology?: string;
  plagiarismThreshold?: string;
};

type LineItem = {
  item: string;
  cost: number;
};

export type CostEstimateResult = {
  accepted: boolean;
  counterOffer: number | null;
  reasoning: string;
  suggestions: string[];
  breakdown: LineItem[];
  range: {
    min: number;
    max: number;
  };
  deposit: {
    minPercent: number;
    defaultPercent: number;
  };
  provider: "local" | "cognizapp" | "cache";
};

export const SERVICE_STARTING_PRICES: Record<string, number> = {
  "research-diagnostic": 30,
  "proposal-review": 120,
  "chapter-editing": 180,
  "literature-methodology": 160,
  "citation-integrity": 90,
  "supervisor-comments": 100,
  "data-analysis": 250,
  "questionnaire-survey": 140,
  "thesis-formatting": 130,
  "powerpoint-preparation": 110,
  "excel-dashboard": 190,
  "full-project-support": 500,
  "free-diagnostic": 30,
  "assignment": 10,
};

const SERVICE_LABELS: Record<string, string> = {
  "research-diagnostic": "Research Diagnostic",
  "proposal-review": "Proposal Review",
  "chapter-editing": "Chapter Editing",
  "literature-methodology": "Literature and Methodology Help",
  "citation-integrity": "Citation and Integrity Check",
  "supervisor-comments": "Supervisor Comments Fix",
  "data-analysis": "Data Analysis Support",
  "questionnaire-survey": "Questionnaire and Survey Design",
  "thesis-formatting": "Thesis Formatting",
  "powerpoint-preparation": "PowerPoint Preparation",
  "excel-dashboard": "Excel Sheets and Dashboards",
  "full-project-support": "Full Project Support",
  "free-diagnostic": "Research Diagnostic",
  "assignment": "One assignment",
};

const LAUNCH_DISCOUNT_RATE = 0.5;

// ── Scope multipliers ────────────────────────────────────────────────────────

const URGENCY_MULTIPLIERS = [
  { maxDays: 3, multiplier: 1.5, label: "Urgent (up to 3 days)" },
  { maxDays: 7, multiplier: 1.25, label: "Express (over 3 to 7 days)" },
  { maxDays: 14, multiplier: 1.1, label: "Standard (over 7 to 14 days)" },
  { maxDays: Infinity, multiplier: 1, label: "" },
];

const ACADEMIC_LEVEL_MULTIPLIERS: Record<string, { multiplier: number; label: string }> = {
  undergraduate: { multiplier: 1, label: "" },
  bachelor: { multiplier: 1, label: "" },
  master: { multiplier: 1.2, label: "Master\u2019s level (+20%)" },
  masters: { multiplier: 1.2, label: "Master\u2019s level (+20%)" },
  graduate: { multiplier: 1.2, label: "Graduate level (+20%)" },
  phd: { multiplier: 1.4, label: "PhD level (+40%)" },
  doctorate: { multiplier: 1.4, label: "Doctoral level (+40%)" },
  doctoral: { multiplier: 1.4, label: "Doctoral level (+40%)" },
};

const BASE_PAGES = 10;
const DEFAULT_DOCUMENT_CHAPTER_COUNT = 7;
const WORDS_PER_PAGE = 275;
const PAGE_UNIT_MULTIPLIER = 0.02;

interface ScopeMultiplier {
  multiplier: number;
  label: string;
}

function urgencyMultiplier(deadlineAt?: string): ScopeMultiplier {
  if (!deadlineAt) return { multiplier: 1, label: "" };
  const deadline = new Date(deadlineAt);
  if (Number.isNaN(deadline.getTime())) return { multiplier: 1, label: "" };
  const days = (deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  const tier = URGENCY_MULTIPLIERS.find((t) => days <= t.maxDays);
  return { multiplier: tier?.multiplier ?? 1, label: tier?.label ?? "" };
}

function academicLevelMultiplier(level?: string): ScopeMultiplier {
  const key = (level || "").toLowerCase().trim();
  const entry = ACADEMIC_LEVEL_MULTIPLIERS[key];
  return entry ?? { multiplier: 1, label: "" };
}

function pageCountMultiplier(pages?: number, wordCount?: number): ScopeMultiplier {
  const effectivePages = Math.max(Number.isFinite(pages) && Number(pages) > 0 ? Number(pages) : 0, Number.isFinite(wordCount) && Number(wordCount) > 0 ? Math.ceil(Number(wordCount) / WORDS_PER_PAGE) : 0);
  if (!effectivePages || effectivePages <= BASE_PAGES) return { multiplier: 1, label: "" };
  const increments = Math.max(0, Math.floor(effectivePages) - BASE_PAGES);
  const multiplier = 1 + increments * PAGE_UNIT_MULTIPLIER;
  return { multiplier, label: `Extended scope (+${increments * 2}%)` };
}

function positiveInteger(value?: number) {
  return Number.isFinite(value) && Number(value) > 0 ? Math.floor(Number(value)) : 0;
}

type ServiceScopeAdjustment = {
  rate: number;
  label: string;
  serviceTag: string;
};

function countedAdjustment(
  count: number | undefined,
  included: number,
  unitRate: number,
  singular: string,
  plural: string,
): Omit<ServiceScopeAdjustment, "serviceTag"> | null {
  const extra = Math.max(0, positiveInteger(count) - included);
  if (!extra) return null;
  return {
    rate: extra * unitRate,
    label: `Additional ${extra === 1 ? singular : plural} (${extra} × ${unitRate * 100}%)`,
  };
}

function serviceScopeAdjustments(input: CostEstimateInput): ServiceScopeAdjustment[] {
  const serviceTags = pricedServiceTags(input);
  const multipleServices = serviceTags.length > 1;
  const adjustments: ServiceScopeAdjustment[] = [];
  const push = (
    adjustment: Omit<ServiceScopeAdjustment, "serviceTag"> | null,
    serviceTag: string,
  ) => {
    if (!adjustment) return;
    adjustments.push({
      ...adjustment,
      serviceTag,
      label: multipleServices ? `${SERVICE_LABELS[serviceTag] ?? "Selected service"}: ${adjustment.label}` : adjustment.label,
    });
  };

  for (const serviceTag of serviceTags) {
    if (["chapter-editing", "thesis-formatting", "proposal-review"].includes(serviceTag)) {
      const selected = Array.isArray(input.selectedChapters) ? input.selectedChapters : [];
      const isFullDocument = selected.includes("Full Document");
      const chapterCount = isFullDocument
        ? positiveInteger(input.documentChapterCount) || DEFAULT_DOCUMENT_CHAPTER_COUNT
        : selected.length;
      const chapterAdjustment = countedAdjustment(chapterCount, 1, 0.5, "chapter", "chapters");
      if (chapterAdjustment && isFullDocument) {
        chapterAdjustment.label = `Full Document — ${chapterCount} sections (${chapterCount - 1} × 50%)`;
      }
      push(chapterAdjustment, serviceTag);
    }

    if (serviceTag === "powerpoint-preparation") {
      push(countedAdjustment(input.slideCount, 10, 0.02, "slide", "slides"), serviceTag);
    }

    if (["data-analysis", "excel-dashboard"].includes(serviceTag)) {
      push(countedAdjustment(input.analysisTypeCount, 1, 0.1, "analysis type", "analysis types"), serviceTag);
      push(countedAdjustment(input.outputFormatCount, 1, 0.1, "output format", "output formats"), serviceTag);
    }

    if (serviceTag === "full-project-support") {
      push(countedAdjustment(input.deliverableCount, 1, 0.1, "deliverable", "deliverables"), serviceTag);
    }

    if (serviceTag === "supervisor-comments") {
      push(countedAdjustment(input.correctionCommentCount, 5, 0.02, "comment", "comments"), serviceTag);
    }

    if (serviceTag === "citation-integrity") {
      if (input.plagiarismThreshold === "medium") {
        push({ rate: 0.1, label: "Moderate plagiarism review (+10%)" }, serviceTag);
      }
      if (input.plagiarismThreshold === "high") {
        push({ rate: 0.25, label: "High plagiarism rework (+25%)" }, serviceTag);
      }
    }

    if (["literature-methodology", "questionnaire-survey"].includes(serviceTag) && input.methodology === "mixed") {
      push({ rate: 0.15, label: "Mixed methods scope (+15%)" }, serviceTag);
    }
  }

  return adjustments;
}

function round(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function selectedServiceTags(input: CostEstimateInput) {
  const tags = Array.isArray(input.serviceTags)
    ? input.serviceTags.map(String).filter(Boolean)
    : [];
  const category = String(input.serviceCategory ?? "");
  const selected = tags.length > 0 ? tags : category ? [category] : [];
  return [...new Set(selected)];
}

function pricedServiceTags(input: CostEstimateInput) {
  const tags = selectedServiceTags(input);
  return tags.includes("assignment") ? ["assignment"] : tags;
}

function serviceBasePrice(serviceTag: string) {
  return serviceTag === "assignment" ? 10 : SERVICE_STARTING_PRICES[serviceTag] ?? 0;
}

export function estimateSupportCostLocal(input: CostEstimateInput): CostEstimateResult {
  const serviceTags = pricedServiceTags(input);
  const assignmentOnly = serviceTags[0] === "assignment";
  const basePrice = serviceTags.reduce((sum, serviceTag) => sum + serviceBasePrice(serviceTag), 0);

  // Apply scope multipliers
  const urgency = assignmentOnly ? { multiplier: 1, label: "" } : urgencyMultiplier(input.deadlineAt);
  const acad = assignmentOnly ? { multiplier: 1, label: "" } : academicLevelMultiplier(input.academicLevel);
  const pages = assignmentOnly ? { multiplier: 1, label: "" } : pageCountMultiplier(input.pages, input.wordCount);

  const surcharges: LineItem[] = [];

  if (urgency.multiplier > 1) {
    const amount = round(basePrice * (urgency.multiplier - 1));
    if (amount > 0) surcharges.push({ item: urgency.label, cost: amount });
  }
  if (acad.multiplier > 1) {
    const amount = round(basePrice * urgency.multiplier * (acad.multiplier - 1));
    if (amount > 0) surcharges.push({ item: acad.label, cost: amount });
  }
  if (pages.multiplier > 1) {
    const amount = round(basePrice * urgency.multiplier * acad.multiplier * (pages.multiplier - 1));
    if (amount > 0) surcharges.push({ item: pages.label, cost: amount });
  }

  for (const adjustment of serviceScopeAdjustments(input)) {
    const amount = round(serviceBasePrice(adjustment.serviceTag) * urgency.multiplier * acad.multiplier * adjustment.rate);
    if (amount > 0) surcharges.push({ item: adjustment.label, cost: amount });
  }

  const preDiscount = round(basePrice + surcharges.reduce((sum, item) => sum + item.cost, 0));
  const discount = assignmentOnly ? 0 : Math.max(0, round(preDiscount * LAUNCH_DISCOUNT_RATE));
  const finalPrice = round(Math.max(0, preDiscount - discount));

  const budget = Number(input.budget ?? input.budgetMin ?? 0);
  const accepted = budget <= 0 || budget >= finalPrice;
  const baseBreakdown = serviceTags.length > 0
    ? serviceTags.map((serviceTag) => ({
      item: SERVICE_LABELS[serviceTag] ?? "Selected service",
      cost: round(serviceBasePrice(serviceTag)),
    }))
    : [{ item: "Selected service", cost: 0 }];
  const breakdown: LineItem[] = [
    ...baseBreakdown,
    ...surcharges,
  ];

  if (discount > 0) {
    breakdown.push({ item: "Launch discount (50%)", cost: -discount });
  }

  return {
    accepted,
    counterOffer: accepted ? null : finalPrice,
    reasoning: accepted
      ? "The selected service uses the fixed advertised checkout price."
      : "The proposed budget is below the selected service checkout price.",
    suggestions: accepted
      ? ["The checkout price is locked to the selected service."]
      : ["Use the listed service price to continue checkout."],
    breakdown,
    range: { min: finalPrice, max: finalPrice },
    deposit: { minPercent: 100, defaultPercent: 100 },
    provider: "local",
  };
}

export async function estimateSupportCost(input: CostEstimateInput): Promise<CostEstimateResult> {
  return estimateSupportCostLocal(input);
}
