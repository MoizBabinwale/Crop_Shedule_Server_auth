const express = require("express");
const Relation = require("../models/Relation");
const { auth } = require("../middleware/auth");

const router = express.Router();
const isAdmin = (user) => user?.role === "admin";
const canRead = (user) => user?.role === "admin" || user?.role === "subadmin";
const demoRelations = ["Father", "Mother", "Son", "Daughter", "Spouse", "Brother", "Sister", "Cousin"];

router.use(auth);

router.get("/", async (req, res) => {
  if (!canRead(req.user)) return res.status(403).json({ message: "Relation access denied" });
  try {
    const count = await Relation.countDocuments();
    if (count === 0) {
      await Relation.insertMany(demoRelations.map((name) => ({ name, createdBy: req.user.id })), { ordered: false });
    }
    res.json(await Relation.find().sort({ name: 1 }).lean());
  } catch (error) {
    res.status(500).json({ message: "Failed to load relations" });
  }
});

router.post("/", async (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ message: "Only admins can manage relations" });
  try {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ message: "Relation name is required" });
    const relation = await Relation.create({ name, createdBy: req.user.id });
    res.status(201).json(relation);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "This relation already exists" });
    res.status(500).json({ message: "Failed to add relation" });
  }
});

router.delete("/:id", async (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ message: "Only admins can manage relations" });
  try {
    const relation = await Relation.findByIdAndDelete(req.params.id);
    if (!relation) return res.status(404).json({ message: "Relation not found" });
    res.json({ message: "Relation deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete relation" });
  }
});

module.exports = router;
