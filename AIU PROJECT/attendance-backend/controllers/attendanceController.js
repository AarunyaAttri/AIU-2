import Session from "../models/Session.js";
import ClassSection from "../models/ClassSection.js";
import User from "../models/User.js";

// ==========================================
// Unified Attendance Marking
// ==========================================
export const markAttendanceUnified = async (req, res) => {
  try {
    const { sessionId, method } = req.body;

    // Validate inputs
    if (!sessionId) {
      return res.status(400).json({ 
        message: "Session ID is required" 
      });
    }

    const attendanceMethod = method || "manual";
    const validMethods = ["face", "qr", "manual"];
    
    if (!validMethods.includes(attendanceMethod)) {
      return res.status(400).json({ 
        message: `Invalid method. Must be one of: ${validMethods.join(", ")}` 
      });
    }

    // Find session
    const session = await Session.findById(sessionId)
      .populate("classSection", "className section students")
      .populate("teacher", "name email");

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
      (student) => student.toString() === req.user._id.toString()
    );

    if (!isStudentInClass) {
      return res.status(403).json({ 
        message: "You are not enrolled in this class" 
      });
    }

    // Check if already marked attendance
    const alreadyMarked = session.attendance.some(
      (record) => record.student.toString() === req.user._id.toString()
    );

    if (alreadyMarked) {
      const existingRecord = session.attendance.find(
        (record) => record.student.toString() === req.user._id.toString()
      );
      return res.status(400).json({ 
        message: "You have already marked attendance for this session",
        markedAt: existingRecord.markedAt,
        method: existingRecord.method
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
      success: true,
      message: "Attendance marked successfully",
      attendance: {
        sessionId: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        teacher: session.teacher.name,
        markedAt: new Date(),
        method: attendanceMethod
      }
    });
  } catch (error) {
    console.error("Mark attendance unified error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Get Student Attendance Records (Paginated)
// ==========================================
export const getStudentAttendance = async (req, res) => {
  try {
    const { id } = req.params;
    const { page = 1, limit = 10, subject, startDate, endDate } = req.query;

    // Authorization check
    const requestingUser = req.user;
    if (
      requestingUser.role === "student" && 
      requestingUser._id.toString() !== id
    ) {
      return res.status(403).json({ 
        message: "You can only view your own attendance" 
      });
    }

    // Build filter for sessions
    const sessionFilter = {
      "attendance.student": id,
      isActive: false // Only count completed sessions
    };

    if (subject) {
      sessionFilter.subject = subject;
    }

    if (startDate || endDate) {
      sessionFilter.startTime = {};
      if (startDate) {
        sessionFilter.startTime.$gte = new Date(startDate);
      }
      if (endDate) {
        sessionFilter.startTime.$lte = new Date(endDate);
      }
    }

    // Get total count
    const totalRecords = await Session.countDocuments(sessionFilter);

    // Get paginated sessions
    const sessions = await Session.find(sessionFilter)
      .populate("teacher", "name email")
      .populate("classSection", "className section")
      .sort({ startTime: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    // Extract attendance records for this student
    const attendanceRecords = sessions.map(session => {
      const studentAttendance = session.attendance.find(
        att => att.student.toString() === id
      );

      return {
        sessionId: session._id,
        subject: session.subject,
        className: `${session.classSection.className} - ${session.classSection.section}`,
        teacher: session.teacher.name,
        date: session.startTime,
        markedAt: studentAttendance.markedAt,
        method: studentAttendance.method,
        duration: session.endTime 
          ? Math.round((new Date(session.endTime) - new Date(session.startTime)) / 60000)
          : null
      };
    });

    res.status(200).json({
      success: true,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalRecords / limit),
        totalRecords,
        recordsPerPage: parseInt(limit)
      },
      attendance: attendanceRecords
    });
  } catch (error) {
    console.error("Get student attendance error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Get Student Attendance Summary (Subject-wise)
// ==========================================
export const getStudentSummary = async (req, res) => {
  try {
    const { id } = req.params;
    const { startDate, endDate } = req.query;

    // Authorization check
    const requestingUser = req.user;
    if (
      requestingUser.role === "student" && 
      requestingUser._id.toString() !== id
    ) {
      return res.status(403).json({ 
        message: "You can only view your own summary" 
      });
    }

    // Verify student exists
    const student = await User.findById(id).select("name email uniqueId");
    if (!student) {
      return res.status(404).json({ message: "Student not found" });
    }

    // Find classes student is enrolled in
    const studentClasses = await ClassSection.find({
      students: id
    }).select("_id className section");

    const classIds = studentClasses.map(c => c._id);

    // Build date filter
    const dateFilter = {};
    if (startDate || endDate) {
      dateFilter.startTime = {};
      if (startDate) {
        dateFilter.startTime.$gte = new Date(startDate);
      }
      if (endDate) {
        dateFilter.startTime.$lte = new Date(endDate);
      }
    }

    // Aggregation pipeline for subject-wise attendance
    const subjectSummary = await Session.aggregate([
      // Match sessions for student's classes and completed sessions
      {
        $match: {
          classSection: { $in: classIds },
          isActive: false,
          ...dateFilter
        }
      },
      // Group by subject
      {
        $group: {
          _id: "$subject",
          totalSessions: { $sum: 1 },
          attendedSessions: {
            $sum: {
              $cond: [
                {
                  $in: [
                    { $toObjectId: id },
                    "$attendance.student"
                  ]
                },
                1,
                0
              ]
            }
          }
        }
      },
      // Calculate attendance percentage
      {
        $project: {
          _id: 0,
          subject: "$_id",
          totalSessions: 1,
          attendedSessions: 1,
          missedSessions: { 
            $subtract: ["$totalSessions", "$attendedSessions"] 
          },
          attendancePercentage: {
            $cond: [
              { $eq: ["$totalSessions", 0] },
              0,
              {
                $multiply: [
                  { $divide: ["$attendedSessions", "$totalSessions"] },
                  100
                ]
              }
            ]
          }
        }
      },
      // Sort by subject name
      {
        $sort: { subject: 1 }
      }
    ]);

    // Calculate overall summary
    const totalSessions = subjectSummary.reduce((sum, s) => sum + s.totalSessions, 0);
    const totalAttended = subjectSummary.reduce((sum, s) => sum + s.attendedSessions, 0);
    const overallPercentage = totalSessions > 0 
      ? ((totalAttended / totalSessions) * 100).toFixed(2)
      : 0;

    // Get attendance by method
    const methodBreakdown = await Session.aggregate([
      {
        $match: {
          classSection: { $in: classIds },
          isActive: false,
          "attendance.student": { $eq: id },
          ...dateFilter
        }
      },
      { $unwind: "$attendance" },
      {
        $match: {
          "attendance.student": { $eq: id }
        }
      },
      {
        $group: {
          _id: "$attendance.method",
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          _id: 0,
          method: "$_id",
          count: 1
        }
      }
    ]);

    res.status(200).json({
      success: true,
      student: {
        id: student._id,
        name: student.name,
        email: student.email,
        uniqueId: student.uniqueId
      },
      dateRange: {
        from: startDate || "All time",
        to: endDate || "Present"
      },
      overall: {
        totalSessions,
        attendedSessions: totalAttended,
        missedSessions: totalSessions - totalAttended,
        attendancePercentage: parseFloat(overallPercentage)
      },
      subjectWise: subjectSummary.map(s => ({
        ...s,
        attendancePercentage: parseFloat(s.attendancePercentage.toFixed(2))
      })),
      byMethod: methodBreakdown,
      classes: studentClasses.map(c => ({
        id: c._id,
        name: `${c.className} - ${c.section}`
      }))
    });
  } catch (error) {
    console.error("Get student summary error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Get Class Attendance Summary (Teacher/Admin)
// ==========================================
export const getClassSummary = async (req, res) => {
  try {
    const { classId } = req.params;
    const { subject, startDate, endDate } = req.query;

    // Find class
    const classSection = await ClassSection.findById(classId)
      .populate("students", "name email uniqueId")
      .populate("school", "name code");

    if (!classSection) {
      return res.status(404).json({ message: "Class section not found" });
    }

    // Authorization check for teachers
    if (req.user.role === "teacher") {
      const isTeacherAssigned = classSection.teachers.some(
        t => t.toString() === req.user._id.toString()
      );
      if (!isTeacherAssigned) {
        return res.status(403).json({ 
          message: "You are not assigned to this class" 
        });
      }
    }

    // Build filter
    const sessionFilter = {
      classSection: classId,
      isActive: false
    };

    if (subject) {
      sessionFilter.subject = subject;
    }

    if (startDate || endDate) {
      sessionFilter.startTime = {};
      if (startDate) {
        sessionFilter.startTime.$gte = new Date(startDate);
      }
      if (endDate) {
        sessionFilter.startTime.$lte = new Date(endDate);
      }
    }

    // Get total completed sessions
    const totalSessions = await Session.countDocuments(sessionFilter);

    // Get student-wise attendance using aggregation
    const studentAttendance = await Session.aggregate([
      { $match: sessionFilter },
      { $unwind: "$attendance" },
      {
        $group: {
          _id: "$attendance.student",
          attendedSessions: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "studentInfo"
        }
      },
      { $unwind: "$studentInfo" },
      {
        $project: {
          _id: 0,
          studentId: "$_id",
          name: "$studentInfo.name",
          email: "$studentInfo.email",
          uniqueId: "$studentInfo.uniqueId",
          attendedSessions: 1,
          totalSessions: totalSessions,
          missedSessions: { 
            $subtract: [totalSessions, "$attendedSessions"] 
          },
          attendancePercentage: {
            $cond: [
              { $eq: [totalSessions, 0] },
              0,
              {
                $multiply: [
                  { $divide: ["$attendedSessions", totalSessions] },
                  100
                ]
              }
            ]
          }
        }
      },
      { $sort: { attendancePercentage: -1 } }
    ]);

    // Add students with zero attendance
    const attendedStudentIds = studentAttendance.map(s => s.studentId.toString());
    const studentsWithZeroAttendance = classSection.students
      .filter(student => !attendedStudentIds.includes(student._id.toString()))
      .map(student => ({
        studentId: student._id,
        name: student.name,
        email: student.email,
        uniqueId: student.uniqueId,
        attendedSessions: 0,
        totalSessions,
        missedSessions: totalSessions,
        attendancePercentage: 0
      }));

    const allStudents = [
      ...studentAttendance.map(s => ({
        ...s,
        attendancePercentage: parseFloat(s.attendancePercentage.toFixed(2))
      })),
      ...studentsWithZeroAttendance
    ].sort((a, b) => b.attendancePercentage - a.attendancePercentage);

    // Calculate class average
    const classAverage = allStudents.length > 0
      ? (allStudents.reduce((sum, s) => sum + s.attendancePercentage, 0) / allStudents.length).toFixed(2)
      : 0;

    // Get subject-wise breakdown
    const subjectBreakdown = await Session.aggregate([
      {
        $match: {
          classSection: classId,
          isActive: false,
          ...(startDate || endDate ? {
            startTime: {
              ...(startDate && { $gte: new Date(startDate) }),
              ...(endDate && { $lte: new Date(endDate) })
            }
          } : {})
        }
      },
      {
        $group: {
          _id: "$subject",
          totalSessions: { $sum: 1 },
          totalAttendance: { $sum: { $size: "$attendance" } },
          averageAttendance: { 
            $avg: { 
              $multiply: [
                { $divide: [{ $size: "$attendance" }, classSection.students.length] },
                100
              ]
            }
          }
        }
      },
      {
        $project: {
          _id: 0,
          subject: "$_id",
          totalSessions: 1,
          averageAttendance: { $round: ["$averageAttendance", 2] }
        }
      },
      { $sort: { subject: 1 } }
    ]);

    res.status(200).json({
      success: true,
      class: {
        id: classSection._id,
        name: `${classSection.className} - ${classSection.section}`,
        school: classSection.school.name,
        totalStudents: classSection.students.length
      },
      dateRange: {
        from: startDate || "All time",
        to: endDate || "Present"
      },
      summary: {
        totalSessions,
        classAverageAttendance: parseFloat(classAverage),
        totalStudents: classSection.students.length
      },
      subjectWise: subjectBreakdown,
      students: allStudents,
      insights: {
        studentsAbove75: allStudents.filter(s => s.attendancePercentage >= 75).length,
        studentsBelow75: allStudents.filter(s => s.attendancePercentage < 75).length,
        studentsBelow50: allStudents.filter(s => s.attendancePercentage < 50).length,
        perfectAttendance: allStudents.filter(s => s.attendancePercentage === 100).length
      }
    });
  } catch (error) {
    console.error("Get class summary error:", error);
    res.status(500).json({ message: error.message });
  }
};

// ==========================================
// Get Overall Analytics (Admin Only)
// ==========================================
export const getOverallAnalytics = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    // Build date filter
    const dateFilter = {};
    if (startDate || endDate) {
      dateFilter.startTime = {};
      if (startDate) {
        dateFilter.startTime.$gte = new Date(startDate);
      }
      if (endDate) {
        dateFilter.startTime.$lte = new Date(endDate);
      }
    }

    // Get total sessions
    const totalSessions = await Session.countDocuments({
      isActive: false,
      ...dateFilter
    });

    // Get attendance by method
    const attendanceByMethod = await Session.aggregate([
      {
        $match: {
          isActive: false,
          ...dateFilter
        }
      },
      { $unwind: "$attendance" },
      {
        $group: {
          _id: "$attendance.method",
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          _id: 0,
          method: "$_id",
          count: 1
        }
      }
    ]);

    // Get daily attendance trend (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const dailyTrend = await Session.aggregate([
      {
        $match: {
          isActive: false,
          startTime: { $gte: thirtyDaysAgo }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%d", date: "$startTime" }
          },
          sessions: { $sum: 1 },
          totalAttendance: { $sum: { $size: "$attendance" } }
        }
      },
      {
        $project: {
          _id: 0,
          date: "$_id",
          sessions: 1,
          totalAttendance: 1
        }
      },
      { $sort: { date: 1 } }
    ]);

    // Get top performing classes
    const topClasses = await Session.aggregate([
      {
        $match: {
          isActive: false,
          ...dateFilter
        }
      },
      {
        $lookup: {
          from: "classsections",
          localField: "classSection",
          foreignField: "_id",
          as: "classInfo"
        }
      },
      { $unwind: "$classInfo" },
      {
        $group: {
          _id: "$classSection",
          className: { $first: "$classInfo.className" },
          section: { $first: "$classInfo.section" },
          totalStudents: { $first: { $size: "$classInfo.students" } },
          totalSessions: { $sum: 1 },
          totalAttendance: { $sum: { $size: "$attendance" } }
        }
      },
      {
        $project: {
          _id: 0,
          classId: "$_id",
          className: { $concat: ["$className", " - ", "$section"] },
          averageAttendance: {
            $multiply: [
              { $divide: ["$totalAttendance", { $multiply: ["$totalSessions", "$totalStudents"] }] },
              100
            ]
          }
        }
      },
      { $sort: { averageAttendance: -1 } },
      { $limit: 10 }
    ]);

    res.status(200).json({
      success: true,
      dateRange: {
        from: startDate || "All time",
        to: endDate || "Present"
      },
      summary: {
        totalSessions,
        totalAttendanceRecords: attendanceByMethod.reduce((sum, m) => sum + m.count, 0)
      },
      attendanceByMethod,
      dailyTrend,
      topPerformingClasses: topClasses.map(c => ({
        ...c,
        averageAttendance: parseFloat(c.averageAttendance.toFixed(2))
      }))
    });
  } catch (error) {
    console.error("Get overall analytics error:", error);
    res.status(500).json({ message: error.message });
  }
};