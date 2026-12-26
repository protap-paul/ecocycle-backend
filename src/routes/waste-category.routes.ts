import { Router } from "express";
import {
    getActiveWasteCategories,
} from "../controllers/waste-category.controller.js";

const router = Router();

router.get("/", getActiveWasteCategories);

export default router;