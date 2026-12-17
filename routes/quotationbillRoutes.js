const Quotation = require("../models/Quotation");
const QuotationBill = require("../models/QuotationBill");

const express = require("express");
const ScheduleBill = require("../models/ScheduleBill");
const Schedule = require("../models/Schedule");
const router = express.Router();

const Product = require("../models/Product");
const normalizeProductName = (name) => String(name || "")
  .normalize("NFKC")
  .trim()
  .toLocaleLowerCase()
  .replace(/\s*[-–—]\s*/g, "-")
  .replace(/\s+/g, " ");

router.post("/:quotationId/:acres", async (req, res) => {
  try {
    const { quotationId, acres } = req.params;

    const quotation = await Quotation.findById(quotationId);
    if (!quotation) {
      return res.status(404).json({ message: "Quotation not found" });
    }

    // Product category is maintained in Product Master. Copy it to bill items
    // so later consumers can filter by category reliably.
    const productsFromDB = await Product.find({}, { name: 1, bottlePerml: 1, category: 1 });
    const productMap = new Map();
    productsFromDB.forEach((p) => {
      productMap.set(normalizeProductName(p.name), p);
    });

    /* --------------------------------------------------
       ✅ 1. IF BILL ALREADY EXISTS → RETURN IT
    -------------------------------------------------- */
    if (quotation.quoBillId) {
      const existingBill = await QuotationBill.findById(quotation.quoBillId);

      if (existingBill && Number(existingBill.acres) === Number(acres)) {
        let categoryAdded = false;
        existingBill.items.forEach((item) => {
          if (!item.category) {
            item.category = productMap.get(normalizeProductName(item.name))?.category || "";
            categoryAdded = true;
          }
        });
        if (categoryAdded) await existingBill.save();
        return res.status(200).json({
          message: "Quotation bill already exists",
          bill: existingBill,
        });
      }
    }

    /* --------------------------------------------------
       ✅ 2. CREATE NEW BILL
    -------------------------------------------------- */
    const scheduleId = quotation.scheduleId;

    const scheduleData = await Schedule.findById(scheduleId);
    if (!scheduleData) {
      return res.status(404).json({ message: "Schedule not found" });
    }

    const scheduleBill = await ScheduleBill.findOne({ scheduleId });
    if (!scheduleBill) {
      return res.status(404).json({ message: "Schedule Bill not found" });
    }

    // Process data using the Product Master lookup.
    const productStats = new Map();

    scheduleData.weeks.forEach((week) => {
      week.products.forEach((product) => {
        const { name, quantity } = product;
        const productKey = normalizeProductName(name);

        const bottlePerml = productMap.get(productKey)?.bottlePerml || 0;

        if (!productStats.has(productKey)) {
          productStats.set(productKey, {
            times: 0,
            totalMl: 0,
            ltrKg: 0,
            bottlePerml,
          });
        }

        const stats = productStats.get(productKey);
        stats.times += 1;

        const matchMl = quantity?.match(/([\d.]+)\s*ml\/g/i);
        if (matchMl) {
          stats.totalMl += parseFloat(matchMl[1]);
        }

        const matchLtr = quantity?.match(/([\d.]+)\s*(ltr|l)\/kg/i);
        if (matchLtr) {
          stats.ltrKg += parseFloat(matchLtr[1]);
        }
      });
    });

    const multipliedItems = scheduleBill.items.map((item) => {
      const productKey = normalizeProductName(item.name);
      const currentScheduleStats = productStats.get(productKey);
      const stats = currentScheduleStats || {
        times: Number(item.times) || 0,
        totalMl: Number(item.totalMl) || 0,
        ltrKg: Number(item.ltrKg) || 0,
        bottlePerml: productMap.get(productKey)?.bottlePerml || 0,
      };

      return {
        name: item.name,
        times: stats.times,
        totalMl: stats.totalMl * acres,
        ltrKg: stats.ltrKg * acres,
        rate: item.rate,
        totalAmt: item.totalAmt * acres,
        category: productMap.get(normalizeProductName(item.name))?.category || "",
        bottlePerml: stats.bottlePerml,
      };
    });

    const multiplyCost = (cost = {}) => ({
      totalRs: (cost.totalRs || 0) * acres,
      perAcre: cost.perAcre || 0,
      perHectare: cost.perHectare || 0,
      perBigha: cost.perBigha || 0,
      perGuntha: cost.perGuntha || 0,
    });

    const newQuotationBill = new QuotationBill({
      quotationId: quotation._id,
      scheduleId: scheduleBill.scheduleId,
      cropId: scheduleBill.cropId,
      cropName: scheduleBill.cropName,
      billDate: new Date(),
      acres: Number(acres),
      items: multipliedItems,
      additionalInfo: {
        totalPlants: (scheduleBill.additionalInfo.totalPlants || 0) * acres,
        totalAcres: Number(acres),
        totalGuntha: (scheduleBill.additionalInfo.totalGuntha || 0) * acres,
        totalCost: (scheduleBill.additionalInfo.totalCost || 0) * acres,
        perPlantCost: scheduleBill.additionalInfo.perPlantCost || 0,
        leafProductCost: multiplyCost(scheduleBill.additionalInfo.leafProductCost),
        bioControlCost: multiplyCost(scheduleBill.additionalInfo.bioControlCost),
        fieldInputPrepCost: multiplyCost(scheduleBill.additionalInfo.fieldInputPrepCost),
        smokeCost: multiplyCost(scheduleBill.additionalInfo.smokeCost),
      },
      farmerInfo: quotation.farmerInfo,
    });

    await newQuotationBill.save();

    /* --------------------------------------------------
       ✅ 3. SAVE BILL ID INTO QUOTATION
    -------------------------------------------------- */
    quotation.quoBillId = newQuotationBill._id;
    await quotation.save();

    return res.status(201).json({
      message: "Quotation bill created",
      bill: newQuotationBill,
    });
  } catch (error) {
    console.error("Error creating quotation bill:", error);
    return res.status(500).json({ message: error.message || "Server error" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const bill = await QuotationBill.findById(req.params.id);
    if (!bill) {
      return res.status(404).json({ message: "Bill not found" });
    }
    res.status(200).json(bill);
  } catch (error) {
    console.error("Error fetching bill:", error);
    res.status(500).json({ message: "Failed to fetch bill" });
  }
});

module.exports = router;
