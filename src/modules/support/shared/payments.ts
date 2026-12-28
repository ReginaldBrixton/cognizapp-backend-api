/**
 * Payment calculation, schedule, and policy helpers.
 */

import { HttpError } from "../../../lib/errors";
import { DEFAULT_SUPPORT_TIMEZONE } from "../constants";
import { estimateSupportCostLocal, SERVICE_STARTING_PRICES } from "../cost-estimation";

const LAUNCH_DISCOUNT_RATE = 0.5;

const LOCKED_CLIENT_EDIT_PAYMENT_STATUSES = new Set([
	"pending",
	"paystack_pending",
	"deposit_pending_verification",
	"deposit_paid",
	"final_payment_required",
	"final_payment_pending_verification",
	"paid",
	"refunded",
]);

export function roundMoney(value: number) {
	return Math.round((Number(value) || 0) * 100) / 100;
}

export function calculatePaymentAmount(body: Record<string, any>) {
	const serviceTags = Array.isArray(body.serviceTags) ? body.serviceTags.map(String) : [];
	if (serviceTags.includes("assignment") || body.serviceCategory === "assignment") return 10;

	const estimate =
		body.costEstimate && typeof body.costEstimate === "object" ? body.costEstimate : null;
	const estimateTotal = Number(estimate?.total ?? estimate?.range?.min ?? estimate?.min ?? 0);
	if (
		estimate?.provider === "server-local" &&
		Number.isFinite(estimateTotal) &&
		estimateTotal > 0
	) {
		return roundMoney(estimateTotal);
	}

	const localEstimate = estimateSupportCostLocal(body);
	if (localEstimate.range.min > 0) return roundMoney(localEstimate.range.min);

	if (estimate !== null && Number.isFinite(estimateTotal)) {
		if (estimateTotal > 0) return roundMoney(estimateTotal);
		if ("total" in estimate || "min" in estimate || ("range" in estimate && estimate.range)) {
			return 0;
		}
	}

	// Safety fallback: if no priced tag and no cost estimate, use a minimum
	// base price so the payment amount is never 0. This prevents users from
	// being unable to pay because the amount wasn't calculated.
	const MINIMUM_FALLBACK_PRICE = 10;
	return roundMoney(MINIMUM_FALLBACK_PRICE * (1 - LAUNCH_DISCOUNT_RATE));
}

export function buildPaymentSchedule(body: Record<string, any>, depositPercent?: number) {
	const paymentAmount = roundMoney(calculatePaymentAmount(body));
	const resolvedDepositPercent =
		typeof depositPercent === "number" && Number.isFinite(depositPercent)
			? Math.max(0, Math.min(100, depositPercent))
			: paymentAmount > 0
				? 100
				: 0;
	const depositAmount = roundMoney((paymentAmount * resolvedDepositPercent) / 100);
	const balanceAmount = roundMoney(Math.max(paymentAmount - depositAmount, 0));
	return {
		paymentAmount,
		depositPercent: resolvedDepositPercent,
		depositAmount,
		balanceAmount,
	};
}

export function assertClientRequestEditable(request: Record<string, any>) {
	const paymentStatus = String(request.payment_status ?? "unpaid");
	const status = String(request.status ?? "draft");
	const retryableDraftCheckout =
		status === "draft" &&
		[
			"pending",
			"paystack_pending",
			"deposit_pending_verification",
			"final_payment_pending_verification",
		].includes(paymentStatus);
	if (
		(LOCKED_CLIENT_EDIT_PAYMENT_STATUSES.has(paymentStatus) && !retryableDraftCheckout) ||
		status === "submitted" ||
		status === "under_review" ||
		status === "in_progress" ||
		status === "work_ready" ||
		status === "completed" ||
		status === "closed"
	) {
		throw new HttpError(
			409,
			"request_locked_after_payment",
			"This request cannot be edited after payment has started. Use the request chat for follow-ups or scope changes.",
			{
				paymentStatus,
				status,
			},
		);
	}
	if (status === "submitted" && paymentStatus === "unpaid") {
		throw new HttpError(
			409,
			"request_submitted_edit_locked",
			"This request has been submitted and can no longer be edited. Use the request chat for any changes.",
			{
				paymentStatus,
				status,
			},
		);
	}
}

