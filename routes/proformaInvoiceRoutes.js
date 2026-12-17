const express = require("express");
const mongoose = require("mongoose");
const ProformaInvoice = require("../models/ProformaInvoice");
const Quotation = require("../models/Quotation");
const QuotationBill = require("../models/QuotationBill");
const Farmer = require("../models/Farmer");
const InvoiceCounter = require("../models/InvoiceCounter");
const { auth } = require("../middleware/auth");

const router = express.Router();
const isStaff = (user) => user.role === "admin" || user.role === "subadmin";
const canCreateProforma = (user) => user.role === "admin" || (user.role === "subadmin" && user.canCreateQuotation);
const canViewProformaInvoices = (user) => user.role === "admin" || (user.role === "subadmin" && (user.canViewProformaInvoices || user.canCreateQuotation));
const proformaProductCategory = "पर्णनेत्र आयुर्वेदिक एग्रो इनपुट्स";
const roundCurrency = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;
const invoicePart = (value, fallback) => String(value || fallback)
  .trim()
  .replace(/[^a-z0-9]+/gi, "-")
  .replace(/^-+|-+$/g, "")
  .toUpperCase() || fallback;

const createInvoiceNumber = async ({ farmerId, farmerName }) => {
  const farmerKey = String(farmerId || farmerName || "farmer").trim().toLowerCase();
  const date = new Date();
  const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const counter = await InvoiceCounter.findOneAndUpdate(
    { key: `${farmerKey}:${dateKey}` },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  const farmerInitial = invoicePart(String(farmerName || "F").charAt(0), "F").charAt(0);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
 return `${farmerInitial}-${day}/${month}/${String(counter.sequence).padStart(2, "0")}`;
};

router.get("/farmer/:farmerId/quotations", auth, async (req, res) => {
  try {
    if (!canCreateProforma(req.user)) return res.status(403).json({ message: "Quotation access required" });
    if (!mongoose.isValidObjectId(req.params.farmerId)) return res.status(400).json({ message: "Invalid farmer ID" });
    const quotations = await Quotation.find({
      "farmerInfo._id": req.params.farmerId,
      "farmerInfo.entityType": "Farmer",
    }).select("cropName acres quotationDate createdAt farmerInfo quoBillId").sort({ createdAt: -1 });
    res.json({ quotations });
  } catch (error) {
    console.error("Error loading farmer quotations:", error);
    res.status(500).json({ message: "Failed to load farmer quotations" });
  }
});

router.post("/combined", auth, async (req, res) => {
  try {
    if (!canCreateProforma(req.user)) return res.status(403).json({ message: "Quotation access required" });
    const { farmerId, quotationIds, plots: requestedPlots, invoiceDate, balancePaymentDate, paymentPlace, paymentIntervalDays, installmentCount } = req.body;
    const discountPercent = Number(req.body.discountPercent);
    const gstPercent = 5;
    const advancePercent = Number(req.body.advancePercent);
    const intervalDays = Number(paymentIntervalDays);
    const installmentsRequested = Number(installmentCount);
    const firstInstallmentPaid = req.body.firstInstallmentPaid === true;

    if (!mongoose.isValidObjectId(farmerId) || !Array.isArray(quotationIds) || !quotationIds.length || quotationIds.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({ message: "Select a farmer and at least one valid quotation" });
    }
    if (new Set(quotationIds.map(String)).size !== quotationIds.length) return res.status(400).json({ message: "A quotation can only be selected once" });
    if ([discountPercent, gstPercent, advancePercent].some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
      return res.status(400).json({ message: "Discount, GST, and advance percentages must be between 0 and 100" });
    }
    if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365 || !Number.isInteger(installmentsRequested) || installmentsRequested < 1 || installmentsRequested > 24) {
      return res.status(400).json({ message: "Choose a valid installment interval and 1 to 24 installments" });
    }

    const parsedInvoiceDate = new Date(invoiceDate);
    const firstDueDate = firstInstallmentPaid ? null : new Date(balancePaymentDate);
    if (Number.isNaN(parsedInvoiceDate.getTime()) || (!firstInstallmentPaid && Number.isNaN(firstDueDate?.getTime())) || !String(paymentPlace || "").trim()) {
      return res.status(400).json({ message: "Invoice date, payment place, and balance due date (unless the first installment is paid) are required" });
    }

    const farmer = await Farmer.findById(farmerId);
    if (!farmer) return res.status(404).json({ message: "Farmer not found" });
    const farmerQuotationFilter = {
      "farmerInfo._id": farmerId,
      "farmerInfo.entityType": "Farmer",
    };
    const [quotations, farmerPlots] = await Promise.all([Quotation.find({
      _id: { $in: quotationIds },
      ...farmerQuotationFilter,
    }), Quotation.find(farmerQuotationFilter).select("acres")]);
    if (quotations.length !== quotationIds.length) {
      return res.status(400).json({ message: "Every selected quotation must belong to this Farmer Master record" });
    }

    const plotInputByQuotation = new Map((requestedPlots || []).map((plot) => [String(plot.quotationId), plot]));
    const demoMaterials = Array.isArray(req.body.demoMaterials) ? req.body.demoMaterials : [];
    const quotationBillIds = [];
    const plots = [];
    for (const quotation of quotations) {
      const plotInput = plotInputByQuotation.get(String(quotation._id));
      const yieldQuantity = Number(plotInput?.estimatedYield);
      const yieldUnit = plotInput?.yieldUnit;
      if (!plotInput || !Number.isFinite(yieldQuantity) || yieldQuantity < 0 || !["quintal", "MT"].includes(yieldUnit)) {
        return res.status(400).json({ message: `Enter a valid yield for ${quotation.cropName || "the selected plot"}` });
      }

      const bill = quotation.quoBillId ? await QuotationBill.findById(quotation.quoBillId) : await QuotationBill.findOne({ quotationId: quotation._id });
      if (!bill || String(bill.quotationId) !== String(quotation._id) || Number(bill.acres) !== Number(quotation.acres)) {
        return res.status(409).json({ message: `Refresh the quotation bill for ${quotation.cropName || "a selected plot"} and try again` });
      }
      quotationBillIds.push(bill._id);
      const items = (bill.items || []).filter((item) => item.category === proformaProductCategory).map((item) => {
        const bottlePerml = Number(item.bottlePerml) || 0;
        const totalMl = Number(item.totalMl) || 0;
        const ltrKg = Number(item.ltrKg) || 0;
        const isBottleProduct = bottlePerml > 0;
        const bottles = isBottleProduct ? Math.ceil(totalMl / bottlePerml) : 0;
        return {
          name: item.name || "Product",
          quantity: roundCurrency(isBottleProduct ? bottles : ltrKg),
          billedQuantity: roundCurrency(isBottleProduct ? bottles : ltrKg),
          demoQuantity: 0,
          unit: isBottleProduct ? "bottles" : "L / Kg",
          rate: Number(item.rate) || 0,
          totalAmount: roundCurrency(isBottleProduct ? bottles * bottlePerml * (Number(item.rate) || 0) : Number(item.totalAmt) || 0),
          requiredQuantityMl: totalMl,
          bottlePerml,
        };
      });
      const estimatedYieldMt = yieldUnit === "quintal" ? yieldQuantity / 10 : yieldQuantity;
      plots.push({
        quotationId: quotation._id,
        quotationBillId: bill._id,
        cropName: quotation.cropName || "Plot",
        acres: Number(quotation.acres) || 0,
        estimatedYield: yieldQuantity,
        yieldUnit,
        estimatedYieldMt,
        items,
      });
    }

    if (!plots.some((plot) => plot.items.length > 0)) {
      return res.status(400).json({ message: "Selected quotations do not contain products in the required category" });
    }

    const productSummaryByKey = new Map();
    for (const plot of plots) {
      for (const item of plot.items) {
        const key = `${item.name}|${item.rate}`;
        const product = productSummaryByKey.get(key) || {
          name: item.name,
          rate: item.rate,
          unit: item.unit,
          requiredQuantityMl: 0,
          bottlePerml: item.bottlePerml,
          requiredBottles: 0,
          demoMaterial: 0,
          billedBottles: 0,
          totalAmount: 0,
        };
        if (item.unit === "bottles") product.requiredBottles += item.quantity;
        if (item.unit === "bottles") product.requiredQuantityMl += item.requiredQuantityMl || 0;
        product.totalAmount += item.totalAmount;
        productSummaryByKey.set(key, product);
      }
    }

    const demoByKey = new Map();
    for (const demo of demoMaterials) {
      const quantity = Number(demo.quantity);
      const rate = Number(demo.rate);
      if (!demo.name || !Number.isInteger(quantity) || quantity < 0 || !Number.isFinite(rate) || rate < 0) {
        return res.status(400).json({ message: "Demo material quantities and rates must be valid non-negative values" });
      }
      const key = `${demo.name}|${rate}`;
      demoByKey.set(key, (demoByKey.get(key) || 0) + quantity);
    }

    for (const [key, quantity] of demoByKey) {
      const product = productSummaryByKey.get(key);
      if (!product || product.unit !== "bottles" || quantity > product.requiredBottles) {
        return res.status(400).json({ message: `Demo material exceeds required bottles for ${product?.name || "a product"}` });
      }
      product.demoMaterial = quantity;
      product.billedBottles = product.requiredBottles - quantity;
      let remainingDemo = quantity;
      for (const plot of plots) {
        for (const item of plot.items) {
          if (`${item.name}|${item.rate}` !== key || item.unit !== "bottles" || remainingDemo <= 0) continue;
          const demoForPlot = Math.min(item.quantity, remainingDemo);
          item.demoQuantity = demoForPlot;
          item.billedQuantity = item.quantity - demoForPlot;
          item.totalAmount = roundCurrency(Math.max(0, item.totalAmount - demoForPlot * item.bottlePerml * item.rate));
          remainingDemo -= demoForPlot;
        }
      }
    }

    for (const [key, product] of productSummaryByKey) {
      if (!demoByKey.has(key)) {
        product.billedBottles = product.requiredBottles;
      }
      product.totalAmount = roundCurrency(product.totalAmount - product.demoMaterial * product.bottlePerml * product.rate);
      product.requiredBottles = Math.ceil(product.requiredBottles);
      product.demoMaterial = roundCurrency(product.demoMaterial);
      product.billedBottles = Math.max(0, Math.floor(product.billedBottles));
    }

    const acres = plots.reduce((sum, plot) => sum + plot.acres, 0);
    const totalAcres = farmerPlots.reduce((sum, plot) => sum + (Number(plot.acres) || 0), 0);
    const estimatedYield = plots.reduce((sum, plot) => sum + plot.estimatedYieldMt, 0);
    const subtotal = roundCurrency(plots.reduce((sum, plot) => sum + plot.items.reduce((itemSum, item) => itemSum + item.totalAmount, 0), 0));
    const discountAmount = roundCurrency(subtotal * discountPercent / 100);
    const taxableAmount = roundCurrency(subtotal - discountAmount);
    const gstAmount = roundCurrency(taxableAmount * gstPercent / 100);
    const grandTotal = roundCurrency(taxableAmount + gstAmount);
    const advanceAmount = roundCurrency(grandTotal * advancePercent / 100);
    const balanceBeforeInstallments = roundCurrency(grandTotal - advanceAmount);
    const standardInstallmentAmount = roundCurrency(balanceBeforeInstallments / installmentsRequested);
    const balanceDue = roundCurrency(balanceBeforeInstallments - (firstInstallmentPaid ? standardInstallmentAmount : 0));
    const installments = Array.from({ length: installmentsRequested }, (_, index) => {
      const dueDate = new Date(firstDueDate || parsedInvoiceDate);
      dueDate.setUTCDate(dueDate.getUTCDate() + intervalDays * index);
      const amount = index === installmentsRequested - 1
        ? roundCurrency(balanceBeforeInstallments - standardInstallmentAmount * (installmentsRequested - 1))
        : standardInstallmentAmount;
      const paid = index === 0 && firstInstallmentPaid;
      return { installmentNumber: index + 1, dueDate, amount, paid, paidDate: paid ? new Date() : null };
    });

    const invoice = await ProformaInvoice.create({
      invoiceNumber: await createInvoiceNumber({ farmerId: farmer._id, farmerName: farmer.name }),
      quotationId: quotations[0]._id,
      quotationBillId: quotationBillIds[0],
      quotationIds: quotations.map((quotation) => quotation._id),
      quotationBillIds,
      farmerId: farmer._id,
      cropName: plots.length === 1 ? plots[0].cropName : "Multiple plots",
      plotName: plots.map((plot) => plot.cropName).join(", "),
      acres,
      totalAcres,
      invoiceDate: parsedInvoiceDate,
      paymentPlace: String(paymentPlace).trim(),
      discountPercent,
      gstPercent,
      advancePercent,
      perMetricTonneCost: estimatedYield ? roundCurrency(grandTotal / estimatedYield) : 0,
      estimatedYield,
      perAcreCost: acres ? roundCurrency(grandTotal / acres) : 0,
      balancePaymentDate: firstDueDate,
      paymentIntervalDays: intervalDays,
      installmentCount: installmentsRequested,
      installments,
      firstInstallmentPaid,
      plots,
      productSummary: [...productSummaryByKey.values()],
      farmerInfo: {
        entityType: "Farmer",
        _id: farmer._id,
        name: farmer.name,
        place: farmer.village,
        tahsil: farmer.tahsil,
        district: farmer.district,
        state: farmer.state,
        number: farmer.number,
        email: farmer.email,
        aadhaarCardNumber: farmer.aadhaarCardNumber,
        additionalContactNumber: farmer.additionalContactNumber,
        additionalContactName: farmer.additionalContactName,
        additionalContactRelation: farmer.additionalContactRelation,
        pincode: farmer.pincode,
        panNumber: farmer.panNumber,
      },
      items: plots.flatMap((plot) => plot.items),
      totals: {
        acreAmount: 0,
        metricTonneAmount: 0,
        subtotal,
        discountAmount,
        taxableAmount,
        gstAmount,
        grandTotal,
        advanceAmount,
        balanceDue,
      },
      createdBy: req.user.id,
    });
    res.status(201).json({ invoice });
  } catch (error) {
    console.error("Error creating combined proforma invoice:", error);
    res.status(500).json({ message: "Failed to save combined proforma invoice" });
  }
});

