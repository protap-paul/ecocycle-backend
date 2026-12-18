
import express, { type Application } from "express";
import cors from "cors";
import globalErrorHandler from "./middleware/globalErrorHandler.js";

const app: Application = express();

// Global middlewares
app.use(
    cors({
        origin: process.env.CLIENT_URL || "http://localhost:3000",
        credentials: true,
    })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check route
app.get("/api/health", (_req, res) => {
    res.status(200).json({
        success: true,
        message: "EcoCycle API is running!",
    });
});

// Global error handler (must be after routes)
app.use(globalErrorHandler);

export default app;
