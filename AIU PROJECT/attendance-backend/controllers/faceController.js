import User from "../models/User.js";
import Session from "../models/Session.js";
import ClassSection from "../models/ClassSection.js";
import { extractFaceDescriptor, deleteFile } from "../utils/faceDetection.js";
import path from "path";

// Helper function to calculate Euclidean distance
function euclideanDistance(desc1, desc2) {
  if (desc1.length !== desc2.length) {
    throw new Error("Descriptors must have the same length");
  }
  
  let sum = 0;
  for (let i = 0; i < desc1.length; i++) {
    const diff = desc1[i] - desc2[i];
    sum += diff * diff;
  }
  
  return Math.sqrt(sum);
}

// Helper function to validate descriptor format
function validateDescriptor(descriptor) {
  if (!Array.isArray(descriptor)) {
    return { valid: false, error: "Descriptor must be an array" };
  }
  
  if (descriptor.length !== 128) {
    return { valid: false, error: "Descriptor must contain exactly 128 numbers" };
  }
  
  if (!descriptor.every(num => typeof num === 'number' && !isNaN(num))) {
    return { valid: false, error: "All descriptor values must be valid numbers" };
  }
  
  return { valid: true };
}

// ==========================================
// NEW: Register Face via Image Upload (Student)
// ==========================================
export const registerFaceFromImage = async (req, res) => {
  let uploadedFilePath = null;

  try {
    // Check if file was uploaded
    if (!req.file) {
      return res.status(400).json({ 
        message: "No image file uploaded. Please upload a clear face photo." 
      });
    }

    uploadedFilePath = req.file.path;

    // Find user
    const user = await User.findById(req.user._id);
    if (!user) {
      deleteFile(uploadedFilePath);
      return res.status(404).json({ message: "User not found" });
    }

    // Check if user is blocked
    if (user.isBlocked) {
      deleteFile(uploadedFilePath);
      return res.status(403).json({ 
        message: "Your account is blocked. Cannot register face." 
      });
    }

    // Extract face descriptor from uploaded image
    const result = await extractFaceDescriptor(uploadedFilePath);

    if (!result.success) {
      deleteFile(uploadedFilePath);
      return res.status(400).json({ 
        message: result.error,
        tip: "Please upload a clear photo with your face visible and well-lit"
      });
    }

    const { descriptor, detection } = result;

    // Limit number of stored descriptors
    const MAX_DESCRIPTORS = 5;
    if (user.faceDescriptors.length >= MAX_DESCRIPTORS) {
      deleteFile(uploadedFilePath);
      return res.status(400).json({ 
        message: `Maximum ${MAX_DESCRIPTORS} face photos already registered. Please remove old ones first.` 
      });
    }

    // Add descriptor to user's face descriptors
    user.faceDescriptors.push(descriptor);
    await user.save();

    // Delete the uploaded file after processing (or keep if you want to store photos)
    deleteFile(uploadedFilePath);

    res.status(200).json({
      success: true,
      message: "Face registered successfully from uploaded photo",
      faceDetection: {
        confidence: (detection.score * 100).toFixed(2) + "%",
        detectionBox: detection.box
      },
      totalDescriptors: user.faceDescriptors.length,
      maxDescriptors: MAX_DESCRIPTORS,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        descriptorCount: user.faceDescriptors.length
      }
    });
  } catch (error) {
    if (uploadedFilePath) {
      deleteFile(uploadedFilePath);
    }
    console.error("Register face from image error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// NEW: Verify Face via Image Upload and Mark Attendance (Student)
// ==========================================
export const verifyFaceFromImage = async (req, res) => {
  let uploadedFilePath = null;

  try {
    const { sessionId } = req.body;

    // Check if file was uploaded
    if (!req.file) {
      return res.status(400).json({ 
        message: "No image file uploaded. Please upload your photo." 
      });
    }

    if (!sessionId) {
      deleteFile(req.file.path);
      return res.status(400).json({ 
        message: "Session ID is required" 
      });
    }

    uploadedFilePath = req.file.path;

    // Find user with face descriptors
    const user = await User.findById(req.user._id);
    if (!user) {
      deleteFile(uploadedFilePath);
      return res.status(404).json({ message: "User not found" });
    }

    // Check if user has registered face descriptors
    if (!user.faceDescriptors || user.faceDescriptors.length === 0) {
      deleteFile(uploadedFilePath);
      return res.status(400).json({ 
        message: "No face registered. Please register your face first by uploading a profile photo.",
        action: "register_face"
      });
    }

    // Check if user is blocked
    if (user.isBlocked) {
      deleteFile(uploadedFilePath);
      return res.status(403).json({ 
        message: "Your account is blocked. Cannot mark attendance." 
      });
    }

    // Extract face descriptor from uploaded image
    const result = await extractFaceDescriptor(uploadedFilePath);

    if (!result.success) {
      deleteFile(uploadedFilePath);
      return res.status(400).json({ 
        message: result.error,
        tip: "Please upload a clear photo with your face visible"
      });
    }

    const { descriptor, detection } = result;

    // Find session
    const session = await Session.findById(sessionId).populate({
      path: "classSection",
      populate: [
        { path: "students", select: "_id" },
        { path: "school", select: "name code" }
      ],
    });

    if (!session) {
      deleteFile(uploadedFilePath);
      return res.status(404).json({ message: "Session not found" });
    }

    // Check if session is active
    if (!session.isActive) {
      deleteFile(uploadedFilePath);
      return res.status(400).json({ 
        message: "This session has ended. Attendance cannot be marked.",
        endedAt: session.endTime
      });
    }

    // Verify student belongs to this class
    const isStudentInClass = session.classSection.students.some(
      (student) => student._id.toString() === user._id.toString()
    );

    if (!isStudentInClass) {
      deleteFile(uploadedFilePath);
      return res.status(403).json({ 
        message: "You are not enrolled in this class" 
      });
    }

    // Check if already marked attendance
    const alreadyMarked = session.attendance.some(
      (record) => record.student.toString() === user._id.toString()
    );

    if (alreadyMarked) {
      deleteFile(uploadedFilePath);
      const existingRecord = session.attendance.find(
        (record) => record.student.toString() === user._id.toString()
      );
      return res.status(400).json({ 
        message: "You have already marked attendance for this session",
        markedAt: existingRecord.markedAt,
        method: existingRecord.method
      });
    }

    // Compare incoming descriptor with stored descriptors
    const MATCH_THRESHOLD = 0.6;
    let minDistance = Infinity;
    let matchedDescriptorIndex = -1;

    for (let i = 0; i < user.faceDescriptors.length; i++) {
      const distance = euclideanDistance(descriptor, user.faceDescriptors[i]);
      if (distance < minDistance) {
        minDistance = distance;
        matchedDescriptorIndex = i;
      }
    }

    // Calculate match confidence
    const matchConfidence = Math.max(0, Math.min(100, (1 - minDistance) * 100));

    // Check if face matches
    if (minDistance > MATCH_THRESHOLD) {
      deleteFile(uploadedFilePath);
      return res.status(401).json({ 
        success: false,
        message: "Face verification failed. Photo does not match your registered profile photo.",
        matchScore: matchConfidence.toFixed(2),
        distance: minDistance.toFixed(4),
        threshold: MATCH_THRESHOLD,
        reason: minDistance > MATCH_THRESHOLD * 2 
          ? "Face not recognized" 
          : "Low confidence match",
        action: "try_again_with_clearer_photo"
      });
    }

    // Face matched! Mark attendance
    session.attendance.push({
      student: user._id,
      method: "face",
      markedAt: new Date()
    });

    await session.save();

    // Delete uploaded file after processing
    deleteFile(uploadedFilePath);

    // Populate session details
    await session.populate([
      { path: "teacher", select: "name email" },
      { path: "classSection", select: "className section" }
    ]);

    res.status(200).json({
      success: true,
      message: "Face verified successfully! Attendance marked.",
      verification: {
        matched: true,
        matchConfidence: matchConfidence.toFixed(2) + "%",
        distance: minDistance.toFixed(4),
        threshold: MATCH_THRESHOLD,
        matchedDescriptorIndex,
        faceDetectionConfidence: (detection.score * 100).toFixed(2) + "%"
      },
      attendance: {
        sessionId: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        teacher: session.teacher.name,
        markedAt: new Date(),
        method: "face"
      }
    });
  } catch (error) {
    if (uploadedFilePath) {
      deleteFile(uploadedFilePath);
    }
    console.error("Verify face from image error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Keep all existing functions (registerFaceDescriptor, verifyFaceDescriptor, etc.)
// ... (all previous functions remain the same)

