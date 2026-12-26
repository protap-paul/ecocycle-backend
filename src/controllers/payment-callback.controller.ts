import type { RequestHandler, Response } from "express";

import {
    buildPaymentResultRedirectUrl,
    getCallbackOutcomeHint,
    processCancelCallback,
    processFailCallback,
    verifyAndConfirmPayment,
} from "../services/payment-callback.service.js";

import {
    terminalPaymentCallbackSchema,
    verifiedPaymentCallbackSchema,
} from "../validators/payment.validator.js";

const redirectToResult = (
    res: Response,
    outcome: string,
    requestId?: string | null
): void => {
    res.redirect(
        303,
        buildPaymentResultRedirectUrl({
            outcome,
            requestId: requestId ?? null,
        })
    );
};

// POST /api/payments/callback/success
export const handleSuccessCallback: RequestHandler = async (
    req,
    res
) => {
    const parsed = verifiedPaymentCallbackSchema.safeParse(
        req.body ?? {}
    );

    if (!parsed.success) {
        redirectToResult(res, "invalid");
        return;
    }

    try {
        const result = await verifyAndConfirmPayment({
            valId: parsed.data.val_id,
            transactionId: parsed.data.tran_id,
        });

        redirectToResult(
            res,
            getCallbackOutcomeHint(result.outcome),
            result.requestId
        );
    } catch {
        // Browser callbacks never expose gateway or verification details.
        redirectToResult(res, "invalid");
    }
};

// POST /api/payments/callback/fail
export const handleFailCallback: RequestHandler = async (
    req,
    res
) => {
    const parsed = terminalPaymentCallbackSchema.safeParse(
        req.body ?? {}
    );

    if (!parsed.success) {
        redirectToResult(res, "invalid");
        return;
    }

    try {
        const result = await processFailCallback(parsed.data.tran_id);

        redirectToResult(
            res,
            getCallbackOutcomeHint(result.outcome),
            result.requestId
        );
    } catch {
        redirectToResult(res, "invalid");
    }
};

// POST /api/payments/callback/cancel
export const handleCancelCallback: RequestHandler = async (
    req,
    res
) => {
    const parsed = terminalPaymentCallbackSchema.safeParse(
        req.body ?? {}
    );

    if (!parsed.success) {
        redirectToResult(res, "invalid");
        return;
    }

    try {
        const result = await processCancelCallback(
            parsed.data.tran_id
        );

        redirectToResult(
            res,
            getCallbackOutcomeHint(result.outcome),
            result.requestId
        );
    } catch {
        redirectToResult(res, "invalid");
    }
};

// POST /api/payments/callback/ipn
export const handleIpnCallback: RequestHandler = async (
    req,
    res,
    next
) => {
    const parsed = verifiedPaymentCallbackSchema.safeParse(
        req.body ?? {}
    );

    if (!parsed.success) {
        res.status(400).json({
            success: false,
            message: "Invalid IPN payload.",
        });
        return;
    }

    try {
        await verifyAndConfirmPayment({
            valId: parsed.data.val_id,
            transactionId: parsed.data.tran_id,
        });

        // Repeated IPN deliveries are idempotent and also return 200.
        res.status(200).json({
            success: true,
            message: "IPN processed.",
        });
    } catch (error) {
        next(error);
    }
};
