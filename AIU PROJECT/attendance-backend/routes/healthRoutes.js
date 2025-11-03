import express from "express";
const router = express.Router();

router.get("/health", (req, res) => {
  res.json({ message: "Server running" });
});

export default router;
