import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/database.js";
import WasteCategoryModel from "../models/waste-category.model.js";

const updatePlasticImage = async (): Promise<void> => {
    try {
        await connectDB();

        const result = await WasteCategoryModel.updateOne(
            { name: "Plastic" },
            {
                $set: {
                    image: "https://images.unsplash.com/photo-1532996122724-e3c354a0b15b?w=800&q=80",
                },
            }
        );

        if (result.matchedCount === 0) {
            console.error("Plastic category was not found.");
            process.exitCode = 1;
            return;
        }

        console.log("Plastic category image updated successfully.");
        console.log(`Modified records: ${result.modifiedCount}`);
    } catch (error) {
        console.error("Plastic image update failed:", error);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
};

void updatePlasticImage();