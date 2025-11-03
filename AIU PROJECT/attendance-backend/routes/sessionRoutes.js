import express from "express";
import {
  startSession,
  endSession,
  markAttendance,
  viewSessionAttendance,
  listSessions,
  getActiveSessions
} from "../controllers/sessionController.js";
import { protect, authorizeRoles } from "../middleware/authMiddleware.js";

const router = express.Router();

// Teacher routes
router.post("/start", protect, authorizeRoles("teacher"), startSession);
router.put("/end/:sessionId", protect, authorizeRoles("teacher"), endSession);
router.get("/active", protect, authorizeRoles("teacher"), getActiveSessions);
router.get("/list", protect, authorizeRoles("teacher", "admin"), listSessions);

// Student route
router.post("/mark", protect, authorizeRoles("student"), markAttendance);

// Admin/teacher view session attendance
router.get("/:sessionId", protect, authorizeRoles("teacher", "admin"), viewSessionAttendance);

export default router;