export function buildDraftPayload(body: Record<string, any>) {
	const presentationConfig = body.presentation_config ?? body.presentationConfig ?? null;
	const fullProjectConfig = body.full_project_config ?? body.fullProjectConfig ?? null;
	const dataAnalysisConfig = body.data_analysis_config ?? body.dataAnalysisConfig ?? null;
	const documentConfig = body.document_config ?? body.documentConfig ?? null;
	const researchConfig = body.research_config ?? body.researchConfig ?? null;
	const citationConfig = body.citation_config ?? body.citationConfig ?? null;
	const supervisorConfig = body.supervisor_config ?? body.supervisorConfig ?? null;
	const assignmentConfig = body.assignment_config ?? body.assignmentConfig ?? null;
	const rootSelectedChapters = Array.isArray(body.selectedChapters) ? body.selectedChapters : [];
	const nestedSelectedChapters = documentConfig && Array.isArray(documentConfig.selectedChapters)
		? documentConfig.selectedChapters
		: [];
	const selectedChapters = rootSelectedChapters.length > 0 ? rootSelectedChapters : nestedSelectedChapters;

	return {
		serviceCategory: Array.isArray(body.serviceTags) ? body.serviceTags[0] ?? "" : "",
		subServices: Array.isArray(body.serviceTags) ? body.serviceTags.slice(1) : [],
		title: body.title ?? "",
		description: body.description ?? "",
		academicLevel: body.academicLevel ?? "",
		subject: body.subject ?? "",
		outputExpectation: body.outputExpectation ?? "",
		institution: body.institution ?? "",
		whatsappNumber: body.whatsappNumber ?? "",
		supervisorComments: body.supervisorComments ?? "",
		referralCode: body.referralCode ?? "",
		discountCode: body.discountCode ?? "",
		contactConsent: body.contactConsent ?? false,
		deadline: body.deadlineAt ?? null,
		timezone: DEFAULT_SUPPORT_TIMEZONE,
		budgetMin: body.budgetMin ?? null,
		budgetMax: body.budgetMax ?? null,
		currency: body.currency ?? "GHS",
		wordCount: body.wordCount ?? null,
		pages: body.pages ?? null,
		workspaceId: body.workspaceId ?? null,
		integrityAck: body.integrityAck ?? false,
		attachmentMetadata: body.attachmentMetadata ?? [],
		paymentMode: "before_work",
		paymentMethod: body.paymentMethod ?? "",
		depositPercent: 100,
		scopeType: body.scopeType ?? "",
		selectedChapters,
		dataCollectionOwner: body.dataCollectionOwner ?? "",
		analysisOwner: body.analysisOwner ?? "",
		includeSlides: body.includeSlides ?? false,
		assistance24x7: body.assistance24x7 ?? false,
		correctionCommentCount: body.correctionCommentCount ?? null,
		analysisTypeCount: body.analysisTypeCount ?? null,
		outputFormatCount: body.outputFormatCount ?? null,
		deliverableCount: body.deliverableCount ?? null,
		documentChapterCount: body.documentChapterCount ?? null,
		methodology: body.methodology ?? null,
		plagiarismThreshold: body.plagiarismThreshold ?? null,
		assignmentInstructions: body.assignmentInstructions ?? null,
		presentation_config: presentationConfig,
		full_project_config: fullProjectConfig,
		data_analysis_config: dataAnalysisConfig,
		document_config: documentConfig,
		research_config: researchConfig,
		citation_config: citationConfig,
		supervisor_config: supervisorConfig,
		slideCount: body.slideCount ?? null,
		assignment_config:
			assignmentConfig ??
			(body.assignmentInstructions ? { instructions: body.assignmentInstructions } : null),
		costEstimate: body.costEstimate ?? null,
	};
}

export function paymentStatusForSubmittedPayment(paymentType: string) {
	if (paymentType === "deposit") return "deposit_pending_verification";
	if (paymentType === "final_balance") return "final_payment_pending_verification";
	if (paymentType === "partial_balance") return "final_payment_pending_verification";
	return "pending";
}

export function paymentStatusForVerifiedPayment(paymentType: string) {
	if (paymentType === "deposit") return "deposit_paid";
	if (paymentType === "partial_balance") return "final_payment_required";
	if (paymentType === "final_balance") return "paid";
	if (paymentType === "full_payment") return "paid";
	throw new HttpError(400, "invalid_payment_type", `Unknown payment type: ${paymentType}`);
}

