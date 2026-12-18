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

const normalizeLookupValue = (value) => String(value || "").normalize("NFKC").trim().toLocaleLowerCase();
const productAttributeKey = ({ category, rate, pricePerAcre }) =>
  [normalizeLookupValue(category), Number(rate) || 0, Number(pricePerAcre) || 0].join("|");
const nameAliases = (name) =>
  [...new Set([
    normalizeProductName(name),
    ...normalizeProductName(name).split(/\s*[-–—]\s*/),
  ].filter(Boolean))];
const legacyProductNames = new Map([
  ["vachhadi chhach", "वच्छादि छाछ - Vachhadi Chhas"],
  ["psb", "PSB (फॉस्फेट घुलनशील बैक्टीरिया)"],
  ["ksb", "KSB (पोटाश घुलनशील जीवाणु)"],
  ["nirgundi ke patte", "निर्गुड़ी के पत्तों का धुआँ - Nirgundi Leaves Fog"],
  ["aam ke patte", "आम के पत्तों का धुआँ - Mango Leaves Fog"],
  ["bans ke patte", "बांस के पत्तों का धुआं - Bamboo Leaves Fog"],
  ["neem ke patte", "नीम के पत्तों का धुआँ - Neem Leaves Fog"],
  ["palash ke patte", "पलाश के पत्तों का धुआँ - Palash Leaves Fog"],
  ["parijatak + bel+ gomutra", "पारिजातक+बेल+गोमूत्र - Parijatak + Bel +Cow Urine"],
  ["maharukha +gomutra", "महारुख + गोमूत्र - Maharaukha + Cow Urine"],
  ["aank +gomutra", "आँक + गोमूत्र  - Aank + Cow Urine"],
  ["parijatk+sahinjana+ gomutra", "पारिजात+सहिंजन+गोमूत्र - Parijatak + Drumstick + Cow Urine"],
  ["garlick+ ginger + hing+ gomutr", "लहसुन+अदरक+हींग - Garlic + Ginger + Hing"],
  ["karanj +gomutra", "करंज + गोमूत्र Karanj + Cow Urine"],
  ["स्सुडोमोनास", "Psudomonas-स्यूडोमोनस"],
  ["लहसुन+अदरक+हींग 1", "लहसुन+अदरक+हींग - Garlic + Ginger + Hing"],
  ["नीम के पत्तों", "नीम के पत्तों का धुआँ - Neem Leaves Fog"],
  ["निगुण्डी के पत्तों", "निर्गुड़ी के पत्तों का धुआँ - Nirgundi Leaves Fog"],
].map(([legacyName, masterName]) => [normalizeProductName(legacyName), masterName]));

