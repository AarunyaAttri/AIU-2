import QRCode from "qrcode";
import crypto from "crypto";
import Session from "../models/Session.js";
import ClassSection from "../models/ClassSection.js";
import School from "../models/School.js";
import User from "../models/User.js";

// Helper function to calculate distance between two coordinates (Haversine formula)
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Earth's radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c; // Distance in meters
}

// Helper function to generate secure attendance token
function generateAttendanceToken(sessionId, schoolCode) {
  const payload = {
    sessionId,
    schoolCode,
    timestamp: Date.now(),
    expiresAt: Date.now() + 30 * 60 * 1000, // Valid for 30 minutes
  };

  // Create HMAC signature for security
  const secret = process.env.QR_SECRET || process.env.JWT_SECRET;
  const payloadString = JSON.stringify(payload);
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payloadString)
    .digest("hex");

  const token = Buffer.from(JSON.stringify({ ...payload, signature })).toString("base64");
  
  return {
    payload,
    signature,
    token,
  };
}

// Helper function to verify attendance token payload and signature
function verifyQRToken(token) {
  try {
    const decoded = JSON.parse(Buffer.from(token, "base64").toString());
    const { signature, ...payload } = decoded;

    // Verify signature
    const secret = process.env.QR_SECRET || process.env.JWT_SECRET;
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(JSON.stringify(payload))
      .digest("hex");

    if (signature !== expectedSignature) {
      return { valid: false, error: "Invalid QR code signature" };
    }

    // Check expiration
    if (Date.now() > payload.expiresAt) {
      return { valid: false, error: "QR code has expired. Please ask teacher for new QR code." };
    }

    return { valid: true, payload };
  } catch (error) {
    return { valid: false, error: "Invalid QR code format" };
  }
}

