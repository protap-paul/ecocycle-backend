import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/database.js";
import WasteCategoryModel from "../models/waste-category.model.js";

const wasteCategories = [
    {
        name: "Plastic",
        description: "Collection and recycling of reusable plastic waste.",
        image: "https://images.unsplash.com/photo-1605600659873-d808a13e4d9a",
        acceptedWaste: [
            "Plastic bottles",
            "Plastic containers",
            "Plastic packaging",
        ],
        pricePerKg: 10,
        isActive: true,
    },
    {
        name: "Paper",
        description: "Collection of recyclable paper and cardboard materials.",
        image: "https://images.unsplash.com/photo-1532153259564-a5f24f261f51",
        acceptedWaste: [
            "Newspapers",
            "Cardboard",
            "Office paper",
        ],
        pricePerKg: 5,
        isActive: true,
    },
    {
        name: "Glass",
        description: "Collection of reusable and recyclable glass materials.",
        image: "https://images.unsplash.com/photo-1602523961358-f9f03dd557db",
        acceptedWaste: [
            "Glass bottles",
            "Glass jars",
            "Glass containers",
        ],
        pricePerKg: 8,
        isActive: true,
    },
    {
        name: "Metal",
        description: "Collection of recyclable metal waste and scrap materials.",
        image: "https://images.unsplash.com/photo-1504917595217-d4dc5ebe6122",
        acceptedWaste: [
            "Aluminium cans",
            "Iron scrap",
            "Metal containers",
        ],
        pricePerKg: 15,
        isActive: true,
    },
    {
        name: "Organic",
        description: "Collection of biodegradable organic household waste.",
        image: "https://images.unsplash.com/photo-1540420773420-3366772f4999",
        acceptedWaste: [
            "Fruit peels",
            "Vegetable scraps",
            "Food leftovers",
        ],
        pricePerKg: 3,
        isActive: true,
    },
];

const seedWasteCategories = async (): Promise<void> => {
    try {
        await connectDB();

        const operations = wasteCategories.map((category) => ({
            updateOne: {
                filter: { name: category.name },
                update: {
                    $setOnInsert: category,
                },
                upsert: true,
            },
        }));

        const result = await WasteCategoryModel.bulkWrite(operations);

        console.log("Waste category seeding completed.");
        console.log(`Inserted: ${result.upsertedCount}`);
        console.log(`Already existing: ${wasteCategories.length - result.upsertedCount}`);
    } catch (error) {
        console.error("Waste category seeding failed:", error);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
};

void seedWasteCategories();