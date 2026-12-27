
import mongoose from "mongoose";

let connectionPromise: Promise<typeof mongoose> | null = null;

const connectDB = async (): Promise<void> => {
    if (mongoose.connection.readyState === 1) {
        return;
    }

    const mongoURI = process.env.MONGODB_URI;

    if (!mongoURI) {
        throw new Error(
            "MONGODB_URI is not defined in environment variables"
        );
    }

    try {
        if (!connectionPromise) {
            connectionPromise = mongoose.connect(mongoURI);
        }

        await connectionPromise;
    } catch (error) {
        connectionPromise = null;
        console.error("MongoDB connection failed:", error);
        throw error;
    }
};

export default connectDB;
