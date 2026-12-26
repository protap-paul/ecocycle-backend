import { z } from "zod";

// Strict empty body: amount, currency, customerId, paymentStatus, request
// status and transactionId are rejected instead of silently ignored. The
// server owns every payment value.
export const paymentInitiationBodySchema = z.object({}).strict();

export type PaymentInitiationBody = z.infer<
    typeof paymentInitiationBodySchema
>;

const callbackValueSchema = (maxLength: number) =>
    z.string().trim().min(1).max(maxLength);

// SSLCommerz callbacks are form-encoded and contain many additional fields.
// Extra keys are tolerated, but every value we actually use must be a plain
// string: arrays and objects (for example MongoDB operators) are rejected.
export const verifiedPaymentCallbackSchema = z.looseObject({
    val_id: callbackValueSchema(100),
    tran_id: callbackValueSchema(64),
});

export type VerifiedPaymentCallbackBody = z.infer<
    typeof verifiedPaymentCallbackSchema
>;

// Fail/cancel callbacks are not financially authoritative and only need the
// exact server-generated transaction id.
export const terminalPaymentCallbackSchema = z.looseObject({
    tran_id: callbackValueSchema(64),
});

export type TerminalPaymentCallbackBody = z.infer<
    typeof terminalPaymentCallbackSchema
>;

// Customer payment history query. Unknown filters cannot reach MongoDB.
export const listCustomerPaymentsQuerySchema = z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(10),
});

export type ListCustomerPaymentsQuery = z.infer<
    typeof listCustomerPaymentsQuerySchema
>;
