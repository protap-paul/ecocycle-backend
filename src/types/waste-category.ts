import type { Types } from "mongoose";
import { createWasteCategorySchema } from "../validators/waste-category.validator.js";
import z from "zod";

export interface WasteCategory {
    _id: Types.ObjectId;
    name: string;
    description: string;
    image: string;
    acceptedWaste: string[];
    pricePerKg: number;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export type CreateWasteCategoryInput = z.infer<
    typeof createWasteCategorySchema
>;