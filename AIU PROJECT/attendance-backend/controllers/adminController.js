import User from "../models/User.js";
import School from "../models/School.js";
import ClassSection from "../models/ClassSection.js";

// Create a new school
export const createSchool = async (req, res) => {
  try {
    const { name, code, address, latitude, longitude, radiusMeters } = req.body;

    if (!name || !code) {
      return res.status(400).json({ 
        message: "School name and code are required" 
      });
    }

    if (!latitude || !longitude) {
      return res.status(400).json({ 
        message: "School location (latitude, longitude) is required" 
      });
    }

    const existingSchool = await School.findOne({ 
      $or: [{ name }, { code }] 
    });

    if (existingSchool) {
      return res.status(400).json({ 
        message: "School with this name or code already exists" 
      });
    }

    const school = await School.create({ 
      name, 
      code: code.toUpperCase(), 
      address,
      location: {
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        radiusMeters: radiusMeters || 100
      },
      createdBy: req.user._id 
    });

    res.status(201).json({
      message: "School created successfully",
      school
    });
  } catch (error) {
    console.error("Create school error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Create a new class-section
export const createClass = async (req, res) => {
  try {
    const { schoolId, className, section, subjects } = req.body;

    // Validate required fields
    if (!schoolId || !className || !section) {
      return res.status(400).json({ 
        message: "School ID, class name, and section are required" 
      });
    }

    // Verify school exists
    const school = await School.findById(schoolId);
    if (!school) {
      return res.status(404).json({ message: "School not found" });
    }

    // Check if class-section already exists
    const existingClass = await ClassSection.findOne({
      school: schoolId,
      className,
      section: section.toUpperCase()
    });

    if (existingClass) {
      return res.status(400).json({ 
        message: "This class-section already exists for this school" 
      });
    }

    // Create class-section
    const classSection = await ClassSection.create({
      school: schoolId,
      className,
      section: section.toUpperCase(),
      subjects: subjects || []
    });

    // Populate school details
    await classSection.populate('school', 'name code');

    res.status(201).json({
      message: "Class-section created successfully",
      classSection
    });
  } catch (error) {
    console.error("Create class error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Assign user (student/teacher) to a class-section
export const assignUserToClass = async (req, res) => {
  try {
    const { userId, classId } = req.body;

    // Validate required fields
    if (!userId || !classId) {
      return res.status(400).json({ 
        message: "User ID and Class ID are required" 
      });
    }

    // Fetch user and class-section
    const user = await User.findById(userId).select('-password');
    const classSection = await ClassSection.findById(classId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!classSection) {
      return res.status(404).json({ message: "Class-section not found" });
    }

    // Check if user is blocked
    if (user.isBlocked) {
      return res.status(400).json({ 
        message: "Cannot assign blocked user to class" 
      });
    }

    // Assign based on role
    if (user.role === "student") {
      // Check if student already assigned
      if (classSection.students.includes(userId)) {
        return res.status(400).json({ 
          message: "Student already assigned to this class" 
        });
      }
      classSection.students.push(userId);
    } else if (user.role === "teacher") {
      // Check if teacher already assigned
      if (classSection.teachers.includes(userId)) {
        return res.status(400).json({ 
          message: "Teacher already assigned to this class" 
        });
      }
      classSection.teachers.push(userId);
    } else {
      return res.status(400).json({ 
        message: "Only students and teachers can be assigned to classes" 
      });
    }

    await classSection.save();

    // Populate for response
    await classSection.populate([
      { path: 'school', select: 'name code' },
      { path: 'teachers', select: 'name email role uniqueId' },
      { path: 'students', select: 'name email role uniqueId' }
    ]);

    res.status(200).json({ 
      message: `${user.role.charAt(0).toUpperCase() + user.role.slice(1)} assigned successfully`,
      classSection 
    });
  } catch (error) {
    console.error("Assign user error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Block/Unblock user
export const blockUser = async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId).select('-password');
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Prevent blocking admins
    if (user.role === "admin") {
      return res.status(403).json({ 
        message: "Cannot block admin users" 
      });
    }

    // Toggle blocked status
    user.isBlocked = !user.isBlocked;
    await user.save();

    res.status(200).json({ 
      message: `User ${user.isBlocked ? "blocked" : "unblocked"} successfully`,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isBlocked: user.isBlocked
      }
    });
  } catch (error) {
    console.error("Block user error:", error);
    res.status(500).json({ message: error.message });
  }
};

// List all schools
export const listSchools = async (req, res) => {
  try {
    const schools = await School.find()
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      count: schools.length,
      schools
    });
  } catch (error) {
    console.error("List schools error:", error);
    res.status(500).json({ message: error.message });
  }
};

// List all classes (with optional school filter)
export const listClasses = async (req, res) => {
  try {
    const { schoolId } = req.query;
    
    const filter = schoolId ? { school: schoolId } : {};
    
    const classes = await ClassSection.find(filter)
      .populate('school', 'name code')
      .populate('teachers', 'name email uniqueId')
      .populate('students', 'name email uniqueId')
      .sort({ className: 1, section: 1 });

    res.status(200).json({
      count: classes.length,
      classes
    });
  } catch (error) {
    console.error("List classes error:", error);
    res.status(500).json({ message: error.message });
  }
};

// Get specific class details
export const getClassDetails = async (req, res) => {
  try {
    const { classId } = req.params;

    const classSection = await ClassSection.findById(classId)
      .populate('school', 'name code address')
      .populate('teachers', 'name email uniqueId role')
      .populate('students', 'name email uniqueId role');

    if (!classSection) {
      return res.status(404).json({ message: "Class-section not found" });
    }

    res.status(200).json({ classSection });
  } catch (error) {
    console.error("Get class details error:", error);
    res.status(500).json({ message: error.message });
  }
};

// List all users (with optional role filter)
export const listUsers = async (req, res) => {
  try {
    const { role } = req.query;
    
    const filter = role ? { role } : {};
    
    const users = await User.find(filter)
      .select('-password')
      .sort({ createdAt: -1 });

    res.status(200).json({
      count: users.length,
      users
    });
  } catch (error) {
    console.error("List users error:", error);
    res.status(500).json({ message: error.message });
  }
};