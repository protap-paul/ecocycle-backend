
import { MongoClient } from "mongodb";

const mongoURI = process.env.MONGODB_URI;

if (!mongoURI) {
    throw new Error(
        "MONGODB_URI is not defined in environment variables"
    );
}

// Dedicated MongoDB client for Better Auth
export const authMongoClient = new MongoClient(mongoURI);

// Use the database specified in the MongoDB connection string
export const authDatabase = authMongoClient.db();

export const connectAuthDB = async (): Promise<void> => {
    try {
        await authMongoClient.connect();

        console.log("Better Auth MongoDB connected successfully");
    } catch (error) {
        console.error("Better Auth MongoDB connection failed:", error);
        throw error;
    }
};

export const disconnectAuthDB = async (): Promise<void> => {
    await authMongoClient.close();

    console.log("Better Auth MongoDB disconnected successfully");
};
