(function () {
  "use strict";

  const E = window.TruckBidEngine;
  const QR = window.TruckBidQR;
  const I18N = window.TruckBidI18N;
  const STORAGE_KEY = "truckbid_web_studio_v2";

  // State
  let state = loadState();
  let activeId = state.projects[0]?.id || null;
  let activeStep = 1;
  let filterMode = "all";
  let searchQuery = "";
  let dictationLang = state.lang === "zh" ? "zh-CN" : "en-US";
  let speechRec = null;
  let isRecording = false;
  let lastVoiceNotes = [];

  const VOICE_SAMPLES = {
    "en-US": [
      { label: "Sample: +Guest Bed", text: "Add guest bedroom 14 by 12, 9ft ceiling, 2 windows, 1 door. Drop ceilings but include baseboards." },
      { label: "Sample: Vaulted Navy", text: "Great room 20 by 16 vaulted navy accent wall, 4 windows. Exclude wallpaper removal. 40% deposit." },
      { label: "Sample: Two Rooms", text: "Office 12 by 10 with 1 window and hallway 18 by 5 with no windows 4 doors." },
    ],
    "es-US": [
      { label: "ES: +Cuarto Visitas", text: "Cuarto de visitas 14 por 12 con techo de 9 pies, 2 ventanas y 1 puerta. Sin techos pero incluir zócalos." },
      { label: "ES: Sala + Cocina", text: "Sala 18 por 15 con 3 ventanas y cocina 12 por 10 con 1 ventana. Depósito del 40%. Excluir papel tapiz." },
      { label: "ES: Techo Bóveda", text: "Recámara principal 16 por 14 techo abovedado color oscuro 2 ventanas. Quitar puertas." },
    ],
    "zh-CN": [
      { label: "中文：加客卧+去吊顶", text: "加一个客卧14乘12，层高9尺，2个窗户，1扇门。去掉吊顶但是保留踢脚线。" },
      { label: "中文：米制自动换英尺", text: "客厅5米乘4米，3个窗户，深色挑高顶。定金40%，不含撕墙纸。" },
      { label: "中文：一句说两间房", text: "书房12乘10带1个窗户，和走廊18乘5没有窗户4扇门。" },
    ],
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          return {
            lang: parsed.lang === "zh" ? "zh" : "en",
            rates: Object.assign({}, E.DEFAULT_RATES, parsed.rates || {}),
            projects: parsed.projects,
          };
        }
      }
    } catch {}
    return {
      lang: "en",
      rates: Object.assign({}, E.DEFAULT_RATES),
      projects: [E.makeSampleProject()],
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }

  function activeProject() {
    let p = state.projects.find((x) => x.id === activeId);
    if (!p && state.projects.length) {
      p = state.projects[0];
      activeId = p.id;
    }
    return p;
  }

  function t(key) {
    return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
  }

  function fmtMoney(n) {
    return "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
  }

  function fmtDateUS(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._tid);
    showToast._tid = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // Generate an authentic offline SVG data URL for "Add Sample Prep Photo" demo button
  function makeSamplePrepPhotoDataUrl() {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 420;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ece9df";
    ctx.fillRect(0, 0, 640, 420);
    // Drywall ceiling texture & subtle water stain ring
    ctx.fillStyle = "#e0d8c8";
    ctx.fillRect(0, 0, 640, 220);
    ctx.strokeStyle = "#b08968";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.ellipse(320, 130, 110, 52, 0.1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(176, 137, 104, 0.22)";
    ctx.fill();
    // Hairline crack line
    ctx.strokeStyle = "#4b5563";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(180, 270);
    ctx.lineTo(255, 295);
    ctx.lineTo(310, 325);
    ctx.lineTo(410, 340);
    ctx.stroke();
    // Annotation badge
    ctx.fillStyle = "#1b4d3e";
    ctx.fillRect(22, 22, 275, 36);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px -apple-system, sans-serif";
    ctx.fillText("EXISTING CONDITION · PREP NOTE", 34, 46);
    return c.toDataURL("image/jpeg", 0.82);
  }

  function compressImageFile(file, maxSide, cb) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        cb(canvas.toDataURL("image/jpeg", 0.8));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  // Apply bilingual UI strings
  function applyI18N() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (k) el.textContent = t(k);
    });
    document.getElementById("lang-toggle-btn").textContent = state.lang === "zh" ? "🌐 EN" : "🌐 中文";
    document.getElementById("search-quotes").placeholder = t("searchPlaceholder");
    document.getElementById("custom-addon-title").placeholder = t("customItemPh");
    document.getElementById("sig-name").placeholder = t("sigNamePh");
    document.getElementById("voice-text").placeholder = t("voicePlaceholder");
    document.getElementById("rt-qr").placeholder = t("qrLinkPh");
    document.getElementById("mic-btn").textContent = isRecording ? t("micStop") : t("micStart");
    document.querySelectorAll("[data-dlang]").forEach((b) => b.classList.toggle("active", b.dataset.dlang === dictationLang));
  }

  // Render Sidebar Pipeline & Filtered Quote List
  function renderSidebar() {
    let pipeline = 0;
    let signedCnt = 0;
    state.projects.forEach((p) => {
      const c = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
      const tier = c.tiers.find((x) => x.level === p.selectedTier) || c.tiers[1];
      pipeline += tier.totalPrice;
      if ((p.signatureStrokes && p.signatureStrokes.length > 0) || p.signedAt) signedCnt++;
    });

    document.getElementById("kpi-pipeline").textContent = fmtMoney(pipeline);
    document.getElementById("kpi-count").textContent = String(state.projects.length);
    document.getElementById("kpi-signed").textContent = String(signedCnt);

    const q = searchQuery.trim().toLowerCase();
    const list = state.projects.filter((p) => {
      const isSigned = (p.signatureStrokes && p.signatureStrokes.length > 0) || !!p.signedAt;
      if (filterMode === "open" && isSigned) return false;
      if (filterMode === "signed" && !isSigned) return false;
      if (q && !`${p.clientName} ${p.propertyAddress} ${p.quoteNumber}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const host = document.getElementById("quote-list");
    if (!list.length) {
      host.innerHTML = `<div style="text-align:center;padding:18px 8px;color:var(--sub);font-size:12.5px;font-weight:600;">${esc(t("noMatching"))}</div>`;
      return;
    }

    host.innerHTML = list
      .map((p) => {
        const c = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
        const tier = c.tiers.find((x) => x.level === p.selectedTier) || c.tiers[1];
        const isSigned = (p.signatureStrokes && p.signatureStrokes.length > 0) || !!p.signedAt;
        const rev = (p.revisions && p.revisions.length ? p.revisions[p.revisions.length - 1].version : 1);
        return `
          <div class="quote-card ${p.id === activeId ? "active" : ""}" data-select="${esc(p.id)}">
            <div class="quote-card-top">
              <div class="quote-client">${esc(p.clientName)}</div>
              <div style="display:flex;align-items:center;gap:5px;">
                <span class="quote-price">${fmtMoney(tier.totalPrice)}</span>
                <button type="button" class="icon-btn dup" data-dup="${esc(p.id)}" title="Duplicate">&#x2398;</button>
                <button type="button" class="icon-btn del" data-del="${esc(p.id)}" title="Delete">&times;</button>
              </div>
            </div>
            <div class="quote-addr">${esc(p.propertyAddress)}</div>
            <div class="quote-meta">
              <div style="display:flex;gap:4px;flex-wrap:wrap;">
                <span class="badge">${p.rooms.length} ${esc(t("rmUnit"))} · ${c.totals.netWallSqFt.toLocaleString()} sf</span>
                <span class="badge forest">Rev v${rev}</span>
                ${isSigned ? `<span class="badge signed">${esc(t("signedBadge"))}</span>` : tier.lowMarginWarning ? `<span class="badge warn">${esc(t("lowGpTag"))}</span>` : ""}
              </div>
              <span style="font-size:10.5px;color:var(--sub);font-weight:700;">${c.totals.wallGallons} ${esc(t("galWallUnit"))}</span>
            </div>
          </div>`;
      })
      .join("");

    host.querySelectorAll("[data-select]").forEach((card) => {
      card.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-dup]") || ev.target.closest("[data-del]")) return;
        activeId = card.dataset.select;
        lastVoiceNotes = [];
        renderAll();
      });
    });
    host.querySelectorAll("[data-dup]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        duplicateProject(btn.dataset.dup);
      });
    });
    host.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteProject(btn.dataset.del);
      });
    });
  }

  function renderEditor() {
    const p = activeProject();
    if (!p) return;
    const calc = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);

    // Step 1 fields
    document.getElementById("ed-client").value = p.clientName || "";
    document.getElementById("ed-phone").value = p.clientPhone || "";
    document.getElementById("ed-addr").value = p.propertyAddress || "";
    document.getElementById("ed-days").value = p.estDaysLabel || "";

    document.getElementById("st-wall").textContent = calc.totals.netWallSqFt.toLocaleString();
    document.getElementById("st-ceil").textContent = calc.totals.ceilingSqFt.toLocaleString();
    document.getElementById("st-trim").textContent = calc.totals.baseboardLf.toLocaleString();
    document.getElementById("st-gal").textContent = `${calc.totals.wallGallons}/${calc.totals.ceilingGallons}/${calc.totals.trimGallons}`;
    document.getElementById("rooms-count-lbl").textContent = `${t("roomsHdr")} (${p.rooms.length})`;

    const roomsHost = document.getElementById("rooms-editor");
    if (!p.rooms.length) {
      roomsHost.innerHTML = `<div style="text-align:center;padding:16px;color:var(--sub);font-size:12.5px;">${esc(t("noRoomsEmpty"))}</div>`;
    } else {
      roomsHost.innerHTML = p.rooms
        .map((r, i) => {
          const m = E.roomMetrics(r);
          return `
            <div class="room-card">
              <div class="room-head">
                <input type="text" value="${esc(r.name)}" data-ri="${i}" data-rk="name" />
                ${r.lidar ? `<span class="badge forest">LiDAR</span>` : ""}
                <button type="button" class="icon-btn del" data-rdel="${i}" title="Remove room">&times;</button>
              </div>
              <div class="room-dims">
                <label>${esc(t("dimL"))}<input type="number" step="0.5" min="1" value="${r.L}" data-ri="${i}" data-rk="L" /></label>
                <label>${esc(t("dimW"))}<input type="number" step="0.5" min="1" value="${r.W}" data-ri="${i}" data-rk="W" /></label>
                <label>${esc(t("dimH"))}<input type="number" step="0.5" min="6" value="${r.H}" data-ri="${i}" data-rk="H" /></label>
                <label>${esc(t("dimWin"))}<input type="number" min="0" value="${r.win}" data-ri="${i}" data-rk="win" /></label>
                <label>${esc(t("dimDoor"))}<input type="number" min="0" value="${r.door}" data-ri="${i}" data-rk="door" /></label>
              </div>
              <div class="room-foot">
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <label class="chk-pill"><input type="checkbox" data-ri="${i}" data-rk="vaulted" ${r.vaulted ? "checked" : ""} /> ${esc(t("vaultedLbl"))}</label>
                  <label class="chk-pill"><input type="checkbox" data-ri="${i}" data-rk="dark" ${r.dark ? "checked" : ""} /> ${esc(t("darkLbl"))}</label>
                </div>
                <strong style="font-size:12px;color:var(--forest);">${Math.round(m.netWall)} ${esc(t("netSfUnit"))}</strong>
              </div>
            </div>`;
        })
        .join("");
    }

    roomsHost.querySelectorAll("[data-ri]").forEach((inp) => {
      const evName = inp.type === "checkbox" ? "change" : "input";
      inp.addEventListener(evName, (e) => {
        const idx = +e.target.dataset.ri;
        const k = e.target.dataset.rk;
        if (e.target.type === "checkbox") p.rooms[idx][k] = e.target.checked;
        else p.rooms[idx][k] = k === "name" ? e.target.value : Math.max(0, parseFloat(e.target.value) || 0);
        p.updatedAt = new Date().toISOString();
        saveState();
        renderSidebar();
        renderLiveStatsAndPreview();
      });
    });
    roomsHost.querySelectorAll("[data-rdel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        p.rooms.splice(+btn.dataset.rdel, 1);
        p.updatedAt = new Date().toISOString();
        saveState();
        renderAll();
      });
    });

    // Step 2: Voice samples + Toggles + Revisions + Extras + Photos + Exclusions
    document.getElementById("voice-text").value = p.voiceTranscript || "";
    const samplesHost = document.getElementById("voice-samples");
    samplesHost.innerHTML = (VOICE_SAMPLES[dictationLang] || VOICE_SAMPLES["en-US"])
      .map((s, idx) => `<button type="button" class="pill-btn" data-vsample="${idx}">${esc(s.label)}</button>`)
      .join("");
    samplesHost.querySelectorAll("[data-vsample]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = VOICE_SAMPLES[dictationLang][+b.dataset.vsample];
        p.voiceTranscript = item.text;
        document.getElementById("voice-text").value = item.text;
        applyVoiceScope();
      });
    });

    document.getElementById("voice-notes").innerHTML = lastVoiceNotes.map((n) => `<div>✓ ${esc(n)}</div>`).join("");

    document.getElementById("tg-ceil").checked = !!p.scope.includeCeilings;
    document.getElementById("tg-trim").checked = !!p.scope.includeBaseboards;
    document.getElementById("tg-doors").checked = !!p.scope.includeDoorsInBest;
    const nextV = (p.revisions?.length ? p.revisions[p.revisions.length - 1].version : 1) + 1;
    document.getElementById("log-rev-btn").textContent = `${t("logRevBtn")} (Rev v${nextV})`;

    const revHost = document.getElementById("rev-history");
    revHost.innerHTML = (p.revisions || [])
      .slice()
      .reverse()
      .map(
        (rv) =>
          `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid #eef0ec;"><span><strong style="color:var(--forest);">Rev v${rv.version}</strong> ${esc(rv.summary)}</span><strong>${rv.betterPrice ? fmtMoney(rv.betterPrice) : ""}</strong></div>`
      )
      .join("");

    // Extras
    const exSum = calc.totals.extrasTotal;
    document.getElementById("extras-sum-badge").textContent = exSum > 0 ? `+${fmtMoney(exSum)}` : "";
    const exHost = document.getElementById("extras-list");
    exHost.innerHTML = (p.extraItems || [])
      .map(
        (ex, i) => `
        <div class="extra-row ${ex.isIncluded === false ? "off" : ""}">
          <label style="display:flex;align-items:center;gap:7px;cursor:pointer;flex:1;">
            <input type="checkbox" data-exchk="${i}" ${ex.isIncluded !== false ? "checked" : ""} style="width:16px;height:16px;accent-color:var(--forest);" />
            <strong>${esc(ex.title)}</strong>
          </label>
          <span style="font-weight:800;color:var(--forest);">${fmtMoney(ex.amount)}</span>
          <button type="button" class="icon-btn del" data-exdel="${i}">&times;</button>
        </div>`
      )
      .join("");
    exHost.querySelectorAll("[data-exchk]").forEach((chk) => {
      chk.addEventListener("change", () => {
        p.extraItems[+chk.dataset.exchk].isIncluded = chk.checked;
        saveState();
        renderAll();
      });
    });
    exHost.querySelectorAll("[data-exdel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        p.extraItems.splice(+btn.dataset.exdel, 1);
        saveState();
        renderAll();
      });
    });

    // Photos
    const phHost = document.getElementById("photo-list");
    phHost.innerHTML = (p.photoNotes || [])
      .map(
        (ph, i) => `
        <div class="photo-row">
          <img src="${ph.dataUrl}" alt="Site condition" />
          <input type="text" value="${esc(ph.caption)}" data-phcap="${i}" placeholder="${esc(t("photoCapPh"))}" />
          <button type="button" class="icon-btn del" data-phdel="${i}">&times;</button>
        </div>`
      )
      .join("");
    phHost.querySelectorAll("[data-phcap]").forEach((inp) => {
      inp.addEventListener("input", () => {
        p.photoNotes[+inp.dataset.phcap].caption = inp.value;
        saveState();
        renderDocumentPreview();
      });
    });
    phHost.querySelectorAll("[data-phdel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        p.photoNotes.splice(+btn.dataset.phdel, 1);
        saveState();
        renderAll();
      });
    });

    // Exclusions (localized display in Chinese UI, clean US English legal clause saved to PDF)
    const EXCL_ZH_MAP = {
      "Wallpaper removal or adhesive stripping": "不含旧墙纸撕除或胶痕清理（Wallpaper removal）",
      "Pre-1978 EPA RRP lead-paint testing & remediation": "不含 1978 年前房屋 EPA 含铅漆检测与治理",
      "Moving heavy furniture, pianos, or electronics": "不含搬运重型家具、钢琴或精密电子设备",
      "Popcorn ceiling scraping or asbestos testing": "不含爆米花吊顶铲除或石棉检测",
      "Major drywall structural replacement or water damage repair": "不含大面积石膏板结构更换或漏水修复",
      "Closet interiors or garage walls unless explicitly listed": "不含未明确列出的衣帽间内部或车库墙面",
    };
    const exclHost = document.getElementById("excl-list");
    const allExcl = Array.from(new Set([...E.STANDARD_EXCLUSIONS, ...(p.scope.exclusions || [])]));
    exclHost.innerHTML = allExcl
      .map((ex, i) => {
        const checked = (p.scope.exclusions || []).includes(ex);
        const label = state.lang === "zh" ? (EXCL_ZH_MAP[ex] || ex) : ex;
        return `<label class="excl-item"><input type="checkbox" data-excl-idx="${i}" ${checked ? "checked" : ""} /><span>${esc(label)}</span></label>`;
      })
      .join("");
    exclHost.querySelectorAll("[data-excl-idx]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const text = allExcl[+chk.dataset.exclIdx];
        if (chk.checked) {
          if (!p.scope.exclusions.includes(text)) p.scope.exclusions.push(text);
        } else {
          p.scope.exclusions = p.scope.exclusions.filter((x) => x !== text);
        }
        saveState();
        renderDocumentPreview();
      });
    });

    // Step 3: DocMode, Invoice Balance, Tier Cards, Signature, PO
    document.querySelectorAll("[data-docmode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.docmode === (p.documentMode || "proposal"));
    });

    const selTier = calc.tiers.find((x) => x.level === p.selectedTier) || calc.tiers[1];
    const isInv = p.documentMode === "invoice";
    document.getElementById("invoice-balance-panel").style.display = isInv ? "block" : "none";
    document.getElementById("inv-total").textContent = fmtMoney(selTier.totalPrice);
    document.getElementById("inv-dep-lbl").textContent = `${t("depositPaidLbl")} (-${fmtMoney(selTier.depositAmount)})`;
    document.getElementById("tg-dep-paid").checked = !!p.depositPaid;
    const bal = Math.max(0, selTier.totalPrice - (p.depositPaid ? selTier.depositAmount : 0));
    document.getElementById("inv-balance").textContent = fmtMoney(bal);

    // Boss Daily Net Profit Private Card
    document.getElementById("boss-daily-val").textContent = `${fmtMoney(selTier.bossDailyNetProfit)}/d`;
    const dStr = selTier.estimatedDays.toFixed(1);
    document.getElementById("boss-days-lbl").textContent =
      state.lang === "zh"
        ? `预计 ${dStr} 天 · ${state.rates.crewSize} 人班组`
        : `Est. ${dStr} days · ${state.rates.crewSize}-person crew`;
    document.getElementById("boss-breakdown-lbl").textContent =
      state.lang === "zh"
        ? `油漆 -${fmtMoney(selTier.materialRawCost)} · 小工 -${fmtMoney(selTier.helperLaborCost)} · 总净赚 ${fmtMoney(selTier.bossNetProfit)}`
        : `Paint -${fmtMoney(selTier.materialRawCost)} · Helper -${fmtMoney(selTier.helperLaborCost)} · Net ${fmtMoney(selTier.bossNetProfit)}`;

    const previewBtnTxt = isInv ? t("previewInvoiceBtn") : t("previewPDFBtn");
    document.getElementById("main-preview-btn").textContent = previewBtnTxt;
    document.getElementById("top-preview-btn").textContent = isInv ? t("topInvoiceBtn") : t("topPreviewBtn");

    const TIER_ZH_BADGE = { good: "标准档 · 基础翻新", better: "推荐档 · 最受欢迎", best: "旗舰档 · 全包精装" };
    const TIER_ZH_NAME = { good: "墙面基础翻新", better: "全屋精刷方案", best: "旗舰级全包翻新" };
    const tpHost = document.getElementById("tier-picker-cards");
    tpHost.innerHTML = calc.tiers
      .map((tier) => {
        const sel = tier.level === p.selectedTier;
        const badgeTxt = state.lang === "zh" ? (TIER_ZH_BADGE[tier.level] || tier.badge) : tier.badge;
        const nameTxt = state.lang === "zh" ? (TIER_ZH_NAME[tier.level] || tier.name) : tier.name;
        return `
          <div class="quote-card ${sel ? "active" : ""}" data-pick-tier="${tier.level}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="badge ${sel ? "forest" : ""}">${esc(badgeTxt)}</span>
                <span class="gp-pill ${tier.lowMarginWarning ? "low" : ""}">${tier.lowMarginWarning ? esc(t("lowGpTag")) + " " : esc(t("gpPrefix"))}${tier.grossMarginPct.toFixed(1)}%</span>
              </div>
              <strong style="font-size:20px;color:${sel ? "var(--forest)" : "var(--ink)"};">${fmtMoney(tier.totalPrice)}</strong>
            </div>
            <div style="font-size:13px;font-weight:800;margin-bottom:3px;">${esc(nameTxt)} · ${esc(tier.paintSpec)}</div>
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--sub);">
              <span>${esc(t("laborWord"))} ${fmtMoney(tier.laborAmount)} · ${esc(t("matWord"))} ${fmtMoney(tier.materialAmount)}</span>
              <strong style="color:var(--forest);">${Math.round(state.rates.depositPct)}% ${esc(t("depositWord"))} ${fmtMoney(tier.depositAmount)}</strong>
            </div>
          </div>`;
      })
      .join("");
    tpHost.querySelectorAll("[data-pick-tier]").forEach((c) => {
      c.addEventListener("click", () => {
        p.selectedTier = c.dataset.pickTier;
        saveState();
        renderAll();
      });
    });

    // Signature pad
    document.getElementById("sig-name").value = p.signedByName || "";
    redrawSignatureCanvas();

    // Paint Store PO Summary
    const wallLine = `${calc.totals.wallGallons} gal Wall (${selTier.paintSpec})`;
    const ceilLine = p.selectedTier !== "good" && calc.totals.ceilingGallons > 0 ? ` · ${calc.totals.ceilingGallons} gal Flat Ceiling` : "";
    const trimLine = p.selectedTier !== "good" && calc.totals.trimGallons > 0 ? ` · ${calc.totals.trimGallons} gal Trim Enamel` : "";
    const doorLine = p.selectedTier === "best" && calc.totals.doorGallons > 0 ? ` · ${calc.totals.doorGallons} gal Door Urethane` : "";
    const poText = `PO ${p.quoteNumber} (${p.clientName}): ${wallLine}${ceilLine}${trimLine}${doorLine} · Est. Raw Material Cost: ${fmtMoney(selTier.materialRawCost)}`;
    document.getElementById("po-summary-box").textContent = poText;
    document.getElementById("po-summary-box").dataset.po = poText;
  }

  function renderLiveStatsAndPreview() {
    const p = activeProject();
    if (!p) return;
    const calc = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
    document.getElementById("st-wall").textContent = calc.totals.netWallSqFt.toLocaleString();
    document.getElementById("st-ceil").textContent = calc.totals.ceilingSqFt.toLocaleString();
    document.getElementById("st-trim").textContent = calc.totals.baseboardLf.toLocaleString();
    document.getElementById("st-gal").textContent = `${calc.totals.wallGallons}/${calc.totals.ceilingGallons}/${calc.totals.trimGallons}`;
    renderDocumentPreview();
  }

  function strokesToSVG(strokes) {
    if (!strokes || !strokes.length) return "";
    const paths = strokes
      .filter((st) => st.length >= 2)
      .map((st) => {
        const d = st
          .map((pt, i) => `${i === 0 ? "M" : "L"}${(pt.x * 220).toFixed(1)},${(pt.y * 42).toFixed(1)}`)
          .join(" ");
        return `<path d="${d}" fill="none" stroke="#161b19" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
      })
      .join("");
    return `<svg viewBox="0 0 220 42" style="width:100%;height:34px;display:block;">${paths}</svg>`;
  }

  // Render Right-Side Client-Ready US-Letter Proposal or Final Invoice (+ Auto Page 2 Photo Appendix)
  function renderDocumentPreview() {
    const p = activeProject();
    if (!p) return;
    const calc = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
    const r = state.rates;
    const revNum = p.revisions?.length ? p.revisions[p.revisions.length - 1].version : 1;
    const qrSvg = r.paymentLinkOrHandle ? QR.toSVG(r.paymentLinkOrHandle, 76) : "";
    const logoHtml = r.companyLogoDataUrl ? `<img class="doc-logo" src="${r.companyLogoDataUrl}" alt="Logo" />` : "";

    const pageCount = 1 + (p.photoNotes && p.photoNotes.length ? Math.ceil(p.photoNotes.length / 4) : 0);
    const modeLabel = p.documentMode === "invoice" ? t("liveDocInvoice") : t("liveDocProposal");
    const pageTag = state.lang === "zh" ? `美标信纸 · 共 ${pageCount} 页` : `US-LETTER (${pageCount} ${pageCount > 1 ? "PAGES" : "PAGE"})`;
    document.getElementById("live-doc-status").textContent = `${modeLabel} · ${pageTag}`;
    const topBtn = document.getElementById("top-preview-btn");
    if (topBtn) topBtn.textContent = p.documentMode === "invoice" ? t("topInvoiceBtn") : t("topPreviewBtn");

    let page1Html = "";
    if (p.documentMode === "invoice") {
      const invNo = (p.quoteNumber || "EST-2026-1042").replace("EST-", "INV-");
      const tier = calc.tiers.find((x) => x.level === p.selectedTier) || calc.tiers[1];
      const credit = p.depositPaid ? tier.depositAmount : 0;
      const balanceDue = Math.max(0, tier.totalPrice - credit);
      const roomRows = calc.perRoom
        .map(
          (rm) => `<tr><td><strong>${esc(rm.name)}</strong></td><td>${Math.round(rm.netWall)} sf wall · ${Math.round(rm.ceiling)} sf ceil · ${Math.round(rm.baseboard)} lf trim</td><td class="num" style="color:var(--forest);font-weight:800;">Included</td></tr>`
        )
        .join("");
      const extraRows = (p.extraItems || [])
        .filter((x) => x.isIncluded !== false)
        .map((ex) => `<tr><td><strong>Add-On: ${esc(ex.title)}</strong></td><td>Approved flat-rate add-on</td><td class="num"><strong>${fmtMoney(ex.amount)}</strong></td></tr>`)
        .join("");

      page1Html = `
        <div class="doc-page">
          <div class="doc-hdr">
            <div class="doc-co-wrap">
              ${logoHtml}
              <div>
                <div class="doc-co">${esc(r.companyName).toUpperCase()}</div>
                <div class="doc-co-sub">${esc(r.tagline)}</div>
                <div class="doc-co-sub">${esc(r.contactLine)}</div>
              </div>
            </div>
            <div class="doc-meta">
              <div class="doc-type">FINAL INVOICE</div>
              <div class="doc-ref">Invoice #: ${esc(invNo)}</div>
              <div class="doc-date">Date: ${fmtDateUS(p.updatedAt)}</div>
            </div>
          </div>

          <div class="doc-client-strip">
            <div><div class="doc-k">Bill To</div><div class="doc-v">${esc(p.clientName)}</div></div>
            <div><div class="doc-k">Project Site</div><div class="doc-v">${esc(p.propertyAddress)}</div></div>
            <div><div class="doc-k">Payment Terms</div><div class="doc-v forest">Due Upon Walkthrough</div></div>
          </div>

          <div class="doc-invoice-banner">
            <div>
              <div style="font-size:8.5px;font-weight:900;color:var(--forest);">APPROVED CONTRACT PACKAGE — ${esc(tier.badge)}</div>
              <div style="font-size:12.5px;font-weight:900;margin:2px 0;">${esc(tier.name)} · ${esc(tier.paintSpec)}</div>
              <div style="font-size:9.5px;color:var(--sub);">Includes ${esc(tier.warranty)} · ${p.rooms.length} rooms (${calc.totals.netWallSqFt.toLocaleString()} net wall sf)</div>
            </div>
            <div style="font-size:24px;font-weight:900;color:var(--forest);font-variant-numeric:tabular-nums;">${fmtMoney(tier.totalPrice)}</div>
          </div>

          <div class="doc-k" style="margin-bottom:5px;">COMPLETED WORK &amp; MEASURED SCOPE</div>
          <table class="doc-table">
            <thead><tr><th>Item / Area</th><th>Specification</th><th class="num">Status</th></tr></thead>
            <tbody>${roomRows}${extraRows}</tbody>
          </table>

          <div class="doc-invoice-totals">
            <div style="display:flex;align-items:center;gap:12px;">
              ${
                qrSvg
                  ? `<div class="doc-qr-box"><div class="qr-frame">${qrSvg}</div><div class="doc-qr-lbl">SCAN TO PAY BALANCE</div></div>
                     <div style="font-size:8.8px;color:var(--sub);word-break:break-all;max-width:170px;">${esc(r.paymentLinkOrHandle)}</div>`
                  : ""
              }
            </div>
            <div class="doc-bal-rows">
              ${
                tier.taxAmount > 0
                  ? `<div class="doc-bal-row"><span>Contract Subtotal</span><strong>${fmtMoney(tier.subtotalPrice)}</strong></div>
                     <div class="doc-bal-row"><span>Sales Tax (${Number(r.salesTaxPct).toFixed(2).replace(/\.?0+$/, "")}%)</span><strong>${fmtMoney(tier.taxAmount)}</strong></div>`
                  : `<div class="doc-bal-row"><span>Approved Contract Total</span><strong>${fmtMoney(tier.totalPrice)}</strong></div>`
              }
              <div class="doc-bal-row"><span>${p.depositPaid ? `Less Deposit Paid (${Math.round(r.depositPct)}%)` : "Deposit Paid"}</span><strong style="color:var(--forest);">${p.depositPaid ? "-" + fmtMoney(credit) : "$0"}</strong></div>
              <div class="doc-bal-row due"><span>BALANCE DUE</span><span class="amt">${fmtMoney(balanceDue)}</span></div>
            </div>
          </div>

          <div class="doc-footer">Thank you for trusting ${esc(r.companyName)}! Final walkthrough satisfaction guaranteed under your ${esc(tier.warranty)}.</div>
          <div class="doc-footer">Generated on-site with TruckBid · Deterministic Contractor Invoicing &amp; Proposal Engine</div>
        </div>`;
    } else {
      const extraTag = calc.totals.extrasTotal > 0 ? ` · Add-Ons +${fmtMoney(calc.totals.extrasTotal)}` : "";
      const activeExtras = (p.extraItems || []).filter((x) => x.isIncluded !== false);
      const roomRows = calc.perRoom
        .map((rm) => {
          const flg = (rm.vaulted ? " (V)" : "") + (rm.dark ? " (3C)" : "");
          return `<tr>
            <td><strong>${esc(rm.name)}${flg}</strong></td>
            <td>${rm.L}' × ${rm.W}' × ${rm.H}'</td>
            <td>${rm.win} win, ${rm.door} door</td>
            <td class="num">${Math.round(rm.netWall)} sf</td>
            <td class="num">${Math.round(rm.ceiling)} sf</td>
            <td class="num">${Math.round(rm.baseboard)} lf</td>
          </tr>`;
        })
        .join("");

      const tiersHtml = calc.tiers
        .map((tier) => {
          const sel = tier.level === p.selectedTier;
          return `
            <div class="doc-tier ${sel ? "selected" : ""}" data-doc-tier="${tier.level}">
              <div>
                <div class="doc-tier-badge">${esc(tier.badge)}</div>
                <div style="text-align:center;margin-bottom:3px;" class="no-print"><span class="gp-pill ${tier.lowMarginWarning ? "low" : ""}">${tier.lowMarginWarning ? "⚠ Low GP " : "GP "}${tier.grossMarginPct.toFixed(1)}%</span></div>
                <div class="doc-tier-name">${esc(tier.name)}</div>
                <div class="doc-tier-price">${fmtMoney(tier.totalPrice)}</div>
                <div class="doc-tier-dep">${tier.taxAmount > 0 ? `Incl. ${fmtMoney(tier.taxAmount)} Tax · ` : ""}${Math.round(r.depositPct)}% Deposit: ${fmtMoney(tier.depositAmount)}</div>
                <div class="doc-tier-spec">${esc(tier.paintSpec)}</div>
                <ul class="doc-tier-ul">${tier.bullets.slice(0, 4).map((b) => `<li>• ${esc(b)}</li>`).join("")}</ul>
              </div>
              <div class="doc-tier-foot">
                ${r.showLaborMaterialSplitOnPDF ? `<div class="doc-tier-split">Labor ${fmtMoney(tier.laborAmount)} · Mat ${fmtMoney(tier.materialAmount)}</div>` : ""}
                <div class="doc-tier-warr">✓ ${esc(tier.warranty)}</div>
              </div>
            </div>`;
        })
        .join("");

      const photoHint = p.photoNotes?.length ? ` See Page 2 for ${p.photoNotes.length} job-site prep &amp; existing-condition photo(s).` : "";

      page1Html = `
        <div class="doc-page">
          <div class="doc-hdr">
            <div class="doc-co-wrap">
              ${logoHtml}
              <div>
                <div class="doc-co">${esc(r.companyName).toUpperCase()}</div>
                <div class="doc-co-sub">${esc(r.tagline)}</div>
                <div class="doc-co-sub">${esc(r.contactLine)}</div>
              </div>
            </div>
            <div class="doc-meta">
              <div class="doc-type">INTERIOR PAINTING PROPOSAL</div>
              <div class="doc-ref">Quote #: ${esc(p.quoteNumber)} (Rev v${revNum})</div>
              <div class="doc-date">Date: ${fmtDateUS(p.updatedAt)}</div>
            </div>
          </div>

          <div class="doc-client-strip">
            <div><div class="doc-k">Prepared For</div><div class="doc-v">${esc(p.clientName)}</div></div>
            <div><div class="doc-k">Property / Site</div><div class="doc-v">${esc(p.propertyAddress)}</div></div>
            <div><div class="doc-k">Schedule / Validity</div><div class="doc-v forest">${esc(p.estDaysLabel)}</div></div>
          </div>

          <div class="doc-takeoff-bar">
            Measured Takeoff (-${calc.totals.totalWindows} win / -${calc.totals.totalDoors} door): Net Walls ${calc.totals.netWallSqFt.toLocaleString()} sf · Ceilings ${calc.totals.ceilingSqFt.toLocaleString()} sf · Trim ${calc.totals.baseboardLf.toLocaleString()} lf · Paint ${calc.totals.wallGallons}g W / ${calc.totals.ceilingGallons}g C / ${calc.totals.trimGallons}g T${extraTag}
          </div>

          <div class="doc-k" style="margin-bottom:4px;">MEASURED ROOM TAKEOFF</div>
          <table class="doc-table">
            <thead><tr><th>Room</th><th>Dimensions</th><th>Openings</th><th class="num">Net Wall</th><th class="num">Ceiling</th><th class="num">Baseboard</th></tr></thead>
            <tbody>${roomRows}</tbody>
          </table>

          <div class="doc-k" style="margin-bottom:5px;">SELECT YOUR OPTION</div>
          <div class="doc-tiers">${tiersHtml}</div>

          ${activeExtras.length ? `<div class="doc-addons">Included Add-Ons (applied to all options): ${activeExtras.map((e) => `${esc(e.title)} (${fmtMoney(e.amount)})`).join("; ")}</div>` : ""}
          <div class="doc-k" style="margin-bottom:2px;">SCOPE EXCLUSIONS &amp; CHANGE-ORDER PROTECTION</div>
          <div class="doc-excl">Exclusions: ${(p.scope.exclusions || []).map(esc).join("; ")}. Scope changes generate a signed Change Order.${photoHint}</div>

          <div class="doc-sign-box">
            <div class="doc-sign-left">
              <div class="doc-sign-hdr">
                <span style="color:var(--forest);">CLIENT APPROVAL &amp; DRIVEWAY E-SIGNATURE</span>
                <span>Selected: ${esc((p.selectedTier || "better").toUpperCase())} OPTION</span>
              </div>
              <div class="doc-sign-grid">
                <div><div class="doc-sign-line">${strokesToSVG(p.signatureStrokes)}</div><div class="doc-sign-sub">Client Signature</div></div>
                <div><div class="doc-sign-line">${esc(p.signedByName)}</div><div class="doc-sign-sub">Printed Name</div></div>
                <div><div class="doc-sign-line">${p.signedAt ? fmtDateUS(p.signedAt) : ""}</div><div class="doc-sign-sub">Date</div></div>
              </div>
            </div>
            ${qrSvg ? `<div class="doc-qr-box"><div class="qr-frame">${qrSvg}</div><div class="doc-qr-lbl">SCAN TO PAY</div></div>` : ""}
          </div>
          <div class="doc-footer">Generated on-site with TruckBid · Deterministic Contractor Takeoff &amp; Proposal Engine</div>
        </div>`;
    }

    // Optional Page 2+: Job-Site Condition Photos Appendix
    let photoPagesHtml = "";
    if (p.photoNotes && p.photoNotes.length) {
      for (let start = 0, pg = 2; start < p.photoNotes.length; start += 4, pg++) {
        const batch = p.photoNotes.slice(start, start + 4);
        photoPagesHtml += `
          <div class="doc-page page-break">
            <div class="doc-hdr">
              <div class="doc-co-wrap">
                ${logoHtml}
                <div>
                  <div class="doc-co">${esc(r.companyName).toUpperCase()}</div>
                  <div class="doc-co-sub">${esc(r.tagline)}</div>
                  <div class="doc-co-sub">${esc(r.contactLine)}</div>
                </div>
              </div>
              <div class="doc-meta">
                <div class="doc-type">JOB-SITE CONDITION PHOTOS</div>
                <div class="doc-ref">${p.documentMode === "invoice" ? `Invoice #: ${esc((p.quoteNumber || "EST-2026-1042").replace("EST-", "INV-"))}` : `Quote #: ${esc(p.quoteNumber)}`} · Page ${pg}</div>
                <div class="doc-date">Date: ${fmtDateUS(p.updatedAt)}</div>
              </div>
            </div>
            <div style="font-size:9.5px;color:var(--sub);margin-bottom:8px;">
              Documented pre-existing surface conditions, substrate repairs, and masking areas noted during walkthrough for ${esc(p.clientName)} (${esc(p.propertyAddress)}).
            </div>
            <div class="doc-photo-grid">
              ${batch
                .map(
                  (ph, idx) => `
                  <div class="doc-photo-card">
                    <img src="${ph.dataUrl}" alt="Condition photo" />
                    <div class="doc-photo-meta">PHOTO #${start + idx + 1} · ${fmtDateUS(ph.createdAt)}</div>
                    <div class="doc-photo-cap">${esc(ph.caption || "Pre-existing surface condition noted on walkthrough.")}</div>
                  </div>`
                )
                .join("")}
            </div>
            <div class="doc-footer">Generated on-site with TruckBid · Page ${pg} — Existing Condition Documentation</div>
          </div>`;
      }
    }

    const root = document.getElementById("print-document-root");
    root.innerHTML = page1Html + photoPagesHtml;
    root.querySelectorAll("[data-doc-tier]").forEach((card) => {
      card.addEventListener("click", () => {
        p.selectedTier = card.dataset.docTier;
        saveState();
        renderAll();
      });
    });

    if (document.getElementById("preview-modal").classList.contains("open")) {
      document.getElementById("modal-doc-clone").innerHTML = root.innerHTML;
    }
  }

  function renderAll() {
    applyI18N();
    renderSidebar();
    renderEditor();
    renderDocumentPreview();
  }

  // Actions
  function createNewBid() {
    const num = 1043 + state.projects.length;
    const now = new Date().toISOString();
    const p = {
      id: "est-" + Date.now(),
      quoteNumber: `EST-2026-${num}`,
      clientName: "New Homeowner",
      clientPhone: "",
      propertyAddress: "Enter Property Address",
      estDaysLabel: "2 Days · Valid 14 Days",
      rooms: [{ id: "r-" + Date.now(), name: "Living Room", L: 16, W: 14, H: 9, win: 2, door: 1, vaulted: false, dark: false, lidar: false }],
      scope: { includeCeilings: true, includeBaseboards: true, includeDoorsInBest: true, exclusions: E.STANDARD_EXCLUSIONS.slice(0, 3), validityDays: 14 },
      extraItems: [],
      photoNotes: [],
      voiceTranscript: "",
      selectedTier: "better",
      documentMode: "proposal",
      depositPaid: false,
      signatureStrokes: [],
      signedByName: "",
      signedAt: null,
      revisions: [{ version: 1, createdAt: now, summary: "Initial Estimate", betterPrice: 0 }],
      createdAt: now,
      updatedAt: now,
    };
    state.projects.unshift(p);
    activeId = p.id;
    lastVoiceNotes = [];
    saveState();
    renderAll();
    showToast(state.lang === "zh" ? "已新建报价单" : "Created new estimate");
  }

  function duplicateProject(id) {
    const src = state.projects.find((x) => x.id === id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    const now = new Date().toISOString();
    copy.id = "est-" + Date.now();
    copy.quoteNumber = `EST-2026-${1043 + state.projects.length}`;
    copy.clientName = `${src.clientName} (Copy)`;
    copy.signatureStrokes = [];
    copy.signedByName = "";
    copy.signedAt = null;
    copy.depositPaid = false;
    copy.documentMode = "proposal";
    copy.revisions = [{ version: 1, createdAt: now, summary: `Duplicated from ${src.quoteNumber}`, betterPrice: 0 }];
    copy.createdAt = now;
    copy.updatedAt = now;
    state.projects.unshift(copy);
    activeId = copy.id;
    saveState();
    renderAll();
    showToast(state.lang === "zh" ? "已复制报价单" : "Duplicated estimate");
  }

  function deleteProject(id) {
    const target = state.projects.find((x) => x.id === id);
    if (!target) return;
    if (!window.confirm(t("confirmDelete"))) return;
    state.projects = state.projects.filter((x) => x.id !== id);
    if (!state.projects.length) {
      state.projects = [E.makeSampleProject()];
    }
    if (activeId === id) activeId = state.projects[0].id;
    saveState();
    renderAll();
    showToast(state.lang === "zh" ? "已删除报价单" : "Estimate deleted");
  }

  function applyVoiceScope() {
    const p = activeProject();
    if (!p) return;
    const raw = document.getElementById("voice-text").value || "";
    p.voiceTranscript = raw;
    const parsed = E.parseVoiceScope(raw);
    if (parsed.extractedRooms.length) p.rooms.push(...parsed.extractedRooms);
    if (parsed.includeCeilings !== null) p.scope.includeCeilings = parsed.includeCeilings;
    if (parsed.includeBaseboards !== null) p.scope.includeBaseboards = parsed.includeBaseboards;
    if (parsed.includeDoors !== null) p.scope.includeDoorsInBest = parsed.includeDoors;
    if (parsed.depositPct !== null) state.rates.depositPct = parsed.depositPct;
    parsed.addedExclusions.forEach((ex) => {
      if (!p.scope.exclusions.includes(ex)) p.scope.exclusions.push(ex);
    });
    lastVoiceNotes = parsed.summaryNotes.length
      ? parsed.summaryNotes
      : ["No room dimensions detected—try 'Bedroom 14 by 12, 2 windows, drop ceilings' or '客厅5米乘4米'."];
    logRevision(p, "Applied offline voice scope");
    saveState();
    renderAll();
  }

  function logRevision(p, summary) {
    const calc = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
    const better = calc.tiers.find((x) => x.level === "better")?.totalPrice || 0;
    const nextV = (p.revisions?.length ? p.revisions[p.revisions.length - 1].version : 0) + 1;
    p.revisions = p.revisions || [];
    p.revisions.push({ version: nextV, createdAt: new Date().toISOString(), summary, betterPrice: better });
    p.updatedAt = new Date().toISOString();
  }

  // Interactive HTML5 Signature Pad (Mouse + Touch + Pointer)
  const sigCanvas = document.getElementById("sig-canvas");
  const sigCtx = sigCanvas.getContext("2d");
  let drawing = false;
  let curStroke = [];

  function redrawSignatureCanvas() {
    const p = activeProject();
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    const strokes = (p?.signatureStrokes || []).concat(curStroke.length >= 2 ? [curStroke] : []);
    document.getElementById("sig-placeholder").style.display = strokes.length ? "none" : "grid";
    sigCtx.strokeStyle = "#161b19";
    sigCtx.lineWidth = 2.6;
    sigCtx.lineCap = "round";
    sigCtx.lineJoin = "round";
    strokes.forEach((st) => {
      if (st.length < 2) return;
      sigCtx.beginPath();
      st.forEach((pt, idx) => {
        const x = pt.x * sigCanvas.width;
        const y = pt.y * sigCanvas.height;
        if (idx === 0) sigCtx.moveTo(x, y);
        else sigCtx.lineTo(x, y);
      });
      sigCtx.stroke();
    });
  }

  function sigCoords(ev) {
    const rect = sigCanvas.getBoundingClientRect();
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return {
      x: Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (cy - rect.top) / Math.max(1, rect.height))),
    };
  }

  function startSig(ev) {
    ev.preventDefault();
    drawing = true;
    curStroke = [sigCoords(ev)];
  }
  function moveSig(ev) {
    if (!drawing) return;
    ev.preventDefault();
    curStroke.push(sigCoords(ev));
    redrawSignatureCanvas();
  }
  function endSig() {
    if (!drawing) return;
    drawing = false;
    const p = activeProject();
    if (p && curStroke.length >= 2) {
      p.signatureStrokes = p.signatureStrokes || [];
      p.signatureStrokes.push(curStroke);
      p.signedAt = new Date().toISOString();
      if (!p.signedByName) p.signedByName = p.clientName;
      saveState();
      renderSidebar();
      renderDocumentPreview();
      document.getElementById("sig-name").value = p.signedByName;
    }
    curStroke = [];
    redrawSignatureCanvas();
  }

  sigCanvas.addEventListener("pointerdown", startSig);
  sigCanvas.addEventListener("pointermove", moveSig);
  window.addEventListener("pointerup", endSig);

  // Rate Sheet Modal
  function openRatesModal() {
    const r = state.rates;
    document.getElementById("rt-company").value = r.companyName;
    document.getElementById("rt-tagline").value = r.tagline;
    document.getElementById("rt-contact").value = r.contactLine;
    document.getElementById("rt-qr").value = r.paymentLinkOrHandle || "";
    document.getElementById("rt-show-split").checked = r.showLaborMaterialSplitOnPDF !== false;
    document.getElementById("rt-wall").value = r.laborWallPerSqFt;
    document.getElementById("rt-ceil").value = r.laborCeilingPerSqFt;
    document.getElementById("rt-trim").value = r.laborBaseboardPerLf;
    document.getElementById("rt-door").value = r.laborDoorPerSide;
    document.getElementById("rt-gg").value = r.gallonPriceGood;
    document.getElementById("rt-gb").value = r.gallonPriceBetter;
    document.getElementById("rt-gx").value = r.gallonPriceBest;
    document.getElementById("rt-markup").value = r.materialMarkupPct;
    document.getElementById("rt-gp").value = r.minGrossMarginPct;
    document.getElementById("rt-dep").value = r.depositPct;
    document.getElementById("rt-tax-mode").value = r.taxMode || "none";
    document.getElementById("rt-tax-pct").value = r.salesTaxPct || 0;
    document.getElementById("rt-crew").value = r.crewSize || 2;
    document.getElementById("rt-helper-wage").value = r.helperDailyCost ?? 240;
    document.getElementById("rt-speed").value = r.sqftPerPainterDay || 550;
    syncLogoPreview();
    syncRateQRPreview();
    document.getElementById("rates-modal").classList.add("open");
  }

  function syncRateQRPreview() {
    const val = (document.getElementById("rt-qr").value || "").trim();
    const row = document.getElementById("rate-qr-preview-row");
    const box = document.getElementById("rate-qr-svg");
    const lbl = document.getElementById("rate-qr-url-lbl");
    if (val) {
      row.style.display = "flex";
      box.innerHTML = QR.toSVG(val, 64);
      lbl.textContent = val;
    } else {
      row.style.display = "none";
    }
  }

  function syncLogoPreview() {
    const img = document.getElementById("rate-logo-preview");
    const ph = document.getElementById("rate-logo-placeholder");
    const rm = document.getElementById("remove-logo-btn");
    if (state.rates.companyLogoDataUrl) {
      img.src = state.rates.companyLogoDataUrl;
      img.style.display = "block";
      ph.style.display = "none";
      rm.style.display = "inline-flex";
    } else {
      img.style.display = "none";
      ph.style.display = "grid";
      rm.style.display = "none";
    }
  }

  function saveRatesFromModal() {
    const r = state.rates;
    r.companyName = document.getElementById("rt-company").value.trim() || "MY PAINTING CO";
    r.tagline = document.getElementById("rt-tagline").value.trim();
    r.contactLine = document.getElementById("rt-contact").value.trim();
    r.paymentLinkOrHandle = document.getElementById("rt-qr").value.trim();
    r.showLaborMaterialSplitOnPDF = document.getElementById("rt-show-split").checked;
    r.laborWallPerSqFt = Math.max(0.1, parseFloat(document.getElementById("rt-wall").value) || 1.85);
    r.laborCeilingPerSqFt = Math.max(0, parseFloat(document.getElementById("rt-ceil").value) || 1.15);
    r.laborBaseboardPerLf = Math.max(0, parseFloat(document.getElementById("rt-trim").value) || 2.35);
    r.laborDoorPerSide = Math.max(0, parseFloat(document.getElementById("rt-door").value) || 78);
    r.gallonPriceGood = Math.max(10, parseFloat(document.getElementById("rt-gg").value) || 56);
    r.gallonPriceBetter = Math.max(10, parseFloat(document.getElementById("rt-gb").value) || 68);
    r.gallonPriceBest = Math.max(10, parseFloat(document.getElementById("rt-gx").value) || 82);
    r.materialMarkupPct = Math.max(0, parseFloat(document.getElementById("rt-markup").value) || 0);
    r.minGrossMarginPct = Math.max(0, parseFloat(document.getElementById("rt-gp").value) || 48);
    r.depositPct = Math.max(0, Math.min(100, parseFloat(document.getElementById("rt-dep").value) || 30));
    r.taxMode = document.getElementById("rt-tax-mode").value || "none";
    r.salesTaxPct = Math.max(0, Math.min(20, parseFloat(document.getElementById("rt-tax-pct").value) || 0));
    r.crewSize = Math.max(1, Math.min(8, parseInt(document.getElementById("rt-crew").value, 10) || 2));
    r.helperDailyCost = Math.max(0, parseFloat(document.getElementById("rt-helper-wage").value) || 0);
    r.sqftPerPainterDay = Math.max(150, parseFloat(document.getElementById("rt-speed").value) || 550);
    saveState();
    document.getElementById("rates-modal").classList.remove("open");
    renderAll();
    showToast(state.lang === "zh" ? "✓ 单价表与品牌设置已保存" : "✓ Rate sheet & branding saved");
  }

  function openFullPreviewModal() {
    renderDocumentPreview();
    document.getElementById("modal-doc-clone").innerHTML = document.getElementById("print-document-root").innerHTML;
    document.getElementById("preview-modal").classList.add("open");
  }

  // Wire Event Listeners
  document.getElementById("lang-toggle-btn").addEventListener("click", () => {
    state.lang = state.lang === "en" ? "zh" : "en";
    dictationLang = state.lang === "zh" ? "zh-CN" : "en-US";
    document.querySelectorAll("[data-dlang]").forEach((b) => b.classList.toggle("active", b.dataset.dlang === dictationLang));
    saveState();
    renderAll();
  });

  document.getElementById("new-bid-btn").addEventListener("click", createNewBid);
  document.getElementById("delete-current-btn").addEventListener("click", () => deleteProject(activeId));

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      filterMode = btn.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach((b) => b.classList.toggle("active", b === btn));
      renderSidebar();
    });
  });

  document.getElementById("search-quotes").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderSidebar();
  });

  document.querySelectorAll(".step-tab[data-step]").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeStep = +tab.dataset.step;
      document.querySelectorAll(".step-tab[data-step]").forEach((b) => b.classList.toggle("active", +b.dataset.step === activeStep));
      [1, 2, 3].forEach((n) => {
        document.getElementById(`step-${n}`).style.display = n === activeStep ? "flex" : "none";
      });
      if (activeStep === 3) redrawSignatureCanvas();
    });
  });

  [
    ["ed-client", "clientName"],
    ["ed-phone", "clientPhone"],
    ["ed-addr", "propertyAddress"],
    ["ed-days", "estDaysLabel"],
  ].forEach(([id, key]) => {
    document.getElementById(id).addEventListener("input", (e) => {
      const p = activeProject();
      if (!p) return;
      p[key] = e.target.value;
      p.updatedAt = new Date().toISOString();
      saveState();
      renderSidebar();
      renderDocumentPreview();
    });
  });

  const PRESETS = {
    master: { name: "Master Bedroom", L: 15, W: 14, H: 9, win: 2, door: 2 },
    living: { name: "Living Room", L: 18, W: 14, H: 9, win: 3, door: 1 },
    hall: { name: "Hallway", L: 18, W: 5, H: 9, win: 0, door: 4 },
    kitchen: { name: "Kitchen", L: 12, W: 10, H: 9, win: 1, door: 2 },
  };
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = activeProject();
      if (!p) return;
      const spec = PRESETS[btn.dataset.preset];
      p.rooms.push(Object.assign({ id: "r-" + Date.now(), vaulted: false, dark: false, lidar: false }, spec));
      saveState();
      renderAll();
    });
  });

  document.getElementById("add-room-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    p.rooms.push({ id: "r-" + Date.now(), name: `Bedroom ${p.rooms.length + 1}`, L: 14, W: 12, H: 9, win: 2, door: 1, vaulted: false, dark: false, lidar: false });
    saveState();
    renderAll();
  });

  document.querySelectorAll("[data-dlang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      dictationLang = btn.dataset.dlang;
      document.querySelectorAll("[data-dlang]").forEach((b) => b.classList.toggle("active", b === btn));
      renderEditor();
    });
  });

  document.getElementById("parse-voice-btn").addEventListener("click", applyVoiceScope);
  document.getElementById("mic-btn").addEventListener("click", () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast(state.lang === "zh" ? "当前浏览器不支持麦克风识别，可直接点击快捷示例或输入" : "Browser Speech API unavailable — tap a sample chip or type");
      return;
    }
    if (isRecording && speechRec) {
      speechRec.stop();
      isRecording = false;
      applyI18N();
      return;
    }
    speechRec = new SR();
    speechRec.lang = dictationLang;
    speechRec.interimResults = true;
    isRecording = true;
    applyI18N();
    speechRec.onresult = (ev) => {
      const txt = Array.from(ev.results).map((r) => r[0].transcript).join(" ");
      document.getElementById("voice-text").value = txt;
      const p = activeProject();
      if (p) p.voiceTranscript = txt;
    };
    speechRec.onend = () => {
      isRecording = false;
      applyI18N();
    };
    speechRec.onerror = () => {
      isRecording = false;
      applyI18N();
      showToast("Mic unavailable — tap a sample chip or type");
    };
    speechRec.start();
  });

  [
    ["tg-ceil", "includeCeilings"],
    ["tg-trim", "includeBaseboards"],
    ["tg-doors", "includeDoorsInBest"],
  ].forEach(([id, key]) => {
    document.getElementById(id).addEventListener("change", (e) => {
      const p = activeProject();
      if (!p) return;
      p.scope[key] = e.target.checked;
      saveState();
      renderAll();
    });
  });

  document.getElementById("log-rev-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    const summary = `Scope: Ceilings=${p.scope.includeCeilings ? "ON" : "OFF"}, Trim=${p.scope.includeBaseboards ? "ON" : "OFF"}, Doors=${p.scope.includeDoorsInBest ? "ON" : "OFF"}`;
    logRevision(p, summary);
    saveState();
    renderAll();
    showToast(`Logged Rev v${p.revisions[p.revisions.length - 1].version}`);
  });

  document.querySelectorAll("[data-addon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = activeProject();
      if (!p) return;
      const [title, amt] = btn.dataset.addon.split("|");
      p.extraItems = p.extraItems || [];
      p.extraItems.push({ id: "ex-" + Date.now(), title, amount: +amt, isIncluded: true });
      saveState();
      renderAll();
    });
  });

  document.getElementById("add-custom-addon-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    const title = document.getElementById("custom-addon-title").value.trim();
    const amt = parseInt(document.getElementById("custom-addon-amt").value, 10) || 0;
    if (!title || amt <= 0) return;
    p.extraItems = p.extraItems || [];
    p.extraItems.push({ id: "ex-" + Date.now(), title, amount: amt, isIncluded: true });
    document.getElementById("custom-addon-title").value = "";
    document.getElementById("custom-addon-amt").value = "";
    saveState();
    renderAll();
  });

  document.getElementById("site-photo-input").addEventListener("change", (e) => {
    const p = activeProject();
    if (!p) return;
    Array.from(e.target.files || []).forEach((file) => {
      compressImageFile(file, 900, (dataUrl) => {
        p.photoNotes = p.photoNotes || [];
        p.photoNotes.push({
          id: "ph-" + Date.now() + Math.random(),
          caption: "Pre-existing surface condition noted on walkthrough",
          dataUrl,
          createdAt: new Date().toISOString(),
        });
        saveState();
        renderAll();
      });
    });
    e.target.value = "";
  });

  document.getElementById("add-sample-photo-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    p.photoNotes = p.photoNotes || [];
    p.photoNotes.push({
      id: "ph-" + Date.now(),
      caption: "Living Room ceiling — pre-existing water stain ring & hairline crack (oil stain-block primer required).",
      dataUrl: makeSamplePrepPhotoDataUrl(),
      createdAt: new Date().toISOString(),
    });
    saveState();
    renderAll();
    showToast(state.lang === "zh" ? "✓ 已添加第 2 页工地存证照片" : "✓ Added Job-Site Photo (PDF Page 2)");
  });

  document.querySelectorAll("[data-docmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = activeProject();
      if (!p) return;
      p.documentMode = btn.dataset.docmode;
      saveState();
      renderAll();
    });
  });

  document.getElementById("tg-dep-paid").addEventListener("change", (e) => {
    const p = activeProject();
    if (!p) return;
    p.depositPaid = e.target.checked;
    saveState();
    renderAll();
  });

  document.getElementById("sig-name").addEventListener("input", (e) => {
    const p = activeProject();
    if (!p) return;
    p.signedByName = e.target.value;
    saveState();
    renderDocumentPreview();
  });

  document.getElementById("clear-sig-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    p.signatureStrokes = [];
    p.signedAt = null;
    saveState();
    renderAll();
  });

  function copyToClipboard(text, btnId, doneKey) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    const btn = document.getElementById(btnId);
    btn.textContent = t(doneKey);
    showToast(t(doneKey));
  }

  document.getElementById("copy-po-btn").addEventListener("click", () => {
    const txt = document.getElementById("po-summary-box").dataset.po || "";
    copyToClipboard(txt, "copy-po-btn", "copiedPOBtn");
  });

  document.getElementById("copy-sms-btn").addEventListener("click", () => {
    const p = activeProject();
    if (!p) return;
    const calc = E.calculate(p.rooms, state.rates, p.scope, p.extraItems);
    const first = (p.clientName || "there").split(" ")[0];
    const sms = `Hi ${first}, great walking your home today! Attached is your Good/Better/Best painting proposal from ${state.rates.companyName} (${fmtMoney(calc.tiers[0].totalPrice)} / ${fmtMoney(calc.tiers[1].totalPrice)} / ${fmtMoney(calc.tiers[2].totalPrice)}). Let me know which option fits best and I can lock your spot on the calendar!`;
    copyToClipboard(sms, "copy-sms-btn", "copiedSMSBtn");
  });

  document.getElementById("open-rates-btn").addEventListener("click", openRatesModal);
  document.getElementById("rt-qr").addEventListener("input", syncRateQRPreview);
  document.getElementById("close-rates-x").addEventListener("click", () => document.getElementById("rates-modal").classList.remove("open"));
  document.getElementById("save-rates-btn").addEventListener("click", saveRatesFromModal);

  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-jump]").forEach((b) => b.classList.toggle("active", b === btn));
      const target = document.getElementById("pane-" + btn.dataset.jump);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  document.getElementById("logo-file-input").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    compressImageFile(file, 256, (dataUrl) => {
      state.rates.companyLogoDataUrl = dataUrl;
      syncLogoPreview();
      saveState();
      renderDocumentPreview();
    });
    e.target.value = "";
  });
  document.getElementById("remove-logo-btn").addEventListener("click", () => {
    state.rates.companyLogoDataUrl = "";
    syncLogoPreview();
    saveState();
    renderDocumentPreview();
  });

  document.getElementById("top-preview-btn").addEventListener("click", openFullPreviewModal);
  document.getElementById("main-preview-btn").addEventListener("click", openFullPreviewModal);
  document.getElementById("open-full-preview-btn").addEventListener("click", openFullPreviewModal);
  document.getElementById("close-preview-btn").addEventListener("click", () => document.getElementById("preview-modal").classList.remove("open"));
  document.getElementById("direct-print-btn").addEventListener("click", () => window.print());
  document.getElementById("modal-print-btn").addEventListener("click", () => {
    document.getElementById("preview-modal").classList.remove("open");
    setTimeout(() => window.print(), 100);
  });

  // Export & Import JSON Backup (100% offline portability)
  document.getElementById("export-json-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `truckbid-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast("Exported JSON backup");
  });
  document.getElementById("import-json-input").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (parsed && Array.isArray(parsed.projects) && parsed.projects.length) {
          state = {
            lang: parsed.lang === "zh" ? "zh" : "en",
            rates: Object.assign({}, E.DEFAULT_RATES, parsed.rates || {}),
            projects: parsed.projects,
          };
          activeId = state.projects[0].id;
          saveState();
          renderAll();
          showToast(`Imported ${state.projects.length} quote(s)`);
        }
      } catch {
        showToast("Invalid backup JSON file");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // Register Offline PWA Service Worker
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // Expose tiny read-only hook for automated QA
  window.__truckBidStudio = {
    getState: () => state,
    addSampleSignature: () => {
      const p = activeProject();
      if (!p) return;
      p.signatureStrokes = [[
        { x: 0.08, y: 0.70 }, { x: 0.22, y: 0.24 }, { x: 0.38, y: 0.76 },
        { x: 0.62, y: 0.28 }, { x: 0.88, y: 0.66 },
      ]];
      p.signedByName = p.clientName;
      p.signedAt = new Date().toISOString();
      saveState();
      renderAll();
    },
  };

  renderAll();
})();
