import { describe, expect, it } from "bun:test";

import { estimateSupportCostLocal } from "../src/modules/support/cost-estimation";
import { bodyWithAuthoritativeEstimate, requestEstimateInputFromBody } from "../src/modules/support/request-helpers";
import { calculatePaymentAmount } from "../src/modules/support/shared/payments";

describe("support scope pricing", () => {
	it("accumulates countable service scope item by item", () => {
		expect(estimateSupportCostLocal({ serviceCategory: "powerpoint-preparation", slideCount: 12 }).range.min).toBe(57.2);
		expect(estimateSupportCostLocal({ serviceCategory: "data-analysis", analysisTypeCount: 3, outputFormatCount: 2 }).range.min).toBe(162.5);
		expect(estimateSupportCostLocal({ serviceCategory: "full-project-support", deliverableCount: 5 }).range.min).toBe(350);
		expect(estimateSupportCostLocal({ serviceCategory: "supervisor-comments", correctionCommentCount: 8 }).range.min).toBe(53);
		expect(estimateSupportCostLocal({ serviceCategory: "chapter-editing", selectedChapters: ["Chapter 1", "Chapter 2", "Chapter 3"] }).range.min).toBe(108);
	});

	it("prices citation and mixed-method complexity", () => {
		expect(estimateSupportCostLocal({ serviceCategory: "citation-integrity", plagiarismThreshold: "high" }).range.min).toBe(56.25);
		expect(estimateSupportCostLocal({ serviceCategory: "questionnaire-survey", methodology: "mixed" }).range.min).toBe(80.5);
	});

	it("keeps customer-facing service prices unique", () => {
		const services = [
			"assignment",
			"proposal-review",
			"chapter-editing",
			"literature-methodology",
			"citation-integrity",
			"supervisor-comments",
			"data-analysis",
			"questionnaire-survey",
			"thesis-formatting",
			"powerpoint-preparation",
			"excel-dashboard",
			"full-project-support",
		];
		const totals = services.map((serviceCategory) => estimateSupportCostLocal({ serviceCategory }).range.min);
		expect(new Set(totals).size).toBe(totals.length);
	});

	it("reads nested service configuration from request bodies", () => {
		const input = requestEstimateInputFromBody({
			serviceTags: ["data-analysis"],
			data_analysis_config: {
				analysisTypes: ["descriptive", "regression"],
				outputFormats: ["tables", "charts", "report"],
			},
		});

		expect(input.analysisTypeCount).toBe(2);
		expect(input.outputFormatCount).toBe(3);
		expect(estimateSupportCostLocal(input).range.min).toBe(162.5);
	});

	it("uses the authoritative scoped estimate as the payment amount", () => {
		const pricingBody = bodyWithAuthoritativeEstimate({
			serviceTags: ["powerpoint-preparation"],
			slideCount: 12,
			costEstimate: { total: 1 },
		});

		expect(pricingBody.costEstimate.total).toBe(57.2);
		expect(calculatePaymentAmount(pricingBody)).toBe(57.2);
	});
});
