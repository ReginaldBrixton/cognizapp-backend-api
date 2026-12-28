import { describe, expect, it } from "bun:test";

import { estimateSupportCostLocal } from "../src/modules/support/cost-estimation";
import { bodyWithAuthoritativeEstimate, requestEstimateInput, requestEstimateInputFromBody } from "../src/modules/support/request-helpers";
import { buildDraftPayload, calculatePaymentAmount } from "../src/modules/support/shared/payments";

describe("support scope pricing", () => {
	it("accumulates countable service scope item by item", () => {
		expect(estimateSupportCostLocal({ serviceCategory: "powerpoint-preparation", slideCount: 12 }).range.min).toBe(57.2);
		expect(estimateSupportCostLocal({ serviceCategory: "data-analysis", analysisTypeCount: 3, outputFormatCount: 2 }).range.min).toBe(162.5);
		expect(estimateSupportCostLocal({ serviceCategory: "full-project-support", deliverableCount: 5 }).range.min).toBe(350);
		expect(estimateSupportCostLocal({ serviceCategory: "supervisor-comments", correctionCommentCount: 8 }).range.min).toBe(53);
		expect(estimateSupportCostLocal({ serviceCategory: "chapter-editing", selectedChapters: ["Chapter 1", "Chapter 2", "Chapter 3"] }).range.min).toBe(180);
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

	it("accumulates multiple priced services instead of only the first", () => {
		const estimate = estimateSupportCostLocal({
			serviceTags: ["proposal-review", "citation-integrity"],
		});

		expect(estimate.breakdown.slice(0, 2).map((item) => item.cost)).toEqual([120, 90]);
		expect(estimate.range.min).toBe(105);
	});

	it("keeps nested camelCase scope when drafts are saved and re-estimated", () => {
		const draftPayload = buildDraftPayload({
			serviceTags: ["data-analysis"],
			dataAnalysisConfig: {
				analysisTypes: ["descriptive", "regression"],
				outputFormats: ["tables", "charts", "report"],
			},
		});
		const input = requestEstimateInput({
			service_tags: ["data-analysis"],
			draft_payload: draftPayload,
		});

		expect(draftPayload.data_analysis_config).toBeTruthy();
		expect(input.analysisTypeCount).toBe(2);
		expect(input.outputFormatCount).toBe(3);
		expect(estimateSupportCostLocal(input).range.min).toBe(162.5);
	});

	it("uses nested chapters when a saved draft has an empty root chapter list", () => {
		const draftPayload = buildDraftPayload({
			serviceTags: ["chapter-editing"],
			documentConfig: {
				selectedChapters: ["Chapter 1", "Chapter 2", "Chapter 3"],
			},
		});
		const input = requestEstimateInput({
			service_tags: ["chapter-editing"],
			draft_payload: { ...draftPayload, selectedChapters: [] },
		});

		expect(input.selectedChapters).toHaveLength(3);
		expect(estimateSupportCostLocal(input).range.min).toBe(180);
	});

	it("prices a full document by its extracted chapter count", () => {
		const fullDocument = estimateSupportCostLocal({
			serviceCategory: "chapter-editing",
			selectedChapters: ["Full Document"],
			documentChapterCount: 7,
		});
		const twoChapters = estimateSupportCostLocal({
			serviceCategory: "chapter-editing",
			selectedChapters: ["Chapter 1", "Chapter 2"],
		});

		const fallbackDocument = estimateSupportCostLocal({
			serviceCategory: "chapter-editing",
			selectedChapters: ["Full Document"],
		});
		const shortDocument = estimateSupportCostLocal({
			serviceCategory: "chapter-editing",
			selectedChapters: ["Full Document"],
			documentChapterCount: 3,
		});

		expect(twoChapters.range.min).toBe(135);
		expect(fullDocument.range.min).toBe(360);
		expect(fallbackDocument.range.min).toBe(360);
		expect(shortDocument.range.min).toBe(180);
		expect(fullDocument.breakdown.some((item) => item.item === "Full Document — 7 sections (6 × 50%)")).toBe(true);
		expect(fullDocument.range.min).toBeGreaterThan(twoChapters.range.min);
	});

	it("uses outlined slides when the numeric slide count is blank", () => {
		const input = requestEstimateInputFromBody({
			serviceTags: ["powerpoint-preparation"],
			presentation_config: {
				slideOutline: Array.from({ length: 12 }, (_, index) => `Slide ${index + 1}`),
			},
		});

		expect(input.slideCount).toBe(12);
		expect(estimateSupportCostLocal(input).range.min).toBe(57.2);
	});

	it("quotes category-only estimate requests", () => {
		const input = requestEstimateInputFromBody({ serviceCategory: "citation-integrity" });

		expect(input.serviceCategory).toBe("citation-integrity");
		expect(estimateSupportCostLocal(input).range.min).toBe(45);
	});

	it("counteroffers estimate requests with insufficient budgets", () => {
		const input = requestEstimateInputFromBody({
			serviceCategory: "citation-integrity",
			budget: 20,
		});
		const estimate = estimateSupportCostLocal(input);

		expect(input.budget).toBe(20);
		expect(estimate.accepted).toBe(false);
		expect(estimate.counterOffer).toBe(45);
	});
});