router.post("/", auth, async (req, res) => {
  try {
    const {
      quotationId,
      quotationBillId,
      invoiceDate,
      paymentPlace,
      plotName = "",
      discountPercent,
      gstPercent: _gstPercent,
      advancePercent,
      perMetricTonneCost,
      estimatedYield = 0,
      perAcreCost,
    } = req.body;

    if (!mongoose.isValidObjectId(quotationId) || !mongoose.isValidObjectId(quotationBillId)) {
      return res.status(400).json({ message: "A valid quotation and quotation bill are required" });
    }

    const gstPercent = 5;
    const numericFields = { discountPercent, gstPercent, advancePercent, perMetricTonneCost, estimatedYield, perAcreCost };
    for (const [field, value] of Object.entries(numericFields)) {
      if (!Number.isFinite(Number(value)) || Number(value) < 0 || (["discountPercent", "gstPercent", "advancePercent"].includes(field) && Number(value) > 100)) {
        return res.status(400).json({ message: `Invalid ${field}` });
      }
    }

    const parsedDate = new Date(invoiceDate);
    if (Number.isNaN(parsedDate.getTime()) || !String(paymentPlace || "").trim()) {
      return res.status(400).json({ message: "A valid invoice date and payment place are required" });
    }

    const quotation = await Quotation.findById(quotationId);
    if (!quotation) return res.status(404).json({ message: "Quotation not found" });

    const requesterId = String(req.user?.id || req.user?._id || "");
    if (!isStaff(req.user) && String(quotation.farmerInfo?._id) !== requesterId) {
      return res.status(403).json({ message: "You are not allowed to create an invoice for this quotation" });
    }

    const quotationBill = await QuotationBill.findById(quotationBillId);
    if (!quotationBill || String(quotationBill.quotationId) !== String(quotation._id)) {
      return res.status(404).json({ message: "Quotation bill not found for this quotation" });
    }

    const acres = Number(quotation.acres) || 0;
    if (Number(quotationBill.acres) !== acres) {
      return res.status(409).json({ message: "Quotation costs are out of date. Refresh the quotation bill and try again." });
    }
    const tonneCost = Number(perMetricTonneCost);
    const yieldAmount = Number(estimatedYield);
    const acreAmount = Number(perAcreCost) * acres;
    const metricTonneAmount = tonneCost * yieldAmount;
    const subtotal = acreAmount + metricTonneAmount;
    const discountAmount = subtotal * Number(discountPercent) / 100;
    const taxableAmount = subtotal - discountAmount;
    const gstAmount = taxableAmount * Number(gstPercent) / 100;
    const grandTotal = taxableAmount + gstAmount;
    const advanceAmount = grandTotal * Number(advancePercent) / 100;
    const roundCurrency = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

    const invoice = await ProformaInvoice.create({
      invoiceNumber: await createInvoiceNumber({ farmerId: quotation.farmerInfo?._id, farmerName: quotation.farmerInfo?.name }),
      quotationId: quotation._id,
      quotationBillId: quotationBill._id,
      cropName: quotation.cropName || quotationBill.cropName || "",
      acres,
      plotName: String(plotName).trim(),
      invoiceDate: parsedDate,
      paymentPlace: String(paymentPlace).trim(),
      discountPercent: Number(discountPercent),
      gstPercent: Number(gstPercent),
      advancePercent: Number(advancePercent),
      perMetricTonneCost: tonneCost,
      estimatedYield: yieldAmount,
      perAcreCost: Number(perAcreCost),
      farmerInfo: quotation.farmerInfo,
      items: (quotationBill.items || []).map((item) => ({
        name: item.name || "",
        quantity: Number(item.totalMl) || Number(item.ltrKg) || 0,
        unit: Number(item.totalMl) ? "ml" : "L / Kg",
        rate: Number(item.rate) || 0,
        totalAmount: Number(item.totalAmt) || 0,
      })),
      totals: {
        acreAmount: roundCurrency(acreAmount),
        metricTonneAmount: roundCurrency(metricTonneAmount),
        subtotal: roundCurrency(subtotal),
        discountAmount: roundCurrency(discountAmount),
        taxableAmount: roundCurrency(taxableAmount),
        gstAmount: roundCurrency(gstAmount),
        grandTotal: roundCurrency(grandTotal),
        advanceAmount: roundCurrency(advanceAmount),
        balanceDue: roundCurrency(grandTotal - advanceAmount),
      },
      createdBy: req.user?.id || req.user?._id || null,
    });

    return res.status(201).json({ invoice });
  } catch (error) {
    console.error("Error creating proforma invoice:", error);
    return res.status(500).json({ message: "Failed to save proforma invoice" });
  }
});

