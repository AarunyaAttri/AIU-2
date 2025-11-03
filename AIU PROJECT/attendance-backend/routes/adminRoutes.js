import express from "express";
import { protect, authorizeRoles } from "../middleware/authMiddleware.js";
import {
  createSchool,
  createClass,
  assignUserToClass,
  blockUser,
  listSchools,
  listClasses,
  getClassDetails,
  listUsers
} from "../controllers/adminController.js";

const router = express.Router();

// All routes require admin authentication
router.use(protect, authorizeRoles("admin"));

// School management
router.post("/schools", createSchool);
router.get("/schools", listSchools);

// Class management
router.post("/classes", createClass);
router.get("/classes", listClasses);
router.get("/classes/:classId", getClassDetails);

// User management
router.post("/assign", assignUserToClass);
router.put("/users/:userId/block", blockUser);
router.get("/users", listUsers);

export default router;