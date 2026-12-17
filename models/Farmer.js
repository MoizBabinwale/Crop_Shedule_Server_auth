const mongoose = require("mongoose");

const farmerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    number: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true, default: "" },
    village: { type: String, trim: true, default: "" },
    tahsil: { type: String, trim: true, default: "" },
    district: { type: String, trim: true, default: "" },
    state: { type: String, trim: true, default: "" },
    aadhaarCardNumber: { type: String, trim: true, default: "" },
    additionalContactNumber: { type: String, trim: true, default: "" },
    additionalContactName: { type: String, trim: true, default: "" },
    additionalContactRelation: { type: String, trim: true, default: "" },
    pincode: { type: String, trim: true, default: "" },
    panNumber: { type: String, trim: true, uppercase: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Farmer", farmerSchema);