export function paymentAmountForType(
	request: Record<string, any>,
	paymentType: string,
	requestedAmount?: number,
) {
	const serviceTags = Array.isArray(request.service_tags)
		? request.service_tags.map(String)
		: Array.isArray(request.serviceTags)
			? request.serviceTags.map(String)
			: [];
	if (serviceTags.includes("assignment")) {
		if (paymentType === "final_balance" || paymentType === "partial_balance") return 0;
		if (
			typeof requestedAmount === "number" &&
			Number.isFinite(requestedAmount) &&
			requestedAmount > 0 &&
			Math.abs(roundMoney(requestedAmount) - 10) > 0.01
		) {
			throw new HttpError(
				400,
				"payment_amount_mismatch",
				"Assignment payment amount must be exactly GHS 10",
				{
					requestedAmount: roundMoney(requestedAmount),
					expectedAmount: 10,
					paymentType,
				},
			);
		}
		return 10;
	}

	let baseAmount = Number(
		request.final_amount ??
			request.payment_amount ??
			request.quoted_amount ??
			request.budget_min ??
			0,
	);

	// Safety fallback: if the stored amount is 0 but the service tag has a
	// predefined starting price, use that price so the user is never asked to
	// pay GHS 0. This handles cases where the amount wasn't properly saved
	// during request creation (e.g. unrecognized service tag at creation time).
	if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
		const pricedTags = serviceTags.filter(
			(tag) => SERVICE_STARTING_PRICES[tag] !== undefined,
		);
		if (pricedTags.length > 0) {
			const fallbackPrice = pricedTags.reduce(
				(sum, tag) => sum + (SERVICE_STARTING_PRICES[tag] ?? 0),
				0,
			);
			if (fallbackPrice > 0) {
				baseAmount = roundMoney(fallbackPrice * (1 - LAUNCH_DISCOUNT_RATE));
			}
		}
	}

	let computedAmount = baseAmount;
	if (paymentType === "full_payment") {
		computedAmount = baseAmount;
	} else if (paymentType === "deposit") {
		computedAmount = roundMoney(Number(request.deposit_amount ?? baseAmount) || baseAmount);
	} else if (paymentType === "final_balance" || paymentType === "partial_balance") {
		const depositAmount = Number(request.deposit_amount ?? 0);
		computedAmount = roundMoney(
			Math.max(Number(request.balance_amount ?? baseAmount - depositAmount), 0),
		);
	}

	if (paymentType === "partial_balance") {
		const partialAmount = roundMoney(Number(requestedAmount ?? 0));
		const minimumPartial = roundMoney(computedAmount * 0.5);
		if (
			!Number.isFinite(partialAmount) ||
			partialAmount <= 0 ||
			partialAmount > roundMoney(computedAmount) ||
			Math.abs(partialAmount - minimumPartial) > 0.01
		) {
			throw new HttpError(
				400,
				"invalid_partial_balance_amount",
				"Partial balance payment must be half of the remaining balance",
				{
					requestedAmount: partialAmount,
					expectedAmount: minimumPartial,
					paymentType,
				},
			);
		}
		return partialAmount;
	}

	if (
		typeof requestedAmount === "number" &&
		Number.isFinite(requestedAmount) &&
		requestedAmount > 0 &&
		Math.abs(roundMoney(requestedAmount) - roundMoney(computedAmount)) > 0.01
	) {
		throw new HttpError(
			400,
			"payment_amount_mismatch",
			"Payment amount must match the approved request amount",
			{
				requestedAmount: roundMoney(requestedAmount),
				expectedAmount: roundMoney(computedAmount),
				paymentType,
			},
		);
	}

	return computedAmount;
}

export function refundEligibilityForRequest(
	request: Record<string, any>,
	payment: Record<string, any>,
) {
	const status = String(request.status ?? "");
	const deliveryStatus = String(request.delivery_status ?? "");
	const refundStatus = String(payment.refund_status ?? "none");
	const paidAt = payment.verified_at ? new Date(payment.verified_at) : null;
	const requestAgeDays = paidAt ? (Date.now() - paidAt.getTime()) / (1000 * 60 * 60 * 24) : 0;

	if (refundStatus !== "none") {
		return { eligible: false, reason: "A refund review already exists for this payment" };
	}
	if (String(payment.status ?? "") !== "verified") {
		return { eligible: false, reason: "Only verified payments can be reviewed for refund" };
	}
	if (
		["downloaded", "accepted"].includes(deliveryStatus) ||
		["completed", "closed"].includes(status)
	) {
		return {
			eligible: false,
			reason: "Delivered, downloaded, accepted, or closed work is not normally refundable",
		};
	}
	if (
		requestAgeDays > 14 &&
		!["non_delivery", "scope_mismatch"].includes(String(request.refund_reason_category ?? ""))
	) {
		return {
			eligible: false,
			reason: "Refund review must normally be requested within 14 days of payment",
		};
	}

	return { eligible: true, reason: "Eligible for support review" };
}
