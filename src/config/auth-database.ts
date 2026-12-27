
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

let authConnectionPromise: Promise<MongoClient> | null = null;
let isAuthConnected = false;

export const connectAuthDB = async (): Promise<void> => {
    if (isAuthConnected) {
        return;
    }

    try {
        if (!authConnectionPromise) {
            authConnectionPromise = authMongoClient.connect();
        }

        await authConnectionPromise;
        isAuthConnected = true;
    } catch (error) {
        authConnectionPromise = null;
        isAuthConnected = false;
        console.error("Better Auth MongoDB connection failed:", error);
        throw error;
    }
};

export const disconnectAuthDB = async (): Promise<void> => {
    authConnectionPromise = null;
    isAuthConnected = false;
    await authMongoClient.close();

    console.log("Better Auth MongoDB disconnected successfully");
};