router.get("/combined/list", auth, async (req, res) => {
  try {
    if (!canViewProformaInvoices(req.user)) return res.status(403).json({ message: "Proforma invoice viewing permission required" });

    const page = Math.max(Number(req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 25, 1), 100);
    const search = String(req.query.search || "").trim();

    const filter = {};
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [
        { cropName: pattern },
        { plotName: pattern },
        { "farmerInfo.name": pattern },
        { "farmerInfo.number": pattern },
      ];
    }

    const [invoices, total] = await Promise.all([
      ProformaInvoice.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize),
      ProformaInvoice.countDocuments(filter),
    ]);

    res.json({ invoices, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  } catch (error) {
    console.error("Error listing proforma invoices:", error);
    res.status(500).json({ message: "Failed to load proforma invoices" });
  }
});

router.delete("/:id", auth, async (req, res) => {
  try {
    if (!canCreateProforma(req.user)) return res.status(403).json({ message: "Quotation access required" });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid invoice ID" });

    const invoice = await ProformaInvoice.findByIdAndDelete(req.params.id);
    if (!invoice) return res.status(404).json({ message: "Proforma invoice not found" });

    return res.status(200).json({ message: "Proforma invoice deleted successfully" });
  } catch (error) {
    console.error("Error deleting proforma invoice:", error);
    return res.status(500).json({ message: "Failed to delete proforma invoice" });
  }
});

router.get("/:id", auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid invoice ID" });

    const invoice = await ProformaInvoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ message: "Proforma invoice not found" });

    if (isStaff(req.user) && !canViewProformaInvoices(req.user)) {
      return res.status(403).json({ message: "Proforma invoice viewing permission required" });
    }

    if (!isStaff(req.user) && String(invoice.farmerInfo?._id) !== String(req.user?.id || req.user?._id || "")) {
      return res.status(403).json({ message: "You are not allowed to view this invoice" });
    }

    return res.status(200).json({ invoice });
  } catch (error) {
    console.error("Error fetching proforma invoice:", error);
    return res.status(500).json({ message: "Failed to fetch proforma invoice" });
  }
});

module.exports = router;
