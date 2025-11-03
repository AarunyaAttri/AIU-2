import express from "express";
import {
  markAttendanceUnified,
  getStudentAttendance,
  getStudentSummary,
  getClassSummary,
  getOverallAnalytics
} from "../controllers/attendanceController.js";
import { protect, authorizeRoles } from "../middleware/authMiddleware.js";

const router = express.Router();

// Mark attendance (unified endpoint)
router.post("/mark", protect, authorizeRoles("student"), markAttendanceUnified);

// Student attendance records
router.get(
  "/student/:id",
  protect,
  authorizeRoles("student", "parent", "admin", "teacher"),
  getStudentAttendance
);

// Student attendance summary
router.get(
  "/student/:id/summary",
  protect,
  authorizeRoles("student", "parent", "admin", "teacher"),
  getStudentSummary
);

// Class attendance summary
router.get(
  "/class/:classId/summary",
  protect,
  authorizeRoles("teacher", "admin"),
  getClassSummary
);

// Overall analytics (admin only)
router.get(
  "/analytics",
  protect,
  authorizeRoles("admin"),
  getOverallAnalytics
);

export default router;