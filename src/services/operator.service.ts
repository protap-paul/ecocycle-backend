import mongoose, { Types, type QueryFilter } from "mongoose";
import { isAPIError } from "better-auth/api";

import { auth } from "../lib/auth.js";
import CollectionRequestModel from "../models/collection-request.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import RecyclingRecordModel from "../models/recycling-record.model.js";
import AppError from "../utils/AppError.js";

import type {
    ActiveOperatorListItem,
    CreateOperatorInput,
    ListOperatorsQuery,
    OperatorDetails,
    OperatorListItem,
    OperatorListResult,
    OperatorStats,
    OperatorUserDocument,
    UpdateOperatorInput,
} from "../types/operator.js";

const OPERATOR_ROLE = "operator";

// Escape user input before using it inside a MongoDB regular expression
const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toOperatorListItem = (
    user: OperatorUserDocument
): OperatorListItem => ({
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phoneNumber: user.phoneNumber ?? "",
    isActive: user.isActive !== false,
    mustChangePassword: user.mustChangePassword === true,
    createdAt: new Date(user.createdAt).toISOString(),
    updatedAt: new Date(user.updatedAt).toISOString(),
});

const toOperatorDetails = (
    user: OperatorUserDocument
): OperatorDetails => ({
    ...toOperatorListItem(user),
    role: OPERATOR_ROLE,
    emailVerified: user.emailVerified === true,
    image: user.image ?? null,
});

const parseOperatorId = (id: string): Types.ObjectId => {
    if (!Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid operator ID.", 400);
    }

    return new Types.ObjectId(id);
};

const findOperatorDocument = async (
    id: Types.ObjectId
): Promise<OperatorUserDocument | null> =>
    OperatorUserModel.findOne({
        _id: id,
        role: OPERATOR_ROLE,
    }).lean<OperatorUserDocument>();

const deleteAccountDocuments = async (
    userId: Types.ObjectId
): Promise<void> => {
    const session = await mongoose.startSession();

    try {
        await session.withTransaction(async () => {
            await mongoose.connection
                .collection("session")
                .deleteMany({ userId }, { session });

            await mongoose.connection
                .collection("account")
                .deleteMany({ userId }, { session });

            await mongoose.connection
                .collection("user")
                .deleteOne({ _id: userId }, { session });
        });
    } finally {
        await session.endSession();
    }
};

export const getOperatorStats = async (): Promise<OperatorStats> => {
    const [total, inactive] = await Promise.all([
        OperatorUserModel.countDocuments({ role: OPERATOR_ROLE }),
        OperatorUserModel.countDocuments({
            role: OPERATOR_ROLE,
            isActive: false,
        }),
    ]);

    return {
        total,
        active: total - inactive,
        inactive,
    };
};