// ==========================================
// Generate QR Code for Session (Teacher)
// ==========================================
export const generateSessionQR = async (req, res) => {
  try {
    const { sessionId } = req.body;

    if (!sessionId) {
      return res.status(400).json({ message: "Session ID is required" });
    }

    // Find session and populate class with school
    const session = await Session.findById(sessionId)
      .populate({
        path: "classSection",
        populate: { path: "school" },
      })
      .populate("teacher", "name email");

    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    // Verify teacher owns this session
    if (session.teacher._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "You can only generate QR codes for your own sessions",
      });
    }

    // Check if session is active
    if (!session.isActive) {
      return res.status(400).json({
        message: "Cannot generate QR code for inactive session",
      });
    }

    // Get school details
    const school = session.classSection.school;
    if (!school || !school.location) {
      return res.status(400).json({
        message: "School location not configured. Please contact admin.",
      });
    }

    // Generate secure attendance token
    const { token, payload } = generateAttendanceToken(sessionId, school.code);

    // Create attendance URL that student will visit
    const baseUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    const attendanceUrl = `${baseUrl}/attendance/mark?token=${token}`;

    // Create QR code data URL with the attendance link
    const qrDataUrl = await QRCode.toDataURL(attendanceUrl, {
      errorCorrectionLevel: "H",
      type: "image/png",
      width: 300,
      margin: 2,
    });

    res.status(200).json({
      message: "QR code generated successfully",
      qrCode: qrDataUrl,
      attendanceUrl: attendanceUrl,
      session: {
        id: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        startTime: session.startTime,
      },
      school: {
        name: school.name,
        code: school.code,
      },
      qrValidUntil: new Date(payload.expiresAt).toISOString(),
      validityMinutes: 30,
      instructions: "Student should scan QR code which will redirect them to attendance marking page"
    });
  } catch (error) {
    console.error("Generate QR error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Verify Token and Get Session Info (For Frontend)
// ==========================================
export const verifyAttendanceToken = async (req, res) => {
  try {
    const { token } = req.query;

    if (!token) {
      return res.status(400).json({ message: "Token is required" });
    }

  // Verify token
  const tokenVerification = verifyQRToken(token);
    if (!tokenVerification.valid) {
      return res.status(400).json({ message: tokenVerification.error });
    }

    const { sessionId, schoolCode } = tokenVerification.payload;

    // Find session
    const session = await Session.findById(sessionId)
      .populate("teacher", "name email")
      .populate({
        path: "classSection",
        select: "className section school",
        populate: { path: "school", select: "name code location" }
      });

    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    if (!session.isActive) {
      return res.status(400).json({ 
        message: "This session has ended",
        endedAt: session.endTime
      });
    }

    // Verify school code
    if (session.classSection.school.code !== schoolCode) {
      return res.status(400).json({ message: "Invalid QR code" });
    }

    res.status(200).json({
      valid: true,
      session: {
        id: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        teacher: session.teacher.name,
        startTime: session.startTime,
      },
      school: session.classSection.school,
      message: "Token is valid. Please login and confirm your location to mark attendance."
    });
  } catch (error) {
    console.error("Verify token error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Mark Attendance via Link (Student)
// ==========================================
export const markAttendanceViaLink = async (req, res) => {
  try {
    const { token, latitude, longitude } = req.body;

    if (!token) {
      return res.status(400).json({ message: "Token is required" });
    }

    if (!latitude || !longitude) {
      return res.status(400).json({
        message: "Location data is required. Please enable location access.",
      });
    }

  // Verify token
  const tokenVerification = verifyQRToken(token);
    if (!tokenVerification.valid) {
      return res.status(400).json({ message: tokenVerification.error });
    }

    const { sessionId, schoolCode } = tokenVerification.payload;

    // Find session and populate school
    const session = await Session.findById(sessionId).populate({
      path: "classSection",
      populate: [
        { path: "school" },
        { path: "students", select: "_id" },
      ],
    });

    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    // Check if session is active
    if (!session.isActive) {
      return res.status(400).json({
        message: "This session has ended. Attendance cannot be marked.",
        endedAt: session.endTime
      });
    }

    // Verify school code matches
    if (session.classSection.school.code !== schoolCode) {
      return res.status(400).json({
        message: "Invalid QR code for this session",
      });
    }

    // Verify student belongs to this class
    const isStudentInClass = session.classSection.students.some(
      (student) => student._id.toString() === req.user._id.toString()
    );

    if (!isStudentInClass) {
      return res.status(403).json({
        message: "You are not enrolled in this class",
      });
    }

    // Verify location - student must be at school
    const school = session.classSection.school;
    const distance = calculateDistance(
      latitude,
      longitude,
      school.location.latitude,
      school.location.longitude
    );

    if (distance > school.location.radiusMeters) {
      return res.status(403).json({
        message: `You must be within ${school.location.radiusMeters}m of school to mark attendance`,
        yourDistance: Math.round(distance),
        allowedDistance: school.location.radiusMeters,
        distanceFromSchool: `${Math.round(distance)}m away from school`,
      });
    }

    // Check if already marked
    const alreadyMarked = session.attendance.some(
      (record) => record.student.toString() === req.user._id.toString()
    );

    if (alreadyMarked) {
      const existingRecord = session.attendance.find(
        (record) => record.student.toString() === req.user._id.toString()
      );
      return res.status(400).json({
        message: "You have already marked attendance for this session",
        markedAt: existingRecord.markedAt
      });
    }

    // Mark attendance
    session.attendance.push({
      student: req.user._id,
      method: "qr",
      markedAt: new Date(),
    });

    await session.save();

    res.status(200).json({
      success: true,
      message: "Attendance marked successfully!",
      details: {
        sessionId: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        markedAt: new Date(),
        method: "qr",
        location: {
          distanceFromSchool: `${Math.round(distance)}m`,
          verified: true,
        },
      },
    });
  } catch (error) {
    console.error("Mark attendance via link error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Get Active Sessions for Student
// ==========================================
export const getActiveSessionsForStudent = async (req, res) => {
  try {
    // Find classes student is enrolled in
    const classes = await ClassSection.find({
      students: req.user._id,
    }).select("_id");

    const classIds = classes.map((c) => c._id);

    // Find active sessions for those classes
    const activeSessions = await Session.find({
      classSection: { $in: classIds },
      isActive: true,
    })
      .populate("teacher", "name email")
      .populate("classSection", "className section")
      .populate({
        path: "classSection",
        populate: { path: "school", select: "name code location" },
      })
      .sort({ startTime: -1 });

    // Check which sessions student has already marked
    const sessionsWithStatus = activeSessions.map((session) => {
      const hasMarked = session.attendance.some(
        (att) => att.student.toString() === req.user._id.toString()
      );

      return {
        id: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        teacher: session.teacher.name,
        startTime: session.startTime,
        school: session.classSection.school,
        attendanceMarked: hasMarked,
        markedAt: hasMarked
          ? session.attendance.find(
              (att) => att.student.toString() === req.user._id.toString()
            ).markedAt
          : null,
      };
    });

    res.status(200).json({
      count: sessionsWithStatus.length,
      sessions: sessionsWithStatus,
    });
  } catch (error) {
    console.error("Get active sessions error:", error);
    res.status(500).json({ message: error.message });
  }
};