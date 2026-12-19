const express = require("express");
const mongoose = require("mongoose");
const Farmer = require("../models/Farmer");
const User = require("../models/User");
const { auth } = require("../middleware/auth");

const router = express.Router();
const canCreateFarmerId = (user) => user?.role === "admin" || (user?.role === "subadmin" && user?.canCreateFarmerId);
const canDeleteFarmerId = (user) => user?.role === "admin" || (user?.role === "subadmin" && user?.canDeleteFarmerId);
const canViewFarmerMaster = (user) => user?.role === "admin" || (user?.role === "subadmin" && (user?.canCreateFarmerId || user?.canDeleteFarmerId));
const canCreateQuotations = (user) => user?.role === "admin" || (user?.role === "subadmin" && user?.canCreateQuotation);
const normalizePhone = (value) => {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
};
const editableFields = ["name", "email", "village", "tahsil", "district", "state", "aadhaarCardNumber", "additionalContactNumber", "additionalContactName", "additionalContactRelation", "pincode", "panNumber"];

router.use(auth);

router.get("/quotation-options", async (req, res) => {
  if (!canViewFarmerMaster(req.user) && !canCreateQuotations(req.user)) {
    return res.status(403).json({ message: "Farmer selection access denied" });
  }

  try {
    const farmers = await Farmer.find({}, { name: 1 }).sort({ name: 1 }).lean();
    res.json(farmers);
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch farmer options" });
  }
});

router.use((req, res, next) => {
  if (!canViewFarmerMaster(req.user)) {
    return res.status(403).json({ message: "Farmer master access denied" });
  }
  next();
});

router.get("/", async (req, res) => {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 25, 1), 100);
    const search = String(req.query.search || "").trim();
    const filter = search
      ? {
          $or: [
            { name: { $regex: search, $options: "i" } },
            { number: { $regex: search, $options: "i" } },
            { email: { $regex: search, $options: "i" } },
            { village: { $regex: search, $options: "i" } },
            { tahsil: { $regex: search, $options: "i" } },
            { district: { $regex: search, $options: "i" } },
            { state: { $regex: search, $options: "i" } },
            { aadhaarCardNumber: { $regex: search, $options: "i" } },
            { additionalContactNumber: { $regex: search, $options: "i" } },
            { additionalContactName: { $regex: search, $options: "i" } },
            { pincode: { $regex: search, $options: "i" } },
            { panNumber: { $regex: search, $options: "i" } },
          ],
        }
      : {};
    const [farmerRecords, total] = await Promise.all([
      Farmer.find(filter)
        .sort({ name: 1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      Farmer.countDocuments(filter),
    ]);

    const creatorIds = farmerRecords
      .map((farmer) => farmer.createdBy)
      .filter((id) => mongoose.isValidObjectId(id));
    const creators = await User.find({ _id: { $in: creatorIds } }).select("name").lean();
    const creatorNames = new Map(creators.map((creator) => [String(creator._id), creator.name]));
    const farmers = farmerRecords.map((farmer) => ({
      ...farmer,
      createdByName: creatorNames.get(String(farmer.createdBy)) || "",
    }));
    res.json({ farmers, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch farmers" });
  }
});

router.post("/", async (req, res) => {
  if (!canCreateFarmerId(req.user)) {
    return res.status(403).json({ message: "Farmer ID creation access denied" });
  }

  try {
    const number = normalizePhone(req.body.number);
    if (!req.body.name?.trim() || number.length !== 10 || !/^\d{6}$/.test(String(req.body.pincode || ""))) {
      return res.status(400).json({ message: "Farmer name, valid mobile number, and a valid 6-digit PIN code are required" });
    }

    const farmer = await Farmer.create({
      ...Object.fromEntries(editableFields.map((field) => [field, req.body[field]])),
      number,
      createdBy: req.user.id,
    });
    res.status(201).json(farmer);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "A farmer with this mobile number already exists" });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: "Failed to create farmer" });
  }
});

router.put("/:id", async (req, res) => {
  if (req.user.role !== "admin") {
    return res.status(403).json({ message: "Farmer ID editing access denied" });
  }

  try {
    const number = normalizePhone(req.body.number);
    if (!req.body.name?.trim() || number.length !== 10 || !/^\d{6}$/.test(String(req.body.pincode || ""))) {
      return res.status(400).json({ message: "Farmer name, valid mobile number, and a valid 6-digit PIN code are required" });
    }

    const update = Object.fromEntries(editableFields.map((field) => [field, req.body[field]]));
    update.number = number;
    const farmer = await Farmer.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!farmer) return res.status(404).json({ message: "Farmer not found" });
    res.json(farmer);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "A farmer with this mobile number already exists" });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: "Failed to update farmer" });
  }
});

router.delete("/:id", async (req, res) => {
  if (!canDeleteFarmerId(req.user)) {
    return res.status(403).json({ message: "Farmer ID deletion access denied" });
  }

  try {
    const farmer = await Farmer.findByIdAndDelete(req.params.id);
    if (!farmer) return res.status(404).json({ message: "Farmer not found" });
    res.json({ message: "Farmer deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete farmer" });
  }
});

module.exports = router;
