import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import connectDB from "./config/db.js";
import { loadModels } from "./utils/faceDetection.js";
import healthRoutes from "./routes/healthRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import sessionRoutes from "./routes/sessionRoutes.js";
import qrRoutes from "./routes/qrRoutes.js";
import faceRoutes from "./routes/faceRoutes.js";
import attendanceRoutes from "./routes/attendanceRoutes.js";


dotenv.config();
connectDB();
loadModels().catch(err => {
  console.error("Failed to load face recognition models:", err);
  console.error("Please download models from: https://github.com/vladmandic/face-api/tree/master/model");
});

// Load face-api models on server start
loadModels().catch(err => {
  console.error("Failed to load face recognition models:", err);
  console.error("Please download models from: https://github.com/vladmandic/face-api/tree/master/model");
});

const app = express();
app.use(cors());
app.use(express.json());

// Routes
app.use("/api", healthRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/qr", qrRoutes);
app.use("/api/face", faceRoutes);
app.use("/api/attendance", attendanceRoutes);

app.get("/", (req, res) => {
  res.send("Welcome to the Automated Attendance System API");
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));