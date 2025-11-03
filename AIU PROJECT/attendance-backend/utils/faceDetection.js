// ==========================================
// utils/faceDetection.js 
// ==========================================
import * as faceapi from "@vladmandic/face-api";
import canvas from "canvas";
import fs from "fs";
import path from "path";

// Patch nodejs environment for face-api
const { Canvas, Image, ImageData } = canvas;
faceapi.env.monkeyPatch({ Canvas, Image, ImageData });

let modelsLoaded = false;

// Load face-api models (call once on server start)
export async function loadModels() {
  if (modelsLoaded) return;

  const modelsPath = path.join(process.cwd(), "face-models");
  
  // Create models directory if it doesn't exist
  if (!fs.existsSync(modelsPath)) {
    fs.mkdirSync(modelsPath, { recursive: true });
  }

  try {
    await faceapi.nets.ssdMobilenetv1.loadFromDisk(modelsPath);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(modelsPath);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(modelsPath);
    
    modelsLoaded = true;
    console.log("✅ Face-API models loaded successfully");
  } catch (error) {
    console.error("❌ Error loading face-api models:", error);
    throw new Error("Failed to load face recognition models. Please download models first.");
  }
}

// Extract face descriptor from image file
export async function extractFaceDescriptor(imagePath) {
  if (!modelsLoaded) {
    throw new Error("Face recognition models not loaded");
  }

  try {
    // Load image
    const img = await canvas.loadImage(imagePath);
    
    // Detect face and extract descriptor
    const detection = await faceapi
      .detectSingleFace(img)
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!detection) {
      return { success: false, error: "No face detected in image" };
    }

    // Convert Float32Array to regular array
    const descriptor = Array.from(detection.descriptor);

    return {
      success: true,
      descriptor,
      detection: {
        box: detection.detection.box,
        score: detection.detection.score,
      },
    };
  } catch (error) {
    console.error("Error extracting face descriptor:", error);
    return { success: false, error: error.message };
  }
}

// Delete uploaded file
export function deleteFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.error("Error deleting file:", error);
  }
}