import "dotenv/config";

import { auth } from "../lib/auth.js";
import {
    authDatabase,
    connectAuthDB,
    disconnectAuthDB,
} from "../config/auth-database.js";

const requiredEnvVariables = [
    "INITIAL_ADMIN_NAME",
    "INITIAL_ADMIN_EMAIL",
    "INITIAL_ADMIN_PASSWORD",
    "INITIAL_ADMIN_PHONE_NUMBER",
] as const;

const getAdminConfig = () => {
    for (const key of requiredEnvVariables) {
        if (!process.env[key]?.trim()) {
            throw new Error(`${key} is missing in .env`);
        }
    }

    const password = process.env.INITIAL_ADMIN_PASSWORD!;

    if (password.length < 8 || password.length > 128) {
        throw new Error(
            "Admin password must be between 8 and 128 characters."
        );
    }

    return {
        name: process.env.INITIAL_ADMIN_NAME!.trim(),
        email: process.env.INITIAL_ADMIN_EMAIL!.trim().toLowerCase(),
        password,
        phoneNumber: process.env.INITIAL_ADMIN_PHONE_NUMBER!.trim(),
    };
};

const seedAdmin = async (): Promise<void> => {
    try {
        await connectAuthDB();

        const adminConfig = getAdminConfig();

        const userCollection = authDatabase.collection("user");

        const existingUser = await userCollection.findOne({
            email: adminConfig.email,
        });

        if (existingUser) {
            if (existingUser.role === "admin") {
                console.log("Initial Admin already exists. No changes made.");
                return;
            }

            throw new Error(
                "An account with this email already exists. Refusing to change its role automatically."
            );
        }

        const result = await auth.api.signUpEmail({
            body: {
                name: adminConfig.name,
                email: adminConfig.email,
                password: adminConfig.password,
                phoneNumber: adminConfig.phoneNumber,
            },
        });

        const updateResult = await userCollection.updateOne(
            { email: adminConfig.email },
            {
                $set: {
                    role: "admin",
                },
            }
        );

        if (updateResult.matchedCount !== 1) {
            throw new Error(
                "Admin account was created, but its role could not be updated."
            );
        }

        console.log("Initial Admin created successfully.");
        console.log("Admin ID:", result.user.id);
        console.log("Admin Email:", result.user.email);
    } catch (error) {
        console.error("Admin seed failed:", error);
        process.exitCode = 1;
    } finally {
        await disconnectAuthDB();
    }
};

void seedAdmin();