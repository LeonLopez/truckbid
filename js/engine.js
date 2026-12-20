/**
 * TruckBid Web Core Engine — 100% deterministic parity with Swift TruckBidCore.
 * Includes:
 *  - Room area & gallon takeoff (auto-deduct 15 sf/win, 21 sf/door, vaulted 1.25x wall / 1.12x ceiling, dark 3-coat)
 *  - Good / Better / Best 3-tier pricing with separate labor & paint markup, custom add-ons, GP% guardrails, banker's rounding
 *  - Trilingual offline VoiceScopeParser (English · Español · 中文, auto-converting meters -> feet)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TruckBidEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STANDARD_EXCLUSIONS = [
    "Wallpaper removal or adhesive stripping",
    "Pre-1978 EPA RRP lead-based paint remediation",
    "Moving pianos, safes, or fragile electronics",
    "Popcorn ceiling scraping or asbestos testing",
    "Structural drywall replacement or water-leak repair",
  ];

  const DEFAULT_RATES = {
    companyName: "SUMMIT RIDGE PAINTING LLC",
    tagline: "Licensed & Insured Interior Specialists",
    contactLine: "(512) 555-0194 · estimates@summitridgepaint.com · Austin, TX",
    laborWallPerSqFt: 1.85,
    laborCeilingPerSqFt: 1.15,
    laborBaseboardPerLf: 2.35,
    laborDoorPerSide: 78.0,
    gallonPriceGood: 56.0,
    gallonPriceBetter: 68.0,
    gallonPriceBest: 82.0,
    gallonPriceCeiling: 42.0,
    gallonPriceTrim: 64.0,
    gallonPriceEnamel: 86.0,
    sundriesFlat: 145.0,
    materialMarkupPct: 15.0,
    coverageSqFtPerGal: 375.0,
    wastePct: 10.0,
    minGrossMarginPct: 48.0,
    depositPct: 30.0,
    showLaborMaterialSplitOnPDF: true,
    paymentLinkOrHandle: "",
    companyLogoDataUrl: "",
    taxMode: "none", // "none" | "materialsOnly" | "entireJob"
    salesTaxPct: 0.0,
    crewSize: 2,
    helperDailyCost: 240.0,
    sqftPerPainterDay: 550.0,
  };

  function makeSampleProject() {
    const now = new Date().toISOString();
    return {
      id: "est-sample-austin",
      quoteNumber: "EST-2026-1042",
      clientName: "David & Rachel Holloway",
      clientPhone: "(512) 555-0188",
      propertyAddress: "4812 Barton Creek Dr, Austin, TX 78735",
      estDaysLabel: "3 Days · Valid 14 Days",
      rooms: [
        { id: "r1", name: "Living Room", L: 18, W: 15, H: 9, win: 3, door: 2, vaulted: false, dark: false, lidar: true },
        { id: "r2", name: "Primary Bedroom", L: 15, W: 14, H: 9, win: 2, door: 2, vaulted: false, dark: false, lidar: true },
        { id: "r3", name: "Main Hall & Entry", L: 22, W: 6, H: 9, win: 0, door: 4, vaulted: false, dark: false, lidar: true },
      ],
      scope: {
        includeCeilings: true,
        includeBaseboards: true,
        includeDoorsInBest: true,
        exclusions: STANDARD_EXCLUSIONS.slice(0, 3),
        validityDays: 14,
      },
      extraItems: [],
      photoNotes: [],
      voiceTranscript:
        "Three rooms scanned—1,377 net wall sq ft. Quote Good/Better/Best with SuperPaint, Duration, and Emerald. Better includes flat ceilings and 156 feet of baseboards. Best adds all 8 doors and casings. 30% deposit, valid 14 days, exclude wallpaper removal.",
      selectedTier: "better",
      documentMode: "proposal", // "proposal" | "invoice"
      depositPaid: false,
      signatureStrokes: [],
      signedByName: "",
      signedAt: null,
      revisions: [
        { version: 1, createdAt: now, summary: "Initial LiDAR + Voice Takeoff (3 rooms)", betterPrice: 5080 },
      ],
      createdAt: now,
      updatedAt: now,
    };
  }

  function roundHalfEven(v) {
    const f = Math.floor(v);
    const d = v - f;
    if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
    return Math.round(v);
  }

  function roundToTen(v) {
    return roundHalfEven(v / 10.0) * 10;
  }

  function roomMetrics(r) {
    const L = Math.max(0, Number(r.L) || 0);
    const W = Math.max(0, Number(r.W) || 0);
    const H = Math.max(0, Number(r.H) || 0);
    const win = Math.max(0, Math.floor(Number(r.win) || 0));
    const door = Math.max(0, Math.floor(Number(r.door) || 0));
    const effH = r.vaulted ? H * 1.25 : H;
    const grossWall = L > 0 && W > 0 && H > 0 ? 2.0 * (L + W) * effH : 0;
    const netWall = Math.max(0, grossWall - win * 15.0 - door * 21.0);
    const ceiling = L > 0 && W > 0 ? L * W * (r.vaulted ? 1.12 : 1.0) : 0;
    const baseboard = L > 0 && W > 0 ? Math.max(0, 2.0 * (L + W) - door * 3.0) : 0;
    const coats = r.dark ? 3 : 2;
    return { L, W, H, win, door, grossWall, netWall, ceiling, baseboard, coats };
  }

  function calculate(rooms, ratesInput, scopeInput, extraItemsInput) {
    const rates = Object.assign({}, DEFAULT_RATES, ratesInput || {});
    const scope = Object.assign(
      { includeCeilings: true, includeBaseboards: true, includeDoorsInBest: true, exclusions: [] },
      scopeInput || {}
    );
    const extraItems = Array.isArray(extraItemsInput) ? extraItemsInput : [];
    const list = Array.isArray(rooms) ? rooms : [];

    let totWall = 0;
    let totCeilRaw = 0;
    let totTrimRaw = 0;
    let totWin = 0;
    let totDoors = 0;
    let wallCoatArea = 0;
    let darkExtraLabor = 0;

    const perRoom = list.map((r) => {
      const m = roomMetrics(r);
      totWall += m.netWall;
      totCeilRaw += m.ceiling;
      totTrimRaw += m.baseboard;
      totWin += m.win;
      totDoors += m.door;
      wallCoatArea += m.netWall * m.coats;
      if (r.dark) darkExtraLabor += m.netWall * (rates.laborWallPerSqFt * 0.35);
      return Object.assign({}, r, m);
    });

    const totCeil = scope.includeCeilings ? totCeilRaw : 0;
    const totTrim = scope.includeBaseboards ? totTrimRaw : 0;
    const extrasSum = extraItems
      .filter((e) => e && e.isIncluded !== false)
      .reduce((acc, e) => acc + Math.max(0, Math.round(Number(e.amount) || 0)), 0);

    const waste = 1.0 + Math.max(0, rates.wastePct) / 100.0;
    const cov = Math.max(100.0, rates.coverageSqFtPerGal);

    const wallGal = totWall > 0 ? Math.max(1, Math.ceil((wallCoatArea / cov) * waste)) : 0;
    const ceilGal = totCeil > 0 ? Math.max(1, Math.ceil(((totCeil * 2.0) / cov) * waste)) : 0;
    const trimGal = totTrim > 0 ? Math.max(1, Math.ceil((totTrim / 120.0) * waste)) : 0;
    const doorGal = scope.includeDoorsInBest && totDoors > 0 ? Math.max(1, Math.ceil(((totDoors * 2.0) / 10.0) * waste)) : 0;

    const markup = 1.0 + Math.max(0, rates.materialMarkupPct) / 100.0;
    const sundries = totWall > 0 ? rates.sundriesFlat : 0;

    function grossMargin(total, rawMat, billedLabor) {
      if (total <= 0) return 100.0;
      const directCost = rawMat + billedLabor * 0.32;
      const pct = Math.max(0, ((total - directCost) / total) * 100.0);
      return Math.round(pct * 10) / 10;
    }

    const depRate = Math.max(0, Math.min(100, rates.depositPct)) / 100.0;
    const taxRate = Math.max(0, Number(rates.salesTaxPct) || 0) / 100.0;
    function computeTax(subtotal, mat) {
      if (taxRate <= 0) return 0;
      if (rates.taxMode === "materialsOnly") return Math.round(mat * taxRate);
      if (rates.taxMode === "entireJob") return Math.round(subtotal * taxRate);
      return 0;
    }

    const darkWorkWall = list.reduce((acc, r) => {
      const m = roomMetrics(r);
      return acc + m.netWall * (r.dark ? 1.35 : 1.0);
    }, 0);
    const crewCap = Math.max(150, Number(rates.sqftPerPainterDay) || 550) * Math.max(1, Math.round(Number(rates.crewSize) || 2));
    const helpersCnt = Math.max(0, Math.round(Number(rates.crewSize) || 2) - 1);
    const helperWage = Math.max(0, Number(rates.helperDailyCost) || 0);
    const extrasWork = extrasSum * 0.45;
    function bossEcon(subtotal, rawMat, workSqFt) {
      if (subtotal <= 0) return { days: 0.5, helperCost: 0, netProfit: 0, dailyProfit: 0 };
      const days = Math.max(0.5, Math.round((workSqFt / crewCap) * 2.0) / 2.0);
      const helperCost = Math.round(days * helpersCnt * helperWage);
      const netProfit = Math.max(0, subtotal - Math.round(rawMat) - helperCost);
      const dailyProfit = Math.round(netProfit / days);
      return { days, helperCost, netProfit, dailyProfit };
    }

    // GOOD
    const gLaborD = totWall * rates.laborWallPerSqFt + darkExtraLabor + extrasSum;
    const gLabor = Math.round(gLaborD);
    const gRawMat = wallGal * rates.gallonPriceGood + sundries;
    const gMat = Math.round(gRawMat * markup);
    const gSubtotal = roundToTen(gLabor + gMat);
    const gTax = computeTax(gSubtotal, gMat);
    const gTotal = gSubtotal + gTax;
    const gGP = grossMargin(gSubtotal, gRawMat, gLaborD);
    const gEcon = bossEcon(gSubtotal, gRawMat, darkWorkWall + extrasWork);

    // BETTER
    const bLaborD =
      totWall * (rates.laborWallPerSqFt + 0.15) +
      darkExtraLabor +
      totCeil * rates.laborCeilingPerSqFt +
      totTrim * rates.laborBaseboardPerLf +
      extrasSum;
    const bLabor = Math.round(bLaborD);
    const bRawMat = wallGal * rates.gallonPriceBetter + ceilGal * rates.gallonPriceCeiling + trimGal * rates.gallonPriceTrim + sundries * 1.25;
    const bMat = Math.round(bRawMat * markup);
    const bSubtotal = roundToTen(bLabor + bMat);
    const bTax = computeTax(bSubtotal, bMat);
    const bTotal = bSubtotal + bTax;
    const bGP = grossMargin(bSubtotal, bRawMat, bLaborD);
    const bEcon = bossEcon(bSubtotal, bRawMat, darkWorkWall + totCeil * 0.70 + totTrim * 1.40 + extrasWork);

    // BEST
    const doorsCount = scope.includeDoorsInBest ? totDoors : 0;
    const xLaborD =
      totWall * (rates.laborWallPerSqFt + 0.30) +
      darkExtraLabor +
      totCeil * rates.laborCeilingPerSqFt +
      totTrim * (rates.laborBaseboardPerLf + 0.35) +
      doorsCount * rates.laborDoorPerSide +
      extrasSum;
    const xLabor = Math.round(xLaborD);
    const xRawMat =
      wallGal * rates.gallonPriceBest +
      ceilGal * (rates.gallonPriceCeiling + 6.0) +
      (trimGal + doorGal) * rates.gallonPriceEnamel +
      sundries * 1.5;
    const xMat = Math.round(xRawMat * markup);
    const xSubtotal = roundToTen(xLabor + xMat);
    const xTax = computeTax(xSubtotal, xMat);
    const xTotal = xSubtotal + xTax;
    const xGP = grossMargin(xSubtotal, xRawMat, xLaborD);
    const xEcon = bossEcon(xSubtotal, xRawMat, darkWorkWall + totCeil * 0.70 + totTrim * 1.60 + doorsCount * 45.0 + extrasWork);

    const wallInt = Math.round(totWall);
    const ceilInt = Math.round(totCeil);
    const trimInt = Math.round(totTrim);

    const betterBullets = [`Everything in Standard + washable Duration® walls (${wallGal} gal)`];
    if (scope.includeCeilings) betterBullets.push(`2 coats flat ceiling white on ${ceilInt} sq ft (${ceilGal} gal)`);
    if (scope.includeBaseboards) betterBullets.push(`Caulk, sand & 2 coats semi-gloss on ${trimInt} lf baseboards`);
    betterBullets.push("Nail-pop resets, hairline crack caulk & stain-blocking primer");

    const bestBullets = ["Everything in Full Refresh upgraded to flagship Emerald®"];
    if (scope.includeDoorsInBest && totDoors > 0) bestBullets.push(`Prep, sand & enamel-finish all ${totDoors} interior doors & casings`);
    bestBullets.push("Level-4 pole sanding & bright-light wall flaw skim check");
    bestBullets.push("Labeled touch-up quart jars left on-site + priority touch-ups");

    return {
      perRoom,
      totals: {
        netWallSqFt: wallInt,
        ceilingSqFt: ceilInt,
        baseboardLf: trimInt,
        totalWindows: totWin,
        totalDoors: totDoors,
        wallGallons: wallGal,
        ceilingGallons: ceilGal,
        trimGallons: trimGal,
        doorGallons: doorGal,
        extrasTotal: extrasSum,
      },
      tiers: [
        {
          level: "good",
          badge: "GOOD · STANDARD",
          name: "Walls Refresh",
          paintSpec: "Sherwin-Williams SuperPaint® Matte (2 coats)",
          subtotalPrice: gSubtotal,
          taxAmount: gTax,
          totalPrice: gTotal,
          depositAmount: Math.round(gTotal * depRate),
          laborAmount: gLabor,
          materialAmount: gMat,
          materialRawCost: Math.round(gRawMat),
          grossMarginPct: gGP,
          lowMarginWarning: gSubtotal > 0 && gGP < rates.minGrossMarginPct,
          estimatedDays: gEcon.days,
          helperLaborCost: gEcon.helperCost,
          bossNetProfit: gEcon.netProfit,
          bossDailyNetProfit: gEcon.dailyProfit,
          warranty: "1-Year Workmanship Warranty",
          bullets: [
            `2 full coats on ${wallInt} net sq ft walls (${wallGal} gal)`,
            "Drop cloths, floor paper & blue-tape masking",
            "Light nail-hole spackle & spot-prime patches",
            "Daily broom-clean & final homeowner walkthrough",
          ],
        },
        {
          level: "better",
          badge: "BETTER · MOST POPULAR",
          name: "Full Room Refresh",
          paintSpec: "SW Duration Home® Washable + ProClassic® Trim",
          subtotalPrice: bSubtotal,
          taxAmount: bTax,
          totalPrice: bTotal,
          depositAmount: Math.round(bTotal * depRate),
          laborAmount: bLabor,
          materialAmount: bMat,
          materialRawCost: Math.round(bRawMat),
          grossMarginPct: bGP,
          lowMarginWarning: bSubtotal > 0 && bGP < rates.minGrossMarginPct,
          estimatedDays: bEcon.days,
          helperLaborCost: bEcon.helperCost,
          bossNetProfit: bEcon.netProfit,
          bossDailyNetProfit: bEcon.dailyProfit,
          warranty: "2-Year Workmanship Warranty",
          bullets: betterBullets,
        },
        {
          level: "best",
          badge: "BEST · TURNKEY SHOWCASE",
          name: "Emerald® Complete",
          paintSpec: "SW Emerald® Matte + Emerald® Urethane Enamel",
          subtotalPrice: xSubtotal,
          taxAmount: xTax,
          totalPrice: xTotal,
          depositAmount: Math.round(xTotal * depRate),
          laborAmount: xLabor,
          materialAmount: xMat,
          materialRawCost: Math.round(xRawMat),
          grossMarginPct: xGP,
          lowMarginWarning: xSubtotal > 0 && xGP < rates.minGrossMarginPct,
          estimatedDays: xEcon.days,
          helperLaborCost: xEcon.helperCost,
          bossNetProfit: xEcon.netProfit,
          bossDailyNetProfit: xEcon.dailyProfit,
          warranty: "3-Year No-Peel Warranty",
          bullets: bestBullets,
        },
      ],
    };
  }

  // MARK: - Trilingual Offline VoiceScopeParser (EN · ES · ZH)

  const EN_ES_NUMS = [
    ["twenty-four", "24"], ["twenty four", "24"], ["twenty-two", "22"], ["twenty two", "22"], ["veinticuatro", "24"],
    ["veintidós", "22"], ["veintidos", "22"], ["diecisiete", "17"], ["dieciocho", "18"], ["diecinueve", "19"],
    ["dieciséis", "16"], ["dieciseis", "16"], ["seventeen", "17"], ["nineteen", "19"], ["thirteen", "13"],
    ["fourteen", "14"], ["eighteen", "18"], ["cincuenta", "50"], ["cuarenta", "40"], ["fifteen", "15"],
    ["sixteen", "16"], ["catorce", "14"], ["treinta", "30"], ["twelve", "12"], ["eleven", "11"],
    ["twenty", "20"], ["veinte", "20"], ["quince", "15"], ["cuatro", "4"], ["three", "3"], ["seven", "7"],
    ["eight", "8"], ["trece", "13"], ["cinco", "5"], ["siete", "7"], ["nueve", "9"], ["zero", "0"],
    ["four", "4"], ["five", "5"], ["nine", "9"], ["cero", "0"], ["ocho", "8"], ["diez", "10"],
    ["once", "11"], ["doce", "12"], ["seis", "6"], ["one", "1"], ["two", "2"], ["six", "6"],
    ["ten", "10"], ["uno", "1"], ["una", "1"], ["dos", "2"], ["tres", "3"],
  ];

  const ZH_NUMS = [
    ["五十五", "55"], ["五十", "50"], ["四十五", "45"], ["四十", "40"], ["三十五", "35"], ["三十", "30"],
    ["二十九", "29"], ["二十八", "28"], ["二十七", "27"], ["二十六", "26"], ["二十五", "25"],
    ["二十四", "24"], ["二十三", "23"], ["二十二", "22"], ["二十一", "21"], ["二十", "20"],
    ["十九", "19"], ["十八", "18"], ["十七", "17"], ["十六", "16"], ["十五", "15"],
    ["十四", "14"], ["十三", "13"], ["十二", "12"], ["十一", "11"], ["十", "10"],
    ["九", "9"], ["八", "8"], ["七", "7"], ["六", "6"], ["五", "5"],
    ["四", "4"], ["三", "3"], ["两", "2"], ["二", "2"], ["一", "1"], ["零", "0"],
  ];

  const ROOM_KEYWORDS = [
    // English
    ["living room", "Living Room"], ["family room", "Family Room"], ["great room", "Great Room"],
    ["primary bedroom", "Primary Bedroom"], ["master bedroom", "Master Bedroom"], ["master bed", "Master Bedroom"],
    ["guest bedroom", "Guest Bedroom"], ["bedroom", "Bedroom"], ["kitchen", "Kitchen"],
    ["dining room", "Dining Room"], ["hallway", "Hallway"], ["main hall", "Main Hall"],
    ["foyer", "Foyer & Entry"], ["entryway", "Entryway"], ["office", "Home Office"],
    ["primary bath", "Primary Bath"], ["bathroom", "Bathroom"], ["laundry", "Laundry Room"],
    ["nursery", "Nursery"], ["basement", "Basement"], ["garage", "Garage"],
    // Spanish
    ["sala de estar", "Living Room"], ["sala principal", "Living Room"], ["sala", "Living Room"],
    ["recámara principal", "Master Bedroom"], ["recamara principal", "Master Bedroom"],
    ["cuarto principal", "Master Bedroom"], ["dormitorio principal", "Master Bedroom"],
    ["cuarto de visitas", "Guest Bedroom"], ["recámara de visitas", "Guest Bedroom"], ["recamara de visitas", "Guest Bedroom"],
    ["recámara", "Bedroom"], ["recamara", "Bedroom"], ["dormitorio", "Bedroom"],
    ["habitación", "Bedroom"], ["habitacion", "Bedroom"], ["cuarto", "Bedroom"],
    ["cocina", "Kitchen"], ["comedor", "Dining Room"], ["pasillo", "Hallway"],
    ["entrada", "Foyer & Entry"], ["vestíbulo", "Foyer & Entry"], ["vestibulo", "Foyer & Entry"],
    ["oficina", "Home Office"], ["baño principal", "Primary Bath"], ["baño", "Bathroom"], ["bano", "Bathroom"],
    ["lavandería", "Laundry Room"], ["lavanderia", "Laundry Room"],
    ["sótano", "Basement"], ["sotano", "Basement"], ["garaje", "Garage"], ["cochera", "Garage"],
    // Chinese
    ["客厅", "Living Room"], ["大厅", "Living Room"], ["起居室", "Living Room"],
    ["主卧室", "Master Bedroom"], ["主卧", "Master Bedroom"],
    ["客卧", "Guest Bedroom"], ["次卧", "Guest Bedroom"], ["客房", "Guest Bedroom"],
    ["卧室", "Bedroom"], ["房间", "Bedroom"],
    ["厨房", "Kitchen"], ["餐厅", "Dining Room"], ["饭厅", "Dining Room"],
    ["走廊", "Hallway"], ["过道", "Hallway"], ["玄关", "Foyer & Entry"], ["门厅", "Foyer & Entry"],
    ["书房", "Home Office"], ["办公室", "Home Office"],
    ["主卫", "Primary Bath"], ["卫生间", "Bathroom"], ["浴室", "Bathroom"], ["洗手间", "Bathroom"],
    ["洗衣房", "Laundry Room"], ["儿童房", "Nursery"], ["婴儿房", "Nursery"],
    ["地下室", "Basement"], ["车库", "Garage"],
  ];

  function normalizeTranscript(raw) {
    let s = String(raw || "").toLowerCase();
    s = s
      .replace(/。/g, ".")
      .replace(/；/g, ";")
      .replace(/，/g, ",")
      .replace(/、/g, ",")
      .replace(/％/g, "%")
      .replace(/乘以/g, " x ")
      .replace(/乘/g, " x ");

    for (const [w, d] of EN_ES_NUMS) {
      const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      s = s.replace(new RegExp(`(?<![a-záéíóúñ])${esc}(?![a-záéíóúñ])`, "gi"), d);
    }
    for (const [zh, d] of ZH_NUMS) {
      s = s.split(zh).join(d);
    }
    s = s.replace(/百分之(\d{1,2})/g, "$1%");
    return s;
  }

  function toFeet(val, unit) {
    const u = (unit || "").trim();
    if (u === "米" || u === "m") {
      return Math.round(val * 3.28084 * 2.0) / 2.0;
    }
    return val;
  }

  function fmtDim(v) {
    return Math.round(v) === v ? String(Math.round(v)) : v.toFixed(1);
  }

  function parseVoiceScope(transcript) {
    const lower = normalizeTranscript(transcript);
    const extractedRooms = [];
    const summaryNotes = [];

    const clauses = lower
      .replace(/\.(?!\d)/g, "\n")
      .split(/[;\n]/)
      .map((c) => c.trim())
      .filter(Boolean);

    const dimRe =
      /(\d+(?:\.\d+)?)\s*(米|m\b|'|ft|feet|pies?|英尺|尺)?\s*(?:x|×|by|por)\s*(\d+(?:\.\d+)?)\s*(米|m\b|'|ft|feet|pies?|英尺|尺)?(?:\s*(?:x|×|by|por)\s*(\d+(?:\.\d+)?)\s*(米|m\b|'|ft|feet|pies?|英尺|尺)?)?/g;
    const winRe = /(\d+)\s*(?:windows?|ventanas?|(?:个|扇)?窗(?:户)?)/;
    const noWinRe = /(?:\bno\s+windows?\b|\bsin\s+ventanas?\b|(?:无|没有|没)窗(?:户)?)/;
    const doorRe = /(\d+)\s*(?:doors?|puertas?|(?:扇|个|道)?门)/;
    const noDoorRe = /(?:\bwith\s+no\s+doors?\b|\bsin\s+puertas?\b|(?:无|没有)门)/;
    const heightRe =
      /(?:(?:层高|高度|高|techo\s+de|altura\s+de)\s*(\d+(?:\.\d+)?)\s*(米|m\b|'|ft|foot|feet|pies?|英尺|尺)?|(\d+(?:\.\d+)?)\s*(米|m\b|'|ft|foot|feet|pies?|英尺|尺)\s*(?:high|tall|ceilings?|de\s+alto|alto|高))/;

    let consumedRoomNoDoors = false;

    for (const clause of clauses) {
      const ms = [...clause.matchAll(dimRe)];
      ms.forEach((m, idx) => {
        const rawL = parseFloat(m[1]) || 0;
        const unitL = m[2] || null;
        const rawW = parseFloat(m[3]) || 0;
        const unitW = m[4] || unitL;
        const L = toFeet(rawL, unitL || unitW);
        const W = toFeet(rawW, unitW || unitL);
        if (!(L >= 3 && W >= 3 && L <= 120 && W <= 120)) return;

        const prevEnd = idx > 0 ? ms[idx - 1].index + ms[idx - 1][0].length : 0;
        const nextStart = idx + 1 < ms.length ? ms[idx + 1].index : clause.length;
        const prefixSlice = clause.slice(prevEnd, m.index);
        const fullLocal = clause.slice(prevEnd, nextStart);
        let roomAttrsSlice = clause.slice(m.index + m[0].length, nextStart);

        if (idx + 1 < ms.length) {
          let cut = roomAttrsSlice.length;
          for (const [pat] of ROOM_KEYWORDS) {
            const p = roomAttrsSlice.indexOf(pat);
            if (p !== -1 && p < cut) cut = p;
          }
          roomAttrsSlice = roomAttrsSlice.slice(0, cut);
        }

        let best = null;
        for (const [pat, title] of ROOM_KEYWORDS) {
          const p = prefixSlice.lastIndexOf(pat);
          if (p !== -1) {
            const endPos = p + pat.length;
            if (!best || endPos > best.endPos || (endPos === best.endPos && pat.length > best.len)) {
              best = { startPos: p, endPos, len: pat.length, title };
            }
          }
        }

        const matchedName = best
          ? best.title
          : ROOM_KEYWORDS.find(([pat]) => roomAttrsSlice.includes(pat))?.[1] ||
            (ms.length === 1 ? ROOM_KEYWORDS.find(([pat]) => fullLocal.includes(pat))?.[1] : null) ||
            `Room ${extractedRooms.length + 1}`;

        const ownPrefix = best ? prefixSlice.slice(best.startPos) : idx === 0 ? prefixSlice : "";
        const attrScope = ownPrefix + " " + roomAttrsSlice;

        let H = 9.0;
        if (m[5]) {
          const conv = toFeet(parseFloat(m[5]) || 0, m[6] || unitW || unitL);
          if (conv >= 6 && conv <= 24) H = conv;
        } else {
          const hm = attrScope.match(heightRe);
          if (hm) {
            const val = parseFloat(hm[1] || hm[3] || "0");
            const conv = toFeet(val, hm[2] || hm[4] || null);
            if (conv >= 6 && conv <= 24) H = conv;
          }
        }

        const wm = attrScope.match(winRe);
        const win = wm ? parseInt(wm[1], 10) : noWinRe.test(attrScope) ? 0 : 1;

        const dm = attrScope.match(doorRe);
        let door = 1;
        if (dm) {
          door = parseInt(dm[1], 10);
        } else if (noDoorRe.test(roomAttrsSlice)) {
          door = 0;
          consumedRoomNoDoors = true;
        }

        const vaulted = /vaulted|cathedral|bóveda|abovedado|catedral|techo alto|挑高|斜顶|拱顶/.test(attrScope);
        const dark = /dark color|deep color|3 coat|navy|charcoal|color oscuro|oscuro|3 capas|azul marino|深色|3遍|深蓝|墨绿/.test(attrScope);

        extractedRooms.push({
          id: "vr-" + Date.now() + "-" + extractedRooms.length,
          name: matchedName,
          L,
          W,
          H,
          win,
          door,
          vaulted,
          dark,
          lidar: false,
        });
        summaryNotes.push(`Added ${matchedName} (${fmtDim(L)}'×${fmtDim(W)}'×${fmtDim(H)}', ${win}w/${door}d)`);
      });
    }

    const segs = lower
      .replace(/\.(?!\d)/g, "|")
      .replace(/(?:\b(?:but|however|except|pero|sin embargo)\b|但是|不过|但|除了)/g, "|")
      .split(/[;,\n|]/)
      .map((s) => s.trim())
      .filter(Boolean);

    let includeCeilings = null;
    let includeBaseboards = null;
    let includeDoors = null;

    const negRe = "(?:\\b(?:no|drop|skip|without|exclude|sin|quitar|omitir|excluir)\\b|不要|去掉|取消|不含|不刷|跳过|免去|不算)";
    const posRe = "(?:\\b(?:include|add|with|paint|incluir|con|agregar|pintar)\\b|包含|加上|保留|需要|要刷|刷)";
    const explicitDoorOffRe = "(?:\\b(?:drop|skip|without|exclude|sin|quitar|omitir)\\b|不要|去掉|取消|不含|不刷|跳过)";

    const ceilOff = new RegExp(`${negRe}[^|]{0,36}(?:\\bceilings?\\b|\\btechos?\\b|吊顶|天花板|顶棚)`);
    const ceilOn = new RegExp(`${posRe}[^|]{0,36}(?:\\bceilings?\\b|\\btechos?\\b|吊顶|天花板|顶棚)`);
    const trimOff = new RegExp(`${negRe}[^|]{0,36}(?:\\b(?:baseboards?|trim|zócalos?|zocalos?|rodapiés?|rodapies?|molduras?)\\b|踢脚线|地脚线|腰线)`);
    const trimOn = new RegExp(`${posRe}[^|]{0,36}(?:\\b(?:baseboards?|trim|zócalos?|zocalos?|rodapiés?|rodapies?|molduras?)\\b|踢脚线|地脚线|腰线)`);
    const doorOff = new RegExp(`${explicitDoorOffRe}[^|]{0,36}(?:\\b(?:doors?|puertas?)\\b|室内门|门套|门)`);
    const doorOn = new RegExp(`${posRe}[^|]{0,36}(?:\\b(?:doors?|puertas?)\\b|室内门|门套|刷门)`);

    for (const seg of segs) {
      if (ceilOff.test(seg)) includeCeilings = false;
      else if (ceilOn.test(seg)) includeCeilings = true;

      if (trimOff.test(seg)) includeBaseboards = false;
      else if (trimOn.test(seg)) includeBaseboards = true;

      if (doorOff.test(seg) || (!consumedRoomNoDoors && /\bno\b[^|]{0,24}\b(?:doors?|puertas?)\b/.test(seg))) includeDoors = false;
      else if (doorOn.test(seg)) includeDoors = true;
    }

    if (includeCeilings !== null) summaryNotes.push(`Toggled Ceilings ${includeCeilings ? "ON" : "OFF"}`);
    if (includeBaseboards !== null) summaryNotes.push(`Toggled Baseboards ${includeBaseboards ? "ON" : "OFF"}`);
    if (includeDoors !== null) summaryNotes.push(`Toggled Doors ${includeDoors ? "ON" : "OFF"}`);

    let depositPct = null;
    const depPatterns = [
      /(\d{1,2})\s*%?\s*(?:percent\s*|por\s+ciento\s*)?(?:de\s*)?(?:deposit|depósito|deposito|anticipo|定金|首付)/,
      /(?:deposit|depósito|deposito|anticipo|定金|首付)\s*(?:of\s*|del?\s*|为\s*)?(\d{1,2})\s*%?/,
    ];
    for (const re of depPatterns) {
      const dm = lower.match(re);
      if (dm) {
        const v = parseFloat(dm[1]);
        if (v >= 10 && v <= 60) {
          depositPct = v;
          summaryNotes.push(`Set deposit to ${Math.round(v)}%`);
          break;
        }
      }
    }

    const addedExclusions = [];
    if (/wallpaper|papel tapiz|墙纸|壁纸/.test(lower)) addedExclusions.push("Wallpaper removal or adhesive stripping");
    if (/lead|1978|plomo|含铅|铅漆/.test(lower)) addedExclusions.push("Pre-1978 EPA RRP lead-paint testing & remediation");
    if (/popcorn|palomitas|爆米花顶/.test(lower)) addedExclusions.push("Popcorn ceiling scraping or asbestos testing");
    if (/furniture|muebles|家具|钢琴/.test(lower)) addedExclusions.push("Moving heavy furniture, pianos, or electronics");

    return {
      extractedRooms,
      includeCeilings,
      includeBaseboards,
      includeDoors,
      depositPct,
      addedExclusions,
      summaryNotes,
    };
  }

  return {
    STANDARD_EXCLUSIONS,
    DEFAULT_RATES,
    makeSampleProject,
    roundHalfEven,
    roundToTen,
    roomMetrics,
    calculate,
    normalizeTranscript,
    parseVoiceScope,
  };
});