export const listOperators = async (
    query: ListOperatorsQuery
): Promise<OperatorListResult> => {
    const filter: QueryFilter<OperatorUserDocument> = {
        role: OPERATOR_ROLE,
    };

    if (query.status === "active") {
        filter.isActive = { $ne: false };
    } else if (query.status === "inactive") {
        filter.isActive = false;
    }

    if (query.search) {
        const searchPattern = new RegExp(
            escapeRegExp(query.search),
            "i"
        );

        filter.$or = [
            { name: searchPattern },
            { email: searchPattern },
            { phoneNumber: searchPattern },
        ];
    }

    const skip = (query.page - 1) * query.limit;
    const sortDirection = query.sortOrder === "asc" ? 1 : -1;

    const [documents, total, stats] = await Promise.all([
        OperatorUserModel.find(filter)
            .sort({
                [query.sortBy]: sortDirection,
                _id: -1,
            })
            .skip(skip)
            .limit(query.limit)
            .lean<OperatorUserDocument[]>(),

        OperatorUserModel.countDocuments(filter),

        getOperatorStats(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return {
        operators: documents.map(toOperatorListItem),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasNextPage: query.page < totalPages,
            hasPreviousPage: query.page > 1,
        },
        stats,
    };
};

// Active operators that can receive a collection request assignment
export const getActiveOperators = async (): Promise<
    ActiveOperatorListItem[]
> => {
    const operators = await OperatorUserModel.find({
        role: OPERATOR_ROLE,
        isActive: { $ne: false },
    })
        .sort({ name: 1, _id: 1 })
        .lean<OperatorUserDocument[]>();

    return operators.map((operator) => ({
        id: operator._id.toString(),
        name: operator.name,
        email: operator.email,
        phoneNumber: operator.phoneNumber ?? "",
    }));
};

export const getOperatorById = async (
    id: string
): Promise<OperatorDetails> => {
    const operator = await findOperatorDocument(parseOperatorId(id));

    if (!operator) {
        throw new AppError("Operator not found.", 404);
    }

    return toOperatorDetails(operator);
};

export const createOperator = async (
    input: CreateOperatorInput
): Promise<OperatorDetails> => {
    const email = input.email.toLowerCase();

    const existingUser = await OperatorUserModel.findOne({
        email,
    }).lean();

    if (existingUser) {
        throw new AppError(
            "An account with this email already exists.",
            409
        );
    }

    let createdUserId: Types.ObjectId | null = null;

    try {
        // Better Auth hashes the temporary password and creates the
        // credential account. This is the same supported server API used by
        // the existing admin seed.
        const result = await auth.api.signUpEmail({
            body: {
                name: input.name,
                email,
                password: input.temporaryPassword,
                phoneNumber: input.phoneNumber,
            },
        });

        createdUserId = new Types.ObjectId(result.user.id);

        const updateResult = await OperatorUserModel.updateOne(
            { _id: createdUserId },
            {
                $set: {
                    role: OPERATOR_ROLE,
                    isActive: true,
                    mustChangePassword: true,
                },
            }
        );

        if (updateResult.matchedCount !== 1) {
            throw new Error(
                "Operator account was created, but its role could not be assigned."
            );
        }

        // Sign-up creates a session for the new user. The Admin is creating
        // the account, not signing in as the Operator, so discard it.
        await mongoose.connection
            .collection("session")
            .deleteMany({ userId: createdUserId });

        const operator = await findOperatorDocument(createdUserId);

        if (!operator) {
            throw new Error(
                "Operator account could not be loaded after creation."
            );
        }

        return toOperatorDetails(operator);
    } catch (error) {
        // Compensate a partially created account so no orphan credentials
        // remain in the auth database.
        if (createdUserId) {
            await deleteAccountDocuments(createdUserId).catch(
                (cleanupError: unknown) => {
                    console.error(
                        "Failed to roll back operator account:",
                        cleanupError
                    );
                }
            );
        }

        if (error instanceof AppError) {
            throw error;
        }

        if (isAPIError(error)) {
            if (
                error.statusCode === 422 ||
                /already exists/i.test(error.message)
            ) {
                throw new AppError(
                    "An account with this email already exists.",
                    409
                );
            }

            throw new AppError(
                error.message || "Unable to create the operator account.",
                error.statusCode >= 400 && error.statusCode < 500
                    ? error.statusCode
                    : 400
            );
        }

        throw error;
    }
};

export const updateOperator = async (
    id: string,
    input: UpdateOperatorInput
): Promise<OperatorDetails> => {
    const operatorId = parseOperatorId(id);

    const updatedOperator = await OperatorUserModel.findOneAndUpdate(
        { _id: operatorId, role: OPERATOR_ROLE },
        { $set: input },
        { new: true }
    ).lean<OperatorUserDocument>();

    if (!updatedOperator) {
        throw new AppError("Operator not found.", 404);
    }

    return toOperatorDetails(updatedOperator);
};

export const updateOperatorStatus = async (
    id: string,
    isActive: boolean
): Promise<OperatorDetails> => {
    const operatorId = parseOperatorId(id);

    const updatedOperator = await OperatorUserModel.findOneAndUpdate(
        { _id: operatorId, role: OPERATOR_ROLE },
        { $set: { isActive } },
        { new: true }
    ).lean<OperatorUserDocument>();

    if (!updatedOperator) {
        throw new AppError("Operator not found.", 404);
    }

    if (!isActive) {
        // Deactivation must take effect immediately: revoke every active
        // session. Existing collection records are preserved untouched.
        await mongoose.connection
            .collection("session")
            .deleteMany({ userId: operatorId });
    }

    return toOperatorDetails(updatedOperator);
};

export const deleteOperator = async (
    id: string
): Promise<OperatorDetails> => {
    const operatorId = parseOperatorId(id);

    const operator = await findOperatorDocument(operatorId);

    if (!operator) {
        throw new AppError("Operator not found.", 404);
    }

    // Assigned, historical and recycling references must survive, so an
    // Operator with records is deactivated instead of deleted.
    const [requestCount, recyclingCount] = await Promise.all([
        CollectionRequestModel.countDocuments({
            $or: [
                { operatorId },
                { "assignmentHistory.operatorId": operatorId },
                { collectedBy: operatorId },
            ],
        }),
        RecyclingRecordModel.countDocuments({
            $or: [
                { operatorId },
                { "items.processedBy": operatorId },
            ],
        }),
    ]);

    if (requestCount > 0 || recyclingCount > 0) {
        throw new AppError(
            "This Operator has related collection or recycling records. Deactivate the account instead of deleting it.",
            409
        );
    }

    await deleteAccountDocuments(operatorId);

    return toOperatorDetails(operator);
};

export const markPasswordChanged = async (
    userId: string
): Promise<void> => {
    if (!Types.ObjectId.isValid(userId)) {
        throw new AppError("Invalid user ID.", 400);
    }

    await OperatorUserModel.updateOne(
        { _id: new Types.ObjectId(userId) },
        { $set: { mustChangePassword: false } }
    );
};
