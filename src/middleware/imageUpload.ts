import express from "express";

import {
    MAX_IMAGE_UPLOAD_BYTES,
    SUPPORTED_IMAGE_MIME_TYPES,
} from "../utils/image-file.js";

// Raw binary body limited to image content types. Unsupported content types
// are left unparsed and rejected by the controller, and oversized bodies
// become the existing 413 response.
export const imageUploadParser = express.raw({
    type: [...SUPPORTED_IMAGE_MIME_TYPES],
    limit: MAX_IMAGE_UPLOAD_BYTES,
});
