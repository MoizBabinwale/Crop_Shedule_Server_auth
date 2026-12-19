const mongoose = require("mongoose");

const quotationSchema = new mongoose.Schema(
  {
    cropId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Crop",
      required: true,
    },
    scheduleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Schedule",
      required: true,
    },
    // Quotation schema (add this)
    quoBillId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "QuotationBill",
      default: null,
    },
    quotationDate: {
      type: Date,
      default: Date.now,
    },
    cropName: String,
    acres: Number,
    weeks: [
      {
        weekNumber: Number,
        date: Date,
        perLiter: String,
        waterPerAcre: String,
        totalAcres: String,
        totalWater: String,
        productAmountMg: String,
        productAmountLtr: String,
        useStartDay: String,
        instructions: String,
        googleEventId: String,
        whatsappReminderSentAt: Date,
        whatsappSentAt: Date,
        whatsappSentBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        products: [
          {
            name: String,
            quantity: String,
            perLitreMix: String,
            price: Number,
            instruction: String,
            category: String,
            rate: Number,
          },
        ],
      },
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    farmerInfo: {
      entityType: {
        type: String,
        enum: ["User", "Farmer"],
        default: "User",
      },
      _id: {
        type: mongoose.Schema.Types.ObjectId,
        refPath: "farmerInfo.entityType",
        required: true,
      },
      name: { type: String, required: true },
      place: { type: String, default: "" },
      tahsil: { type: String, default: "" },
      district: { type: String, default: "" },
      state: { type: String, default: "" },
      number: { type: String },
      email: { type: String },
    },
  },
  { timestamps: true },
);

quotationSchema.index({ createdAt: -1 });
quotationSchema.index({ quotationDate: -1 });
quotationSchema.index({ cropName: 1 });
quotationSchema.index({ "farmerInfo.name": 1 });
quotationSchema.index({ "farmerInfo.place": 1 });
// Indexes to speed common queries: lookup by farmer and active-state queries
quotationSchema.index({ "farmerInfo._id": 1 });
quotationSchema.index({ isActive: 1, createdAt: -1 });
quotationSchema.index({ isActive: 1, "weeks.date": 1, createdAt: -1 });
module.exports = mongoose.model("Quotation", quotationSchema);
