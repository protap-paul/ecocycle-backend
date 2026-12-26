import mongoose, { Schema, type Model } from "mongoose";

import {
    ASSIGNMENT_ACTIONS,
    COLLECTION_REQUEST_STATUSES,
    PAYMENT_STATUSES,
    TIMELINE_ACTOR_ROLES,
    type CollectionRequest,
    type CollectionRequestItem,
    type CollectionRequestTimelineEntry,
    type CustomerSnapshot,
    type OperatorAssignmentHistoryEntry,
    type OperatorSnapshot,
    type RejectionHistoryEntry,
    type ServiceAreaSnapshot,
} from "../types/collection-request.js";

const customerSnapshotSchema = new Schema<CustomerSnapshot>(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: 254,
        },
        phoneNumber: {
            type: String,
            required: true,
            trim: true,
            maxlength: 20,
        },
    },
    { _id: false }
);

const operatorSnapshotSchema = new Schema<OperatorSnapshot>(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: 254,
        },
        phoneNumber: {
            type: String,
            required: true,
            trim: true,
            maxlength: 20,
        },
    },
    { _id: false }
);

const serviceAreaSnapshotSchema = new Schema<ServiceAreaSnapshot>(
    {
        areaId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "ServiceArea",
        },
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        city: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
    },
    { _id: false }
);

const collectionRequestItemSchema =
    new Schema<CollectionRequestItem>(
        {
            categoryId: {
                type: Schema.Types.ObjectId,
                required: true,
                ref: "WasteCategory",
            },
            name: {
                type: String,
                required: true,
                trim: true,
                maxlength: 50,
            },
            image: {
                type: String,
                required: true,
                trim: true,
            },
            pricePerKg: {
                type: Number,
                required: true,
                min: 0,
            },
            acceptedWaste: {
                type: [String],
                default: [],
            },
            estimatedWeight: {
                type: Number,
                required: true,
                min: 0.01,
            },
            estimatedFee: {
                type: Number,
                min: 0,
                default: undefined,
            },
            actualWeight: {
                type: Number,
                default: null,
                min: 0,
            },
            description: {
                type: String,
                default: null,
                trim: true,
                maxlength: 500,
            },
            wasteImage: {
                type: String,
                default: null,
                trim: true,
                maxlength: 1000,
            },
        },
        { _id: false }
    );

const timelineEntrySchema =
    new Schema<CollectionRequestTimelineEntry>(
        {
            status: {
                type: String,
                required: true,
                enum: [...COLLECTION_REQUEST_STATUSES],
            },
            message: {
                type: String,
                required: true,
                trim: true,
                maxlength: 300,
            },
            actorRole: {
                type: String,
                required: true,
                enum: [...TIMELINE_ACTOR_ROLES],
            },
            actorId: {
                type: String,
                default: null,
            },
            createdAt: {
                type: Date,
                default: Date.now,
            },
        },
        { _id: false }
    );

const assignmentHistoryEntrySchema =
    new Schema<OperatorAssignmentHistoryEntry>(
        {
            operatorId: {
                type: Schema.Types.ObjectId,
                required: true,
                ref: "User",
            },
            operatorSnapshot: {
                type: operatorSnapshotSchema,
                required: true,
            },
            assignedBy: {
                type: Schema.Types.ObjectId,
                required: true,
                ref: "User",
            },
            assignedAt: {
                type: Date,
                required: true,
                default: Date.now,
            },
            action: {
                type: String,
                required: true,
                enum: [...ASSIGNMENT_ACTIONS],
            },
            previousOperatorId: {
                type: Schema.Types.ObjectId,
                default: null,
                ref: "User",
            },
            previousOperatorSnapshot: {
                type: operatorSnapshotSchema,
                default: null,
            },
            note: {
                type: String,
                default: null,
                trim: true,
                maxlength: 500,
            },
        },
        { _id: false }
    );

const rejectionHistoryEntrySchema =
    new Schema<RejectionHistoryEntry>(
        {
            reason: {
                type: String,
                required: true,
                trim: true,
                maxlength: 500,
            },
            rejectedBy: {
                type: Schema.Types.ObjectId,
                required: true,
                ref: "User",
            },
            rejectedAt: {
                type: Date,
                required: true,
                default: Date.now,
            },
            previousStatus: {
                type: String,
                required: true,
                enum: [...COLLECTION_REQUEST_STATUSES],
            },
        },
        { _id: false }
    );