router.post("/:quotationId/:acres", async (req, res) => {
  try {
    const { quotationId, acres } = req.params;

    const quotation = await Quotation.findById(quotationId);
    if (!quotation) {
      return res.status(404).json({ message: "Quotation not found" });
    }

    // Product category is maintained in Product Master. Copy it to bill items
    // so later consumers can filter by category reliably.
    const productsFromDB = await Product.find({}, { name: 1, bottlePerml: 1, category: 1, rate: 1, pricePerAcre: 1 });
    const productMap = new Map();
    const productIdMap = new Map();
    const productAliasMap = new Map();
    const productAttributesMap = new Map();
    productsFromDB.forEach((p) => {
      productMap.set(normalizeProductName(p.name), p);
      productIdMap.set(String(p._id), p);

      nameAliases(p.name).forEach((alias) => {
        if (!productAliasMap.has(alias)) {
          productAliasMap.set(alias, []);
        }
        productAliasMap.get(alias).push(p);
      });

      const attributeKey = productAttributeKey(p);
      if (!productAttributesMap.has(attributeKey)) {
        productAttributesMap.set(attributeKey, []);
      }
      productAttributesMap.get(attributeKey).push(p);
    });

    const findProduct = (product) => {
      if (!product) return null;

      const productId = String(product.productId || "");
      if (productId && productIdMap.has(productId)) {
        return productIdMap.get(productId);
      }

      const exactMatch = productMap.get(normalizeProductName(product?.name));
      if (exactMatch) return exactMatch;

      const legacyMasterName = legacyProductNames.get(normalizeProductName(product?.name));
      if (legacyMasterName) {
        const legacyMatch = productMap.get(normalizeProductName(legacyMasterName));
        if (legacyMatch) return legacyMatch;
      }

      const aliasCandidates = nameAliases(product?.name)
        .flatMap((alias) => productAliasMap.get(alias) || [])
        .filter((candidate, index, candidates) => candidates.indexOf(candidate) === index);
      if (aliasCandidates.length === 1) return aliasCandidates[0];

      const attributeKey = productAttributeKey(product);
      const candidates = productAttributesMap.get(attributeKey) || [];
      return candidates.length === 1 ? candidates[0] : null;
    };

    /* --------------------------------------------------
       ✅ 1. IF BILL ALREADY EXISTS → RETURN IT
    -------------------------------------------------- */
    if (quotation.quoBillId) {
      const existingBill = await QuotationBill.findById(quotation.quoBillId);

      if (existingBill && Number(existingBill.acres) === Number(acres)) {
        const scheduleData = await Schedule.findById(quotation.scheduleId);
        const scheduleProducts = new Map();
        scheduleData?.weeks?.forEach((week) => {
          week.products?.forEach((product) => {
            scheduleProducts.set(normalizeProductName(product.name), product);
          });
        });

        const findBillProduct = (item) =>
          findProduct(item) || findProduct(scheduleProducts.get(normalizeProductName(item.name)));

        let billUpdated = false;
        existingBill.items.forEach((item) => {
          const matchedProduct = findBillProduct(item);

          if (!item.productId && matchedProduct?._id) {
            item.productId = matchedProduct._id;
            billUpdated = true;
          }

          if (!item.category) {
            item.category = matchedProduct?.category || "";
            billUpdated = true;
          }

          if (!Number(item.bottlePerml)) {
            item.bottlePerml = Number(matchedProduct?.bottlePerml) || 0;
            billUpdated = true;
          }
        });
        if (billUpdated) await existingBill.save();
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
    const productStatsById = new Map();
    let scheduleUpdated = false;

    scheduleData.weeks.forEach((week) => {
      week.products.forEach((product) => {
        const { name, quantity } = product;
        const productKey = normalizeProductName(name);
        const matchedProduct = findProduct(product);
        const bottlePerml = Number(matchedProduct?.bottlePerml) || 0;

        if (!product.productId && matchedProduct?._id) {
          product.productId = matchedProduct._id;
          scheduleUpdated = true;
        }

        if (!productStats.has(productKey)) {
          const stats = {
            times: 0,
            totalMl: 0,
            ltrKg: 0,
            bottlePerml,
            productId: matchedProduct?._id,
          };
          productStats.set(productKey, stats);
          if (matchedProduct?._id) {
            productStatsById.set(String(matchedProduct._id), stats);
          }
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

    let scheduleBillUpdated = false;
    const multipliedItems = scheduleBill.items.map((item) => {
      const productKey = normalizeProductName(item.name);
      const matchedProduct = findProduct(item);
      const currentScheduleStats =
        productStats.get(productKey) ||
        productStatsById.get(String(matchedProduct?._id || ""));
      const stats = currentScheduleStats || {
        times: Number(item.times) || 0,
        totalMl: Number(item.totalMl) || 0,
        ltrKg: Number(item.ltrKg) || 0,
        bottlePerml: Number(matchedProduct?.bottlePerml) || 0,
      };

      if (!item.productId && matchedProduct?._id) {
        item.productId = matchedProduct._id;
        scheduleBillUpdated = true;
      }

      return {
        productId: matchedProduct?._id || stats.productId,
        name: item.name,
        times: stats.times,
        totalMl: stats.totalMl * acres,
        ltrKg: stats.ltrKg * acres,
        rate: item.rate,
        totalAmt: item.totalAmt * acres,
        category: matchedProduct?.category || "",
        bottlePerml: stats.bottlePerml,
      };
    });

    if (scheduleUpdated) await scheduleData.save();
    if (scheduleBillUpdated) await scheduleBill.save();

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
