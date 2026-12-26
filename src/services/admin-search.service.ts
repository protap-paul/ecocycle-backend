import CollectionRequestModel from "../models/collection-request.model.js";
import OperatorUserModel from "../models/operator-user.model.js";
import ServiceAreaModel from "../models/service-area.model.js";
import WasteCategoryModel from "../models/waste-category.model.js";

import type { AdminGlobalSearchQuery } from "../validators/admin-search.validator.js";

import type { AdminSearchResults } from "../types/admin-search.js";
import type { CollectionRequest } from "../types/collection-request.js";
import type { OperatorUserDocument } from "../types/operator.js";
import type { ServiceArea } from "../types/service-area.js";
import type { WasteCategory } from "../types/waste-category.js";

const OPERATOR_ROLE = "operator";

// Escape user input before using it inside a MongoDB regular expression
const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Unified Admin search across the four Admin resources.
 *
 * Each resource is queried directly in MongoDB with a bounded result set,
 * so the endpoint never loads whole collections into memory.
 */
export const searchAdminResources = async (
    query: AdminGlobalSearchQuery
): Promise<AdminSearchResults> => {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    const limit = query.limit;

    const [categories, operators, areas, requests] = await Promise.all([
        WasteCategoryModel.find({
            $or: [
                { name: pattern },
                { description: pattern },
                { acceptedWaste: pattern },
            ],
        })
            .select("name description isActive pricePerKg")
            .sort({ name: 1, _id: 1 })
            .limit(limit)
            .lean<WasteCategory[]>(),

        OperatorUserModel.find({
            role: OPERATOR_ROLE,
            $or: [
                { name: pattern },
                { email: pattern },
                { phoneNumber: pattern },
            ],
        })
            .select("name email phoneNumber isActive")
            .sort({ name: 1, _id: 1 })
            .limit(limit)
            .lean<OperatorUserDocument[]>(),

        ServiceAreaModel.find({
            $or: [
                { name: pattern },
                { city: pattern },
                { description: pattern },
            ],
        })
            .select("name city isActive")
            .sort({ city: 1, name: 1 })
            .limit(limit)
            .lean<ServiceArea[]>(),

        CollectionRequestModel.find({
            $or: [
                { requestNumber: pattern },
                { "customerSnapshot.name": pattern },
                { "customerSnapshot.email": pattern },
                { "serviceAreaSnapshot.name": pattern },
                { "serviceAreaSnapshot.city": pattern },
                { pickupAddress: pattern },
            ],
        })
            .select(
                "requestNumber customerSnapshot status paymentStatus serviceAreaSnapshot createdAt"
            )
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit)
            .lean<CollectionRequest[]>(),
    ]);

    return {
        query: query.q,
        limitPerType: limit,
        categories: categories.map((category) => ({
            id: category._id.toString(),
            name: category.name,
            description: category.description,
            isActive: category.isActive,
            pricePerKg: category.pricePerKg,
        })),
        operators: operators.map((operator) => ({
            id: operator._id.toString(),
            name: operator.name,
            email: operator.email,
            phoneNumber: operator.phoneNumber ?? "",
            isActive: operator.isActive !== false,
        })),
        areas: areas.map((area) => ({
            id: area._id.toString(),
            name: area.name,
            city: area.city,
            isActive: area.isActive,
        })),
        requests: requests.map((request) => ({
            id: request._id.toString(),
            requestNumber: request.requestNumber,
            customerName: request.customerSnapshot.name,
            status: request.status,
            paymentStatus: request.paymentStatus,
            serviceAreaName: request.serviceAreaSnapshot.name,
            serviceAreaCity: request.serviceAreaSnapshot.city,
            createdAt: new Date(request.createdAt).toISOString(),
        })),
    };
};