const collectionRequestSchema = new Schema<CollectionRequest>(
    {
        requestNumber: {
            type: String,
            required: [true, "Request number is required"],
            unique: true,
            trim: true,
            uppercase: true,
            maxlength: 30,
        },

        customerId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },

        customerSnapshot: {
            type: customerSnapshotSchema,
            required: true,
        },

        items: {
            type: [collectionRequestItemSchema],
            required: true,
            validate: {
                validator: (items: CollectionRequestItem[]) =>
                    items.length > 0,
                message:
                    "At least one waste category item is required",
            },
        },

        pickupAddress: {
            type: String,
            required: [true, "Pickup address is required"],
            trim: true,
            minlength: 10,
            maxlength: 300,
        },

        serviceAreaSnapshot: {
            type: serviceAreaSnapshotSchema,
            required: true,
        },

        preferredPickupDate: {
            type: Date,
            required: true,
        },

        preferredPickupTime: {
            type: String,
            required: true,
            trim: true,
            maxlength: 50,
        },

        // Confirmed schedule set by the assigned Operator. The preferred
        // fields above stay untouched as the Customer's original request.
        scheduledPickupDate: {
            type: Date,
            default: null,
        },

        scheduledPickupTime: {
            type: String,
            default: null,
            trim: true,
            maxlength: 50,
        },

        scheduledAt: {
            type: Date,
            default: null,
        },

        scheduledBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },

        // Collection record filled by the assigned Operator. The final fee
        // is always calculated by the backend from the saved item prices.
        collectionProofUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 1000,
        },

        collectionNotes: {
            type: String,
            default: null,
            trim: true,
            maxlength: 1000,
        },

        collectedAt: {
            type: Date,
            default: null,
        },

        collectedBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },

        description: {
            type: String,
            default: null,
            trim: true,
            maxlength: 1000,
        },

        wasteImages: {
            type: [String],
            default: [],
        },

        pickupInstructions: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500,
        },

        status: {
            type: String,
            required: true,
            enum: [...COLLECTION_REQUEST_STATUSES],
            default: "REQUESTED",
        },

        paymentStatus: {
            type: String,
            required: true,
            enum: [...PAYMENT_STATUSES],
            default: "UNPAID",
        },

        estimatedFee: {
            type: Number,
            required: true,
            min: 0,
        },

        finalFee: {
            type: Number,
            default: null,
            min: 0,
        },

        operatorId: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },

        operatorSnapshot: {
            type: operatorSnapshotSchema,
            default: null,
        },

        approvedBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },

        approvedAt: {
            type: Date,
            default: null,
        },

        assignmentHistory: {
            type: [assignmentHistoryEntrySchema],
            default: [],
        },

        rejectionReason: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500,
        },

        rejectedBy: {
            type: Schema.Types.ObjectId,
            default: null,
            ref: "User",
        },

        rejectedAt: {
            type: Date,
            default: null,
        },

        rejectionHistory: {
            type: [rejectionHistoryEntrySchema],
            default: [],
        },

        submissionKey: {
            type: String,
            default: undefined,
            trim: true,
            maxlength: 100,
        },

        timeline: {
            type: [timelineEntrySchema],
            default: [],
        },
    },
    {
        timestamps: true,
        versionKey: false,
        collection: "collection_requests",
    }
);

// Admin listing, detail filters and future workflow queries
collectionRequestSchema.index({ createdAt: -1 });
collectionRequestSchema.index({ status: 1, createdAt: -1 });
collectionRequestSchema.index({ paymentStatus: 1, createdAt: -1 });
collectionRequestSchema.index({ customerId: 1, createdAt: -1 });
collectionRequestSchema.index({ operatorId: 1, createdAt: -1 });
collectionRequestSchema.index({ preferredPickupDate: 1 });
// Operator/admin route planning by confirmed pickup date
collectionRequestSchema.index({ scheduledPickupDate: 1 });
// Dashboard revenue/summary filtering
collectionRequestSchema.index({ paymentStatus: 1, status: 1 });
// Dashboard category distribution and category usage checks
collectionRequestSchema.index({ "items.categoryId": 1 });
// Idempotent customer submissions (sparse: admin-created requests have none)
collectionRequestSchema.index(
    { submissionKey: 1 },
    { unique: true, sparse: true }
);

const CollectionRequestModel: Model<CollectionRequest> =
    (mongoose.models.CollectionRequest as
        | Model<CollectionRequest>
        | undefined) ??
    mongoose.model<CollectionRequest>(
        "CollectionRequest",
        collectionRequestSchema
    );

export default CollectionRequestModel;
