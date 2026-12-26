import type { RequestHandler } from "express";

import { getActiveServiceAreas } from "../services/service-area.service.js";

// GET /api/areas
// Public: only active service areas can be selected for new requests.
export const listActiveServiceAreas: RequestHandler = async (
    _req,
    res,
    next
) => {
    try {
        const areas = await getActiveServiceAreas();

        res.status(200).json({
            success: true,
            message: "Active service areas retrieved successfully.",
            data: areas,
        });
    } catch (error) {
        next(error);
    }
};
