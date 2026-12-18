
import type { ErrorRequestHandler } from "express";
import AppError from "../utils/AppError.js";

const globalErrorHandler: ErrorRequestHandler = (
    error,
    _req,
    res,
    _next
) => {
    let statusCode = 500;
    let message = "Internal Server Error";

    if (error instanceof AppError) {
        statusCode = error.statusCode;
        message = error.message;
    } else if (error instanceof Error) {
        message = error.message;
    }

    res.status(statusCode).json({
        success: false,
        status: statusCode >= 500 ? "error" : "fail",
        message,
    });
};

export default globalErrorHandler;
