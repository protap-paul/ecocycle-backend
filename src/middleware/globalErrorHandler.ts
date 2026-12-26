
import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { ZodError } from "zod";
import AppError from "../utils/AppError.js";

const globalErrorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next
) => {
    let statusCode = 500;
    let message = "Internal Server Error";

    if (error instanceof AppError) {
        statusCode = error.statusCode;
        message = error.message;
    } else if (error instanceof ZodError) {
        statusCode = 400;
        message = error.issues
            .map((issue) => issue.message)
            .join(", ");
    } else if (error instanceof mongoose.Error.ValidationError) {
        statusCode = 400;
        message = Object.values(error.errors)
            .map((item) => item.message)
            .join(", ");
    } else if (error instanceof mongoose.Error.CastError) {
        statusCode = 400;
        message = "Invalid resource identifier";
    } else if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000
    ) {
        statusCode = 409;
        message = "A record with this value already exists";
    } else if (
        typeof error === "object" &&
        error !== null &&
        "type" in error &&
        error.type === "entity.too.large"
    ) {
        statusCode = 413;
        message = "Request payload is too large";
    }

    const isProduction = process.env.NODE_ENV === "production";

    if (statusCode >= 500 && isProduction) {
        message = "Internal Server Error";
    }

    res.status(statusCode).json({
        success: false,
        status: statusCode >= 500 ? "error" : "fail",
        message,
    });
};

export default globalErrorHandler;
