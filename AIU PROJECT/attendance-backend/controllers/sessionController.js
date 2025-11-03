import Session from "../models/Session.js";
import ClassSection from "../models/ClassSection.js";
import User from "../models/User.js";

// Teacher starts a new session
export const startSession = async (req, res) => {
  try {
    const { classSectionId, subject } = req.body;

    // Validate required fields
    if (!classSectionId || !subject) {
      return res.status(400).json({ 
        message: "Class section ID and subject are required" 
      });
    }

    // Find class section and populate teachers
    const classSection = await ClassSection.findById(classSectionId)
      .populate("teachers", "_id name email")
      .populate("students", "_id name email uniqueId");

    if (!classSection) {
      return res.status(404).json({ message: "Class section not found" });
    }

    // Verify teacher is assigned to this class
    const isTeacherAssigned = classSection.teachers.some(
      (teacher) => teacher._id.toString() === req.user._id.toString()
    );

    if (!isTeacherAssigned) {
      return res.status(403).json({ 
        message: "You are not assigned to this class section" 
      });
    }

    // Check if there's already an active session for this class and subject
    const activeSession = await Session.findOne({
      classSection: classSectionId,
      subject,
      isActive: true,
    });

    if (activeSession) {
      return res.status(400).json({ 
        message: "An active session already exists for this class and subject",
        existingSession: {
          id: activeSession._id,
          startTime: activeSession.startTime
        }
      });
    }

    // Create new session
    const newSession = await Session.create({
      classSection: classSectionId,
      subject,
      teacher: req.user._id,
    });

    // Populate session details for response
    await newSession.populate([
      { path: "classSection", select: "className section school" },
      { path: "teacher", select: "name email uniqueId" }
    ]);

    res.status(201).json({ 
      message: "Session started successfully", 
      session: newSession,
      totalStudents: classSection.students.length
    });
  } catch (error) {
    console.error("Start session error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Teacher ends an active session
export const endSession = async (req, res) => {
  try {
    const { sessionId } = req.params;

    // Find session
    const session = await Session.findById(sessionId)
      .populate("classSection", "className section students")
      .populate("teacher", "name email");

    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    // Verify the requesting teacher owns this session
    if (session.teacher._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({ 
        message: "Unauthorized: You can only end your own sessions" 
      });
    }

    // Check if session is already ended
    if (!session.isActive) {
      return res.status(400).json({ 
        message: "Session is already ended",
        endedAt: session.endTime
      });
    }

    // End the session
    session.isActive = false;
    session.endTime = new Date();
    await session.save();

    // Calculate attendance statistics
    const totalStudents = session.classSection.students.length;
    const presentCount = session.attendance.length;
    const absentCount = totalStudents - presentCount;
    const attendancePercentage = totalStudents > 0 
      ? ((presentCount / totalStudents) * 100).toFixed(2) 
      : 0;

    res.status(200).json({ 
      message: "Session ended successfully", 
      session,
      statistics: {
        totalStudents,
        present: presentCount,
        absent: absentCount,
        attendancePercentage: `${attendancePercentage}%`
      }
    });
  } catch (error) {
    console.error("End session error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Student marks their attendance
export const markAttendance = async (req, res) => {
  try {
    const { sessionId, method } = req.body;

    // Validate required fields
    if (!sessionId) {
      return res.status(400).json({ message: "Session ID is required" });
    }

    // Validate method if provided
    const validMethods = ["face", "qr", "manual"];
    const attendanceMethod = method || "face";
    
    if (!validMethods.includes(attendanceMethod)) {
      return res.status(400).json({ 
        message: `Invalid method. Must be one of: ${validMethods.join(", ")}` 
      });
    }

    // Find session
    const session = await Session.findById(sessionId)
      .populate("classSection", "className section students");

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

    // Verify student belongs to this class
    const isStudentInClass = session.classSection.students.some(
      (student) => student._id.toString() === req.user._id.toString()
    );

    if (!isStudentInClass) {
      return res.status(403).json({ 
        message: "You are not enrolled in this class" 
      });
    }

    // Check if student already marked attendance
    const alreadyMarked = session.attendance.some(
      (record) => record.student.toString() === req.user._id.toString()
    );

    if (alreadyMarked) {
      return res.status(400).json({ 
        message: "You have already marked attendance for this session" 
      });
    }

    // Mark attendance
    session.attendance.push({
      student: req.user._id,
      method: attendanceMethod,
      markedAt: new Date()
    });

    await session.save();

    res.status(200).json({ 
      message: "Attendance marked successfully",
      details: {
        sessionId: session._id,
        subject: session.subject,
        markedAt: new Date(),
        method: attendanceMethod
      }
    });
  } catch (error) {
    console.error("Mark attendance error:", error);
    res.status(500).json({ message: error.message });
  }
};

// View session attendance details (Teacher/Admin)
export const viewSessionAttendance = async (req, res) => {
  try {
    const { sessionId } = req.params;

    // Find and populate session
    const session = await Session.findById(sessionId)
      .populate("attendance.student", "name email uniqueId role")
      .populate("teacher", "name email uniqueId")
      .populate({
        path: "classSection",
        select: "className section school students",
        populate: [
          { path: "school", select: "name code" },
          { path: "students", select: "name email uniqueId" }
        ]
      });

    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    // If teacher, verify they own this session (admin can view any)
    if (req.user.role === "teacher") {
      if (session.teacher._id.toString() !== req.user._id.toString()) {
        return res.status(403).json({ 
          message: "You can only view your own sessions" 
        });
      }
    }

    // Calculate statistics
    const totalStudents = session.classSection.students.length;
    const presentStudents = session.attendance.length;
    const absentStudents = totalStudents - presentStudents;

    // Get list of absent students
    const presentStudentIds = session.attendance.map(
      (att) => att.student._id.toString()
    );
    
    const absentStudentsList = session.classSection.students.filter(
      (student) => !presentStudentIds.includes(student._id.toString())
    );

    // Group attendance by method
    const attendanceByMethod = session.attendance.reduce((acc, att) => {
      acc[att.method] = (acc[att.method] || 0) + 1;
      return acc;
    }, {});

    res.status(200).json({
      session: {
        id: session._id,
        subject: session.subject,
        classSection: {
          id: session.classSection._id,
          name: `${session.classSection.className} - ${session.classSection.section}`,
          school: session.classSection.school
        },
        teacher: session.teacher,
        startTime: session.startTime,
        endTime: session.endTime,
        isActive: session.isActive,
        duration: session.endTime 
          ? Math.round((new Date(session.endTime) - new Date(session.startTime)) / 60000) + " minutes"
          : "Ongoing"
      },
      statistics: {
        totalStudents,
        present: presentStudents,
        absent: absentStudents,
        attendancePercentage: totalStudents > 0 
          ? ((presentStudents / totalStudents) * 100).toFixed(2) + "%" 
          : "0%",
        attendanceByMethod
      },
      presentStudents: session.attendance.map(att => ({
        student: att.student,
        markedAt: att.markedAt,
        method: att.method
      })),
      absentStudents: absentStudentsList.map(student => ({
        id: student._id,
        name: student.name,
        email: student.email,
        uniqueId: student.uniqueId
      }))
    });
  } catch (error) {
    console.error("View session error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Get all sessions (with filters) - Teacher/Admin
export const listSessions = async (req, res) => {
  try {
    const { classSectionId, isActive, subject } = req.query;
    
    // Build filter
    const filter = {};
    
    if (classSectionId) filter.classSection = classSectionId;
    if (isActive !== undefined) filter.isActive = isActive === "true";
    if (subject) filter.subject = subject;
    
    // If teacher, only show their sessions
    if (req.user.role === "teacher") {
      filter.teacher = req.user._id;
    }

    const sessions = await Session.find(filter)
      .populate("teacher", "name email")
      .populate("classSection", "className section")
      .sort({ startTime: -1 })
      .limit(50);

    res.status(200).json({
      count: sessions.length,
      sessions
    });
  } catch (error) {
    console.error("List sessions error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Get teacher's active sessions
export const getActiveSessions = async (req, res) => {
  try {
    const activeSessions = await Session.find({
      teacher: req.user._id,
      isActive: true
    })
      .populate("classSection", "className section")
      .populate("attendance.student", "name uniqueId")
      .sort({ startTime: -1 });

    res.status(200).json({
      count: activeSessions.length,
      sessions: activeSessions
    });
  } catch (error) {
    console.error("Get active sessions error:", error);
    res.status(500).json({ message: error.message });
  }
};