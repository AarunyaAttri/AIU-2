import express from "express";
import {
  generateSessionQR,
  markAttendanceViaLink,
  verifyAttendanceToken,
  getActiveSessionsForStudent,
} from "../controllers/qrController.js";
import { protect, authorizeRoles } from "../middleware/authMiddleware.js";

const router = express.Router();

// Teacher routes
router.post("/generate", protect, authorizeRoles("teacher"), generateSessionQR);

// Student routes
router.post("/mark", protect, authorizeRoles("student"), markAttendanceViaLink);
router.get("/verify-token", verifyAttendanceToken); // No auth needed - just token validation
router.get("/active-sessions", protect, authorizeRoles("student"), getActiveSessionsForStudent);

export default router;