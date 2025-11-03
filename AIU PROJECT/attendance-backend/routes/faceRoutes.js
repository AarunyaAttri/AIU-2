// ==========================================
// routes/faceRoutes.js
// ==========================================
import express from "express";
import upload from "../middleware/uploadMiddleware.js";
import {
  registerFaceFromImage,
  verifyFaceFromImage
} from "../controllers/faceController.js";
import { protect, authorizeRoles } from "../middleware/authMiddleware.js";

const router = express.Router();

// Image upload routes (NEW)
router.post(
  "/register-image", 
  protect, 
  authorizeRoles("student"),
  upload.single("faceImage"),
  registerFaceFromImage
);

router.post(
  "/verify-image", 
  protect, 
  authorizeRoles("student"),
  upload.single("faceImage"),
  verifyFaceFromImage
);

// NOTE: legacy descriptor-based endpoints were removed in favour of image-upload flows.
// If you still need descriptor endpoints (register/verify/info/remove/clear),
// implement and export them from `controllers/faceController.js` and re-enable here.

export default router;