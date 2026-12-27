
import type {} from "./types/express.js";
import express, { type Application } from "express";
import cors from "cors";
import connectDB from "./config/database.js";
import { connectAuthDB } from "./config/auth-database.js";
import globalErrorHandler from "./middleware/globalErrorHandler.js";
import { createInMemoryRateLimiter } from "./middleware/rateLimit.js";
import wasteCategoryRoutes from "./routes/waste-category.routes.js";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./lib/auth.js";
import verifyToken from "./middleware/verifyToken.js";
import adminWasteCategoryRoutes from "./routes/admin-waste-category.routes.js";
import adminOperatorRoutes from "./routes/admin-operator.routes.js";
import adminServiceAreaRoutes from "./routes/admin-service-area.routes.js";
import adminRecyclingCenterRoutes from "./routes/admin-recycling-center.routes.js";
import serviceAreaRoutes from "./routes/service-area.routes.js";
import adminCollectionRequestRoutes from "./routes/admin-collection-request.routes.js";
import adminDashboardRoutes from "./routes/admin-dashboard.routes.js";
import adminSearchRoutes from "./routes/admin-search.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import collectionRequestRoutes from "./routes/collection-request.routes.js";
import paymentCallbackRoutes from "./routes/payment-callback.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import operatorRoutes from "./routes/operator.routes.js";
import meRoutes from "./routes/me.routes.js";
import notificationRoutes from "./routes/notification.routes.js";

const app: Application = express();

const CLIENT_URL =
    process.env.CLIENT_URL || "http://localhost:3000";

// Hide Express technology information
app.disable("x-powered-by");

// Trust Vercel's reverse proxy headers (HTTPS & client IP)
app.set("trust proxy", 1);

// Global middlewares
app.use(
    cors({
        origin: CLIENT_URL,
        credentials: true,
    })
);

// Per-IP hardening for expensive or credential-handling endpoints.
// Process-local by design; production multi-instance deployments should also
// place a shared rate limiter in front of the API.
const authRateLimit = createInMemoryRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 120,
    message: "Too many authentication attempts. Please try again later.",
});
const uploadRateLimit = createInMemoryRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: "Too many image uploads. Please try again later.",
});
const paymentRateLimit = createInMemoryRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: "Too many payment requests. Please try again later.",
});

// Ensure MongoDB connections are initialized in serverless environments
app.use(async (req, _res, next) => {
    if (req.path === "/" || req.path === "/api/health") {
        next();
        return;
    }

    try {
        await Promise.all([connectDB(), connectAuthDB()]);
        next();
    } catch (error) {
        next(error);
    }
});

// Better Auth handler
// Must be registered before body-parsing middleware
app.all("/api/auth/*splat", authRateLimit, toNodeHandler(auth));

// Parse incoming request bodies with size limits
app.use(express.json({ limit: "1mb" }));

app.use(
    express.urlencoded({
        extended: false,
        limit: "10kb",
        parameterLimit: 100,
    })
);

// Public waste category routes
app.use("/api/categories", wasteCategoryRoutes);

// Public active service area routes
app.use("/api/areas", serviceAreaRoutes);

// Public AI Waste Management Assistant (no database access)
app.use("/api/ai", aiRoutes);

// Authenticated image uploads (ImgBB)
app.use("/api/uploads", uploadRateLimit, uploadRoutes);

// Customer collection request creation
app.use("/api/requests", collectionRequestRoutes);

// Public SSLCommerz callbacks. Must be mounted before the authenticated
// payment router, which applies Customer JWT middleware to /api/payments.
app.use("/api/payments/callback", paymentCallbackRoutes);

// Customer payment initiation (identity always comes from the JWT)
app.use("/api/payments", paymentRateLimit, paymentRoutes);

// Protected Operator routes (dashboard + request foundation)
app.use("/api/operator", operatorRoutes);

// Protected Admin waste category routes
app.use("/api/admin/categories", adminWasteCategoryRoutes);

// Protected Admin operator management routes
app.use("/api/admin/operators", adminOperatorRoutes);

// Protected Admin service area management routes
app.use("/api/admin/areas", adminServiceAreaRoutes);

// Protected Admin recycling center management routes
app.use("/api/admin/recycling-centers", adminRecyclingCenterRoutes);

// Protected Admin collection request routes
app.use("/api/admin/requests", adminCollectionRequestRoutes);

// Protected Admin dashboard statistics and charts
app.use("/api/admin/dashboard", adminDashboardRoutes);

// Protected global Admin search across Admin resources
app.use("/api/admin/search", adminSearchRoutes);

// Root and health check routes
app.get("/", (_req, res) => {
    res.status(200).json({
        success: true,
        message: "EcoCycle API is running!",
    });
});

app.get("/api/health", (_req, res) => {
    res.status(200).json({
        success: true,
        message: "EcoCycle API is running!",
    });
});

// Authentication verification route
app.get("/api/me", verifyToken, (req, res) => {
    res.status(200).json({
        success: true,
        message: "Authentication verified successfully.",
        user: req.user,
    });
});

// Authenticated user account routes
app.use("/api/me", meRoutes);

// Authenticated in-app notifications (own notifications only)
app.use("/api/notifications", notificationRoutes);

// Global error handler must remain after all routes
app.use(globalErrorHandler);

export default app;
