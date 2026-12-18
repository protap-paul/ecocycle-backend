
import "dotenv/config";
import app from "./app.js";
import connectDB from "./config/database.js";

const PORT = Number(process.env.PORT) || 5000;

const startServer = async (): Promise<void> => {
    try {
        // Connect to MongoDB before starting the server
        await connectDB();

        app.listen(PORT, () => {
            console.log(`EcoCycle API is running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Server startup failed:", error);
        process.exit(1);
    }
};

startServer();
