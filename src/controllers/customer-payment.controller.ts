import type { Request, RequestHandler } from "express";

import * as paymentService from "../services/payment.service.js";

import {
    listCustomerPaymentsQuerySchema,
    paymentInitiationBodySchema,
} from "../validators/payment.validator.js";

const getRequestId = (req: Request): string => {
    const rawId = req.params.requestId;

    return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

// POST /api/payments/requests/:requestId
export const initiatePayment: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const validationResult = paymentInitiationBodySchema.safeParse(
            req.body ?? {}
        );

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid payment request information.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result = await paymentService.initiatePayment(
            req.user.id,
            getRequestId(req)
        );

        res.status(result.reused ? 200 : 201).json({
            success: true,
            message: result.reused
                ? "Existing payment session retrieved successfully."
                : "Payment session created successfully.",
            data: result.payment,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/payments
export const listPayments: RequestHandler = async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const validationResult =
            listCustomerPaymentsQuerySchema.safeParse(req.query);

        if (!validationResult.success) {
            res.status(400).json({
                success: false,
                message: "Invalid payment query parameters.",
                errors: validationResult.error.issues,
            });
            return;
        }

        const result = await paymentService.listCustomerPayments(
            req.user.id,
            validationResult.data
        );

        res.status(200).json({
            success: true,
            message: "Payments retrieved successfully.",
            data: result.payments,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// GET /api/payments/requests/:requestId
export const getRequestPayments: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
            return;
        }

        const result =
            await paymentService.getCustomerRequestPayments(
                req.user.id,
                getRequestId(req)
            );

        res.status(200).json({
            success: true,
            message: "Request payments retrieved successfully.",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};
