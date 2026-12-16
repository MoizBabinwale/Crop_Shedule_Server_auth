const express = require("express");
const router = express.Router();
const Crop = require("../models/Crop");
const Schedule = require("../models/Schedule");
const Quotation = require("../models/Quotation");
const { auth } = require("../middleware/auth");

const canEditCrop = (user) => user?.role === "admin" || user?.canEditSchedule;
<<<<<<< HEAD
const canCreateCrop = (user) => user?.role === "admin" || user?.canCreateCrop;
=======
>>>>>>> 472a94e506dcfbdf7353af9188ad86e976837f22
const canRemoveCrop = (user) => user?.role === "admin" || user?.canRemoveSchedule;

// POST - Add new crop
router.post("/add", auth, async (req, res) => {
  try {
<<<<<<< HEAD
    if (!canCreateCrop(req.user)) {
=======
    if (!canEditCrop(req.user)) {
>>>>>>> 472a94e506dcfbdf7353af9188ad86e976837f22
      return res.status(403).json({ message: "Access denied" });
    }

    const { name, description, weeks, weekInterval, userId } = req.body;
    const newCrop = new Crop({ name, description, weeks, weekInterval, userId });
    await newCrop.save();
    res.status(201).json({ message: "Crop added successfully", newCrop });
  } catch (error) {
    res.status(500).json({ error: "Error adding crop" });
  }
});

router.get("/with-bill-status", async (req, res) => {
  try {
    const crops = await Crop.find();

    const schedules = await Schedule.find().select("cropId scheduleBillId");

    const scheduleMap = {};

    schedules.forEach((schedule) => {
      scheduleMap[schedule.cropId.toString()] = {
        scheduleId: schedule._id,
        hasBill: !!schedule.scheduleBillId,
      };
    });

    const result = crops.map((crop) => ({
      ...crop.toObject(),

      scheduleId: scheduleMap[crop._id.toString()]?.scheduleId || null,

      hasBill: scheduleMap[crop._id.toString()]?.hasBill || false,
    }));

    res.status(200).json(result);
  } catch (err) {
    console.log(err);

    res.status(500).json({
      message: "Failed to fetch crops",
    });
  }
});

router.get("/", async (req, res) => {
  try {
<<<<<<< HEAD
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(Number.parseInt(req.query.pageSize, 10) || 25, 1), 100);
    const search = String(req.query.search || "").trim();
    const match = search ? { name: { $regex: search, $options: "i" } } : {};
    const [result] = await Crop.aggregate([
      { $match: match },
      { $sort: { name: 1, _id: 1 } },
      {
        $facet: {
          metadata: [{ $count: "total" }],
          crops: [
            { $skip: (page - 1) * pageSize },
            { $limit: pageSize },
            {
              $lookup: {
                from: "schedules",
                let: { cropId: "$_id" },
                pipeline: [
                  { $match: { $expr: { $eq: ["$cropId", "$$cropId"] } } },
                  { $project: { _id: 1, scheduleBillId: 1, approved: 1 } },
                  { $limit: 1 },
                ],
                as: "schedule",
              },
            },
            { $set: { schedule: { $arrayElemAt: ["$schedule", 0] } } },
            {
              $project: {
                name: 1, description: 1, weeks: 1, weekInterval: 1, userId: 1,
                scheduleId: { $ifNull: ["$schedule._id", null] },
                hasBill: { $cond: [{ $ifNull: ["$schedule.scheduleBillId", false] }, true, false] },
                approved: { $ifNull: ["$schedule.approved", false] },
              },
            },
          ],
        },
      },
    ]);
    const total = result?.metadata?.[0]?.total || 0;
    res.status(200).json({ crops: result?.crops || [], page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
=======
    const crops = await Crop.find();

    const cropsWithBillStatus = await Promise.all(
      crops.map(async (crop) => {
        const schedule = await Schedule.findOne({ cropId: crop._id });

        return {
          ...crop.toObject(),
          scheduleId: schedule ? schedule._id : null,
          hasBill: schedule?.scheduleBillId ? true : false,
          approved: schedule?.approved ? schedule?.approved : false,
        };
      }),
    );

    res.status(200).json(cropsWithBillStatus);
>>>>>>> 472a94e506dcfbdf7353af9188ad86e976837f22
  } catch (error) {
    console.error("Error fetching crops:", error);
    res.status(500).json({ error: "Error fetching crops" });
  }
});

// GET single crop
router.get("/:id", async (req, res) => {
  try {
    const crop = await Crop.findById(req.params.id);
    if (!crop) return res.status(404).json({ message: "Crop not found" });
    res.json(crop);
  } catch (error) {
    res.status(500).json({ message: "Error fetching crop", error });
  }
});

// PUT - Update a crop
router.put("/:id", auth, async (req, res) => {
  try {
    if (!canEditCrop(req.user)) {
      return res.status(403).json({ message: "Access denied" });
    }

    const updatedCrop = await Crop.findByIdAndUpdate(req.params.id, req.body, { new: true });
    res.json(updatedCrop);
  } catch (error) {
    res.status(500).json({ error: "Failed to update crop" });
  }
});

// DELETE - Delete a crop and its schedules
router.delete("/:id", auth, async (req, res) => {
  try {
    if (!canRemoveCrop(req.user)) {
      return res.status(403).json({ message: "Access denied" });
    }

    const cropId = req.params.id;
    await Crop.findByIdAndDelete(cropId);
    await Schedule.deleteMany({ cropId });
    res.json({ message: "Crop and associated schedule deleted successfully" });
  } catch (error) {
    console.error("Error deleting crop and schedule:", error);
    res.status(500).json({ error: "Error deleting crop and schedule" });
  }
});

module.exports = router;
