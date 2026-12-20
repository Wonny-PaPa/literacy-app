(() => {
  const SETS = Array.isArray(window.CSAT_SETS) ? window.CSAT_SETS : [];
  const STORAGE_KEY = "literacy_app_state_v1";

  const state = loadState();
  if (!state.drawings || typeof state.drawings !== "object") state.drawings = {};
  if (!state.strokes || typeof state.strokes !== "object") state.strokes = {};
  if (!state.viewMode) state.viewMode = "split";
  let filteredSets = [...SETS];
  let currentSet = null;
  let currentTool = "scroll";
  let straightLineMode = false;
  let shiftDown = false;
  let isDrawing = false;
  let lastPt = null;
  let currentStroke = null;
  let strokeLayout = null;
  let strokeScrollTop = 0;
  let lastAnchorClient = null;
  let resizeRaf = null;
  const legacyImageCache = {};
  const legacyMapCache = {};
  const measureRange = document.createRange();
  let allSummariesOpen = false;
  let coreCopyVisible = false;
  let currentCoreInfo = { paraNums: [], sentIdxs: [], reasons: {} };

  const els = {
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    workspace: document.querySelector(".workspace"),
    btnSidebarToggle: document.getElementById("btnSidebarToggle"),
    btnSidebarClose: document.getElementById("btnSidebarClose"),
    btnFilterCollapse: document.getElementById("btnFilterCollapse"),
    filterControls: document.getElementById("filterControls"),
    btnViewSplit: document.getElementById("btnViewSplit"),
    btnViewPassage: document.getElementById("btnViewPassage"),
    btnViewStudy: document.getElementById("btnViewStudy"),
    btnStraightLine: document.getElementById("btnStraightLine"),
    btnClearEvidence: document.getElementById("btnClearEvidence"),
    headerStats: document.getElementById("headerStats"),
    btnFontDown: document.getElementById("btnFontDown"),
    btnFontUp: document.getElementById("btnFontUp"),
    btnTheme: document.getElementById("btnTheme"),
    searchInput: document.getElementById("searchInput"),
    yearFilter: document.getElementById("yearFilter"),
    domainFilter: document.getElementById("domainFilter"),
    tierFilter: document.getElementById("tierFilter"),
    statusFilter: document.getElementById("statusFilter"),
    progressSummary: document.getElementById("progressSummary"),
    setList: document.getElementById("setList"),
    setDomain: document.getElementById("setDomain"),
    setTier: document.getElementById("setTier"),
    setSource: document.getElementById("setSource"),
    setTitle: document.getElementById("setTitle"),
    passageBody: document.getElementById("passageBody"),
    passageStage: document.getElementById("passageStage"),
    passageScroll: document.getElementById("passageScroll"),
    inkCanvas: document.getElementById("inkCanvas"),
    penColor: document.getElementById("penColor"),
    btnBookmark: document.getElementById("btnBookmark"),
    btnClearCanvas: document.getElementById("btnClearCanvas"),
    btnToggleAllSummaries: document.getElementById("btnToggleAllSummaries"),
    btnToggleCoreCopy: document.getElementById("btnToggleCoreCopy"),
    coreCopyInfo: document.getElementById("coreCopyInfo"),
    qCountBadge: document.getElementById("qCountBadge"),
    qaCountBadge: document.getElementById("qaCountBadge"),
    tabQuestions: document.getElementById("tabQuestions"),
    tabQa: document.getElementById("tabQa"),
    tabGuide: document.getElementById("tabGuide"),
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      answers: {},
      checked: {},
      bookmarks: {},
      drawings: {},
      strokes: {},
      fontSize: 17,
      dark: false,
      lastSetId: null,
      viewMode: "split",
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function getYear(setObj) {
    const parts = (setObj.id || "").split("_");
    return parts[1] || "";
  }

  function getBroadDomain(domain) {
    if (!domain) return "기타";
    if (domain.includes("독서")) return "독서";
    if (domain.includes("예술") || domain.includes("미술") || domain.includes("디자인") || domain.includes("음악") || domain.includes("영화")) return "예술";
    if (domain.includes("과학") || domain.includes("기술") || domain.includes("수학") || domain.includes("물리") || domain.includes("생명") || domain.includes("천문")) return "과학";
    if (domain.includes("사회") || domain.includes("경제") || domain.includes("법")) return "사회";
    return "인문";
  }

  function isSetSolved(setObj) {
    const qs = setObj.questions || [];
    if (!qs.length) return false;
    return qs.every((q) => state.checked[`${setObj.id}_${q.q_num}`]);
  }

  // === 문단별 한 줄 요약 매핑 ===
  function buildParagraphSummaries(setObj) {
    const paras = setObj.passage || [];
    const nParas = paras.length;
    const struct = setObj.passage_guide?.structure || [];
    const gaNaChars = ["가", "나", "다", "라", "마", "바"];
    const gaNaStarts = {};

    paras.forEach((p, idx) => {
      const firstTxt = (p.sentences?.[0]?.text || "").trim();
      const m = firstTxt.match(/^\(([가-바])\)/);
      if (m) gaNaStarts[m[1]] = idx + 1;
    });

    const paraMap = {};
    struct.forEach((line) => {
      let label = "";
      let desc = "";
      if (line.includes(":")) {
        const i = line.indexOf(":");
        label = line.slice(0, i).trim();
        desc = line.slice(i + 1).trim();
      } else if (line.includes("—")) {
        const i = line.indexOf("—");
        label = line.slice(0, i).trim();
        desc = line.slice(i + 1).trim();
      } else if (line.includes("-")) {
        const i = line.indexOf("-");
        label = line.slice(0, i).trim();
        desc = line.slice(i + 1).trim();
      } else {
        return;
      }

      // (마)~(바) 형태 처리
      const mSecRange = label.match(/\(([가-바])\)\s*[~-]\s*\(([가-바])\)/);
      if (mSecRange) {
        const sIdx = gaNaChars.indexOf(mSecRange[1]);
        const eIdx = gaNaChars.indexOf(mSecRange[2]);
        for (let ci = sIdx; ci <= eIdx; ci++) {
          const pNum = gaNaStarts[gaNaChars[ci]];
          if (pNum && !paraMap[pNum]) paraMap[pNum] = desc;
        }
        return;
      }

      const mSec = label.match(/\(([가-바])\)/);
      const mRange = label.match(/(\d+)\s*[~-]\s*(\d+)\s*문단/);
      const mSingle = label.match(/(\d+)\s*문단/);

      let offset = 0;
      if (mSec && gaNaStarts[mSec[1]]) {
        if (!mRange && !mSingle) {
          const pNum = gaNaStarts[mSec[1]];
          if (!paraMap[pNum]) paraMap[pNum] = desc;
          return;
        }
        offset = gaNaStarts[mSec[1]] - 1;
      }

      if (mRange) {
        const a = parseInt(mRange[1], 10) + offset;
        const b = parseInt(mRange[2], 10) + offset;
        for (let pNum = a; pNum <= b; pNum++) {
          if (pNum >= 1 && pNum <= nParas && !paraMap[pNum]) paraMap[pNum] = desc;
        }
      } else if (mSingle) {
        const pNum = parseInt(mSingle[1], 10) + offset;
        if (pNum >= 1 && pNum <= nParas && !paraMap[pNum]) paraMap[pNum] = desc;
      }
    });

    paras.forEach((p) => {
      if (!paraMap[p.paragraph]) {
        const txt = (p.sentences?.[0]?.text || "").replace(/^\([가-바]\)\s*/, "");
        paraMap[p.paragraph] = txt.length > 72 ? txt.slice(0, 72) + "…" : txt;
      }
    });

    return paraMap;
  }

  // === 필사할 핵심 문단(1~2개) 및 정의·원리 핵심 문장 선정 ===
  function analyzeCoreCopyTargets(setObj) {
    const paras = setObj.passage || [];
    if (!paras.length) return { paraNums: [], sentIdxs: [], reasons: {} };

    const qaEv = new Set();
    (setObj.qa_cards || []).forEach((c) => (c.evidence_idx || []).forEach((id) => qaEv.add(id)));
    const qEv = new Set();
    (setObj.questions || []).forEach((q) => (q.evidence_idx || []).forEach((id) => qEv.add(id)));

    const kwTerms = (setObj.passage_guide?.keywords || [])
      .map((k) => (k.term || "").split(/[vs·,(]/)[0].trim())
      .filter((t) => t.length >= 2);

    const defPattern = /(이란|란\s|의미한다|뜻한다|가리킨다|정의된다|원리|핵심|따라서|그러므로|결국|즉,|반면|그러나)/;

    const scoredParas = paras.map((p) => {
      let score = 0;
      let hasDef = false;
      let hasQaEv = false;
      const sentScores = [];

      (p.sentences || []).forEach((s) => {
        let sScore = 0;
        if (qaEv.has(s.idx)) { sScore += 4; hasQaEv = true; }
        if (qEv.has(s.idx)) { sScore += 2.5; }
        if (defPattern.test(s.text)) { sScore += 2; hasDef = true; }
        kwTerms.forEach((term) => {
          if (s.text.includes(term)) sScore += 1.2;
        });
        score += sScore;
        sentScores.push({ idx: s.idx, score: sScore, isDef: defPattern.test(s.text) });
      });

      // 중간~결론부 논리 전개 문단에 소폭 가중치
      if (p.paragraph >= 2) score += 1;

      const reasonParts = [];
      if (hasQaEv) reasonParts.push("논리 전개 핵심");
      if (hasDef) reasonParts.push("정의·원리 포함");
      if (!reasonParts.length) reasonParts.push("출제 근거 집중");

      return {
        paragraph: p.paragraph,
        score,
        reason: reasonParts.join(" · "),
        sentScores,
      };
    });

    const targetCount = paras.length <= 3 ? 1 : 2;
    const topParas = [...scoredParas]
      .sort((a, b) => b.score - a.score)
      .slice(0, targetCount)
      .sort((a, b) => a.paragraph - b.paragraph);

    const paraNums = topParas.map((p) => p.paragraph);
    const reasons = {};
    const sentIdxs = [];

    topParas.forEach((p) => {
      reasons[p.paragraph] = p.reason;
      const topSents = [...p.sentScores]
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(2, p.sentScores.length))
        .filter((s) => s.score > 0);
      topSents.forEach((s) => sentIdxs.push(s.idx));
    });

    return { paraNums, sentIdxs, reasons };
  }

  function isMobileDrawer() {
    return window.matchMedia("(max-width: 1080px)").matches;
  }

  function syncSidebarBackdrop() {
    if (!els.sidebarBackdrop || !els.sidebar) return;
    const open = !els.sidebar.classList.contains("collapsed");
    els.sidebarBackdrop.classList.toggle("show", isMobileDrawer() && open);
  }

  function setSidebarCollapsed(collapsed) {
    if (!els.sidebar) return;
    els.sidebar.classList.toggle("collapsed", collapsed);
    syncSidebarBackdrop();
    setTimeout(() => resizeCanvas(), 230);
  }

  function applyViewMode(mode) {
    if (mode !== "passage" && mode !== "study") mode = "split";
    state.viewMode = mode;
    if (els.workspace) {
      els.workspace.classList.toggle("view-passage", mode === "passage");
      els.workspace.classList.toggle("view-study", mode === "study");
    }
    document.querySelectorAll(".view-controls [data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === mode);
    });
    saveState();
    requestAnimationFrame(() => resizeCanvas());
  }

  function clearEvidenceHighlight() {
    document.querySelectorAll(".sentence.evidence-hi").forEach((el) => el.classList.remove("evidence-hi"));
    document.querySelectorAll(".secondary-btn.ev-active").forEach((btn) => btn.classList.remove("ev-active"));
    if (els.btnClearEvidence) els.btnClearEvidence.classList.add("hidden");
  }

  function init() {
    if (state.dark) document.body.classList.add("dark");
    document.documentElement.style.setProperty("--passage-font", `${state.fontSize || 17}px`);

    const totalQ = SETS.reduce((acc, s) => acc + (s.questions?.length || 0), 0);
    els.headerStats.textContent = `1996~2027 · ${SETS.length}세트 · ${totalQ}문항`;

    const years = [...new Set(SETS.map(getYear))].sort((a, b) => b.localeCompare(a));
    years.forEach((y) => {
      const opt = document.createElement("option");
      opt.value = y;
      opt.textContent = `${y}학년도`;
      els.yearFilter.appendChild(opt);
    });

    bindEvents();
    applyViewMode(state.viewMode);
    syncSidebarBackdrop();
    applyFilters();

    const initial = SETS.find((s) => s.id === state.lastSetId) || SETS[0];
    if (initial) selectSet(initial.id);
  }

  function bindEvents() {
    els.btnSidebarToggle.addEventListener("click", () => {
      const willCollapse = !els.sidebar.classList.contains("collapsed");
      setSidebarCollapsed(willCollapse);
    });

    if (els.btnSidebarClose) {
      els.btnSidebarClose.addEventListener("click", () => setSidebarCollapsed(true));
    }

    if (els.sidebarBackdrop) {
      els.sidebarBackdrop.addEventListener("click", () => setSidebarCollapsed(true));
    }

    if (els.btnFilterCollapse && els.filterControls) {
      els.btnFilterCollapse.addEventListener("click", () => {
        const collapsed = els.filterControls.classList.toggle("collapsed");
        els.btnFilterCollapse.textContent = collapsed ? "필터 펼치기 ▼" : "필터 접기 ▲";
        els.btnFilterCollapse.setAttribute("aria-expanded", String(!collapsed));
      });
      els.btnFilterCollapse.setAttribute("aria-expanded", "true");
    }

    document.querySelectorAll(".view-controls [data-view]").forEach((btn) => {
      btn.addEventListener("click", () => applyViewMode(btn.dataset.view));
    });

    if (els.btnStraightLine) {
      els.btnStraightLine.addEventListener("click", () => {
        straightLineMode = !straightLineMode;
        els.btnStraightLine.classList.toggle("active", straightLineMode);
      });
    }

    if (els.btnClearEvidence) {
      els.btnClearEvidence.addEventListener("click", clearEvidenceHighlight);
    }

    els.btnFontDown.addEventListener("click", () => {
      state.fontSize = Math.max(13, (state.fontSize || 17) - 1);
      document.documentElement.style.setProperty("--passage-font", `${state.fontSize}px`);
      saveState();
      resizeCanvas();
    });

    els.btnFontUp.addEventListener("click", () => {
      state.fontSize = Math.min(24, (state.fontSize || 17) + 1);
      document.documentElement.style.setProperty("--passage-font", `${state.fontSize}px`);
      saveState();
      resizeCanvas();
    });

    els.btnTheme.addEventListener("click", () => {
      state.dark = !state.dark;
      document.body.classList.toggle("dark", state.dark);
      els.btnTheme.textContent = state.dark ? "☀️" : "🌙";
      saveState();
    });
    els.btnTheme.textContent = state.dark ? "☀️" : "🌙";

    [els.searchInput, els.yearFilter, els.domainFilter, els.tierFilter, els.statusFilter].forEach((el) => {
      el.addEventListener("input", applyFilters);
      el.addEventListener("change", applyFilters);
    });

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        const tab = btn.dataset.tab;
        if (tab === "questions") els.tabQuestions.classList.add("active");
        if (tab === "qa") els.tabQa.classList.add("active");
        if (tab === "guide") els.tabGuide.classList.add("active");
      });
    });

    els.btnBookmark.addEventListener("click", () => {
      if (!currentSet) return;
      state.bookmarks[currentSet.id] = !state.bookmarks[currentSet.id];
      saveState();
      updateBookmarkBtn();
      renderSetList();
    });

    // 문단 요약 전체 토글
    els.btnToggleAllSummaries.addEventListener("click", () => {
      allSummariesOpen = !allSummariesOpen;
      els.btnToggleAllSummaries.classList.toggle("active", allSummariesOpen);
      els.btnToggleAllSummaries.textContent = allSummariesOpen ? "📝 문단 요약 접기" : "📝 문단 요약 전체";

      els.passageBody.querySelectorAll(".para-summary-box").forEach((box) => {
        box.classList.toggle("hidden", !allSummariesOpen);
      });
      els.passageBody.querySelectorAll(".para-sum-btn").forEach((btn) => {
        btn.classList.toggle("open", allSummariesOpen);
      });
      requestAnimationFrame(() => resizeCanvas());
    });

    // 필사 핵심 문단 표시 토글
    els.btnToggleCoreCopy.addEventListener("click", () => {
      coreCopyVisible = !coreCopyVisible;
      applyCoreCopyHighlight(coreCopyVisible);
      requestAnimationFrame(() => resizeCanvas());
    });

    document.querySelectorAll("[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentTool = btn.dataset.tool;
        document.querySelectorAll("[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        els.inkCanvas.classList.toggle("drawing", currentTool !== "scroll");
      });
    });

    els.btnClearCanvas.addEventListener("click", () => {
      if (!currentSet) return;
      const ctx = els.inkCanvas.getContext("2d");
      ctx.clearRect(0, 0, els.inkCanvas.width, els.inkCanvas.height);
      delete state.drawings[currentSet.id];
      delete state.strokes[currentSet.id];
      delete legacyImageCache[currentSet.id];
      delete legacyMapCache[currentSet.id];
      saveState();
    });

    setupCanvasDrawing();
    window.addEventListener("keydown", (e) => {
      if (e.key === "Shift") shiftDown = true;
    });
    window.addEventListener("keyup", (e) => {
      if (e.key === "Shift") shiftDown = false;
    });
    window.addEventListener("blur", () => {
      shiftDown = false;
    });
    window.addEventListener("resize", () => {
      syncSidebarBackdrop();
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        resizeCanvas();
      });
    });
  }

  function applyCoreCopyHighlight(show) {
    els.btnToggleCoreCopy.classList.toggle("core-active", show);
    els.btnToggleCoreCopy.textContent = show ? "✍️ 필사 핵심 숨기기" : "✍️ 필사 핵심 표시";

    els.passageBody.querySelectorAll(".para-block").forEach((block) => {
      const pNum = parseInt(block.dataset.para, 10);
      const isCore = show && currentCoreInfo.paraNums.includes(pNum);
      block.classList.toggle("core-copy", isCore);
    });

    els.passageBody.querySelectorAll(".sentence").forEach((span) => {
      const isCoreSent = show && currentCoreInfo.sentIdxs.includes(span.dataset.idx);
      span.classList.toggle("core-sent-hi", isCoreSent);
    });

    if (show && currentCoreInfo.paraNums.length) {
      const pLabels = currentCoreInfo.paraNums.map((n) => `${n}문단`).join(", ");
      els.coreCopyInfo.textContent = `추천 필사: ${pLabels} (밑줄: 정의·원리 핵심 문장)`;
      const firstCore = els.passageBody.querySelector(".para-block.core-copy");
      if (firstCore) firstCore.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      els.coreCopyInfo.textContent = "";
    }
  }

  function applyFilters() {
    const q = els.searchInput.value.trim().toLowerCase();
    const y = els.yearFilter.value;
    const d = els.domainFilter.value;
    const t = els.tierFilter.value;
    const st = els.statusFilter.value;

    filteredSets = SETS.filter((s) => {
      if (y !== "all" && getYear(s) !== y) return false;
      if (d !== "all" && getBroadDomain(s.domain) !== d) return false;
      if (t !== "all" && String(s.tier) !== t) return false;
      if (st === "solved" && !isSetSolved(s)) return false;
      if (st === "unsolved" && isSetSolved(s)) return false;
      if (st === "bookmark" && !state.bookmarks[s.id]) return false;
      if (q) {
        const hay = `${s.title} ${s.source} ${s.domain} ${s.passage_guide?.summary || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    renderProgressSummary();
    renderSetList();
  }

  function renderProgressSummary() {
    const solvedSets = SETS.filter(isSetSolved).length;
    let checkedCnt = 0;
    let correctCnt = 0;
    SETS.forEach((s) => {
      (s.questions || []).forEach((q) => {
        const key = `${s.id}_${q.q_num}`;
        if (state.checked[key]) {
          checkedCnt++;
          if (state.answers[key] === q.answer) correctCnt++;
        }
      });
    });
    const acc = checkedCnt ? Math.round((correctCnt / checkedCnt) * 100) : 0;
    els.progressSummary.innerHTML = `<span>표시: ${filteredSets.length}세트</span><span>완료 ${solvedSets}/${SETS.length} · 정답률 ${acc}%</span>`;
  }

  function renderSetList() {
    els.setList.innerHTML = "";
    filteredSets.forEach((s) => {
      const btn = document.createElement("button");
      btn.className = "set-item" + (currentSet && currentSet.id === s.id ? " active" : "");
      const solved = isSetSolved(s);
      const bm = state.bookmarks[s.id] ? "★ " : "";
      btn.innerHTML = `
        <div class="set-item-top">
          <span>${bm}${getYear(s)}학년도 · ${s.domain}</span>
          <span>Lv.${s.tier}</span>
        </div>
        <div class="set-item-title">${escapeHtml(s.title)}</div>
        <div class="set-item-meta">
          <span class="pill">${s.questions?.length || 0}문항</span>
          ${solved ? '<span class="pill solved">완료</span>' : ""}
        </div>
      `;
      btn.addEventListener("click", () => {
        selectSet(s.id);
        if (isMobileDrawer() && els.sidebar && !els.sidebar.classList.contains("collapsed")) {
          setSidebarCollapsed(true);
        }
      });
      els.setList.appendChild(btn);
    });
  }

  function selectSet(setId) {
    const found = SETS.find((s) => s.id === setId);
    if (!found) return;
    currentSet = found;
    state.lastSetId = setId;
    saveState();

    allSummariesOpen = false;
    coreCopyVisible = false;
    els.btnToggleAllSummaries.classList.remove("active");
    els.btnToggleAllSummaries.textContent = "📝 문단 요약 전체";
    els.btnToggleCoreCopy.classList.remove("core-active");
    els.btnToggleCoreCopy.textContent = "✍️ 필사 핵심 표시";
    els.coreCopyInfo.textContent = "";

    els.setDomain.textContent = found.domain;
    els.setTier.textContent = `Lv.${found.tier}`;
    els.setSource.textContent = found.source;
    els.setTitle.textContent = found.title;
    updateBookmarkBtn();

    currentCoreInfo = analyzeCoreCopyTargets(found);
    renderPassage(found);
    clearEvidenceHighlight();
    renderQuestions(found);
    renderQaCards(found);
    renderGuide(found);
    renderSetList();

    els.passageScroll.scrollTop = 0;
    requestAnimationFrame(() => resizeCanvas());
  }

  function updateBookmarkBtn() {
    if (!currentSet) return;
    els.btnBookmark.textContent = state.bookmarks[currentSet.id] ? "★" : "☆";
  }

  function renderPassage(setObj) {
    els.passageBody.innerHTML = "";
    const summaryMap = buildParagraphSummaries(setObj);

    (setObj.passage || []).forEach((p) => {
      const block = document.createElement("div");
      block.className = "para-block";
      block.dataset.para = p.paragraph;

      // 좌측: 문단 번호 + 개별 한 줄 요약 토글 버튼
      const side = document.createElement("div");
      side.className = "para-side";

      const num = document.createElement("div");
      num.className = "para-num";
      num.textContent = p.paragraph;

      const sumBtn = document.createElement("button");
      sumBtn.className = "para-sum-btn";
      sumBtn.textContent = "요약";
      sumBtn.title = `${p.paragraph}문단 한 줄 요약 보기/숨기기`;

      side.appendChild(num);
      side.appendChild(sumBtn);

      // 우측: 필사 핵심 배지 + 본문 + 한 줄 요약 박스
      const content = document.createElement("div");
      content.className = "para-content";

      const badgeRow = document.createElement("div");
      badgeRow.className = "core-badge-row";
      badgeRow.innerHTML = `<span class="core-badge">✍️ 필사 핵심 문단</span><span class="core-reason">${escapeHtml(currentCoreInfo.reasons[p.paragraph] || "")}</span>`;
      content.appendChild(badgeRow);

      const textWrap = document.createElement("div");
      textWrap.className = "para-text";
      (p.sentences || []).forEach((s) => {
        const span = document.createElement("span");
        span.className = "sentence";
        span.dataset.idx = s.idx;
        span.textContent = s.text + " ";
        textWrap.appendChild(span);
      });
      content.appendChild(textWrap);

      const sumBox = document.createElement("div");
      sumBox.className = "para-summary-box hidden";
      sumBox.innerHTML = `<span class="para-summary-label">${p.paragraph}문단 요약</span>${escapeHtml(summaryMap[p.paragraph] || "")}`;
      content.appendChild(sumBox);

      sumBtn.addEventListener("click", () => {
        const isHidden = sumBox.classList.toggle("hidden");
        sumBtn.classList.toggle("open", !isHidden);
        requestAnimationFrame(() => resizeCanvas());
      });

      block.appendChild(side);
      block.appendChild(content);
      els.passageBody.appendChild(block);
    });
  }

  function highlightEvidence(indices, sourceBtn) {
    const isToggleOff = sourceBtn && sourceBtn.classList.contains("ev-active");
    clearEvidenceHighlight();
    if (isToggleOff || !indices || !indices.length) return;
    let firstEl = null;
    indices.forEach((idx) => {
      const el = els.passageBody.querySelector(`.sentence[data-idx="${idx}"]`);
      if (el) {
        el.classList.add("evidence-hi");
        if (!firstEl) firstEl = el;
      }
    });
    if (!firstEl) return;
    if (sourceBtn) sourceBtn.classList.add("ev-active");
    if (els.btnClearEvidence) els.btnClearEvidence.classList.remove("hidden");
    firstEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function renderQuestions(setObj) {
    const qs = setObj.questions || [];
    els.qCountBadge.textContent = qs.length;
    els.tabQuestions.innerHTML = "";

    qs.forEach((q) => {
      const key = `${setObj.id}_${q.q_num}`;
      const chosen = state.answers[key];
      const isChecked = !!state.checked[key];

      const card = document.createElement("div");
      card.className = "card";

      let html = `
        <div class="q-header">
          <span class="q-num">${q.q_num}번</span>
          <span>${q.skill_level || ""} · ${escapeHtml(q.q_type || "")}</span>
        </div>
        <div class="q-prompt">${escapeHtml(q.prompt)}</div>
      `;
      if (q.box_text) {
        html += `<div class="box-text">${escapeHtml(q.box_text)}</div>`;
      }
      card.innerHTML = html;

      const choicesDiv = document.createElement("div");
      choicesDiv.className = "choices";
      const circleNums = ["", "①", "②", "③", "④", "⑤"];

      (q.choices || []).forEach((c) => {
        const cBtn = document.createElement("button");
        cBtn.className = "choice-btn";
        if (chosen === c.num) cBtn.classList.add("selected");
        if (isChecked) {
          if (c.num === q.answer) cBtn.classList.add("correct");
          else if (chosen === c.num) cBtn.classList.add("wrong");
        }
        const trapHtml = isChecked && c.trap_tag ? `<span class="trap-chip">${escapeHtml(c.trap_tag)}</span>` : "";
        cBtn.innerHTML = `<span>${circleNums[c.num] || c.num}</span><span>${escapeHtml(c.text)}${trapHtml}</span>`;
        cBtn.addEventListener("click", () => {
          state.answers[key] = c.num;
          saveState();
          renderQuestions(setObj);
        });
        choicesDiv.appendChild(cBtn);
      });
      card.appendChild(choicesDiv);

      const actions = document.createElement("div");
      actions.className = "q-actions";

      const checkBtn = document.createElement("button");
      checkBtn.className = "primary-btn";
      checkBtn.textContent = isChecked ? "다시 풀기" : "정답 확인";
      checkBtn.addEventListener("click", () => {
        if (isChecked) {
          delete state.checked[key];
          delete state.answers[key];
        } else {
          state.checked[key] = true;
        }
        saveState();
        renderQuestions(setObj);
        renderProgressSummary();
        renderSetList();
      });
      actions.appendChild(checkBtn);

      if (q.evidence_idx && q.evidence_idx.length) {
        const evBtn = document.createElement("button");
        evBtn.className = "secondary-btn";
        evBtn.textContent = "🔎 근거 문장 보기";
        evBtn.addEventListener("click", () => highlightEvidence(q.evidence_idx, evBtn));
        actions.appendChild(evBtn);
      }

      card.appendChild(actions);

      if (isChecked) {
        const ok = chosen === q.answer;
        const ex = document.createElement("div");
        ex.className = `explain-box ${ok ? "ok" : "no"}`;
        ex.innerHTML = `<strong>${ok ? "정답입니다!" : `오답입니다. (정답: ${circleNums[q.answer] || q.answer})`}</strong><br/>${escapeHtml(q.explanation || "")}`;
        card.appendChild(ex);
      }

      els.tabQuestions.appendChild(card);
    });
  }

  function renderQaCards(setObj) {
    const cards = setObj.qa_cards || [];
    els.qaCountBadge.textContent = cards.length;
    els.tabQa.innerHTML = "";

    cards.forEach((item, i) => {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="q-header"><span class="q-num">Q${i + 1}</span><span>핵심 이해 점검</span></div>
        <div class="qa-card-q">${escapeHtml(item.q)}</div>
      `;
      const btnRow = document.createElement("div");
      btnRow.className = "q-actions";

      const toggleBtn = document.createElement("button");
      toggleBtn.className = "primary-btn";
      toggleBtn.textContent = "정답 보기";

      const ansDiv = document.createElement("div");
      ansDiv.className = "qa-card-a hidden";
      ansDiv.textContent = item.a;

      toggleBtn.addEventListener("click", () => {
        const hidden = ansDiv.classList.toggle("hidden");
        toggleBtn.textContent = hidden ? "정답 보기" : "정답 숨기기";
      });
      btnRow.appendChild(toggleBtn);

      if (item.evidence_idx && item.evidence_idx.length) {
        const evBtn = document.createElement("button");
        evBtn.className = "secondary-btn";
        evBtn.textContent = "🔎 근거 문장";
        evBtn.addEventListener("click", () => highlightEvidence(item.evidence_idx, evBtn));
        btnRow.appendChild(evBtn);
      }

      card.appendChild(btnRow);
      card.appendChild(ansDiv);
      els.tabQa.appendChild(card);
    });
  }

  function renderGuide(setObj) {
    const g = setObj.passage_guide || {};
    els.tabGuide.innerHTML = `
      <div class="card">
        <h3 class="guide-section-title">📌 핵심 요약</h3>
        <div style="font-size:14px; line-height:1.7;">${escapeHtml(g.summary || "")}</div>
      </div>
      <div class="card">
        <h3 class="guide-section-title">🧱 문단별 전개 구조</h3>
        <ul class="guide-list">
          ${(g.structure || []).map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
        </ul>
      </div>
      <div class="card">
        <h3 class="guide-section-title">🔑 핵심 개념·용어</h3>
        ${(g.keywords || []).map((k) => `<div class="kw-item"><span class="kw-term">${escapeHtml(k.term)}</span>: ${escapeHtml(k.desc)}</div>`).join("")}
      </div>
      <div class="card">
        <h3 class="guide-section-title">💡 실전 문해력 인사이트</h3>
        <div style="font-size:14px; line-height:1.7;">${escapeHtml(g.takeaway || "")}</div>
      </div>
    `;
  }

  function resizeCanvas() {
    const stage = els.passageStage;
    const canvas = els.inkCanvas;
    if (!stage || !canvas) return;
    const w = stage.scrollWidth;
    const h = stage.scrollHeight;
    if (!w || !h) return;

    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    redrawCanvas();
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function getCharRect(textNode, c) {
    const len = textNode.length;
    if (!len) return null;
    const idx = Math.max(0, Math.min(c, len - 1));
    measureRange.setStart(textNode, idx);
    measureRange.setEnd(textNode, Math.min(idx + 1, len));
    let rect = measureRange.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && idx > 0) {
      measureRange.setStart(textNode, idx - 1);
      measureRange.setEnd(textNode, idx);
      rect = measureRange.getBoundingClientRect();
    }
    return rect;
  }

  function rectDistance(rect, x, y) {
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    return Math.hypot(dx, dy);
  }

  // 필기 좌표를 "문장의 특정 글자"에 고정하기 위한 레이아웃 스냅샷
  function buildStrokeLayout() {
    const sentences = [];
    els.passageBody.querySelectorAll(".sentence").forEach((span) => {
      const rects = Array.from(span.getClientRects());
      if (!rects.length || !span.firstChild) return;
      sentences.push({ idx: span.dataset.idx, textNode: span.firstChild, rects });
    });
    const blocks = [];
    els.passageBody.querySelectorAll(".para-block").forEach((block) => {
      blocks.push({ key: "p" + block.dataset.para, el: block, rect: block.getBoundingClientRect() });
    });
    let title = null;
    if (els.setTitle) {
      const r = els.setTitle.getBoundingClientRect();
      if (r.width || r.height) title = { key: "t", el: els.setTitle, rect: r };
    }
    return { sentences, blocks, title };
  }

  function findCharAnchor(sentence, lineRect, clientX, clientY) {
    const textNode = sentence.textNode;
    if (!textNode || !textNode.length) return null;
    const len = textNode.length;
    const lineTop = lineRect.top;

    // 해당 줄의 첫 글자 찾기
    let lo = 0;
    let hi = len - 1;
    let first = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = getCharRect(textNode, mid);
      if (!r) break;
      if (r.top < lineTop - 3) lo = mid + 1;
      else {
        first = mid;
        hi = mid - 1;
      }
    }
    if (first < 0) first = 0;

    // 해당 줄의 마지막 글자 찾기
    lo = first;
    hi = len - 1;
    let last = first;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = getCharRect(textNode, mid);
      if (!r) break;
      if (Math.abs(r.top - lineTop) <= 3) {
        last = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    // 클릭 x좌표에서 가장 가까운 글자 찾기
    let best = first;
    let bestDist = Infinity;
    lo = first;
    hi = last;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = getCharRect(textNode, mid);
      if (!r) break;
      const d = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      if (d < bestDist) {
        bestDist = d;
        best = mid;
      }
      if (d === 0) break;
      if (clientX < r.left) hi = mid - 1;
      else lo = mid + 1;
    }

    const r = getCharRect(textNode, best);
    if (!r) return null;
    return { i: sentence.idx, c: best, x: round1(clientX - r.left), y: round1(clientY - r.top) };
  }

  function findAnchor(clientX, clientY, layout) {
    if (!layout) return { b: "t", x: round1(clientX), y: round1(clientY) };

    let bestSent = null;
    let bestLineRect = null;
    let bestDist = Infinity;
    layout.sentences.forEach((s) => {
      s.rects.forEach((r) => {
        const d = rectDistance(r, clientX, clientY);
        if (d < bestDist) {
          bestDist = d;
          bestSent = s;
          bestLineRect = r;
        }
      });
    });

    let bestBlock = null;
    let bestBlockDist = Infinity;
    const blockCandidates = layout.title ? [layout.title, ...layout.blocks] : layout.blocks;
    blockCandidates.forEach((b) => {
      const d = rectDistance(b.rect, clientX, clientY);
      if (d < bestBlockDist) {
        bestBlockDist = d;
        bestBlock = b;
      }
    });

    // 글자 위(또는 바로 근처)면 글자 앵커, 여백이면 문단/제목 앵커
    if (bestSent && (bestDist <= 14 || bestDist <= bestBlockDist)) {
      const a = findCharAnchor(bestSent, bestLineRect, clientX, clientY);
      if (a) return a;
    }
    if (bestBlock) {
      return { b: bestBlock.key, x: round1(clientX - bestBlock.rect.left), y: round1(clientY - bestBlock.rect.top) };
    }
    return { b: "t", x: round1(clientX), y: round1(clientY) };
  }

  function resolveAnchor(anchor, info) {
    if (anchor.i !== undefined) {
      const span = info.sentenceMap.get(String(anchor.i));
      if (span && span.firstChild) {
        const key = anchor.i + "|" + anchor.c;
        let r = info.charCache.get(key);
        if (r === undefined) {
          r = getCharRect(span.firstChild, anchor.c);
          info.charCache.set(key, r);
        }
        if (r) {
          return {
            x: ((r.left - info.canvasRect.left) + anchor.x) * info.sx,
            y: ((r.top - info.canvasRect.top) + anchor.y) * info.sy,
          };
        }
      }
      return { x: anchor.x * info.sx, y: anchor.y * info.sy };
    }
    const el = anchor.b === "t" ? els.setTitle : info.blockMap.get(anchor.b);
    if (el) {
      const r = el.getBoundingClientRect();
      return {
        x: ((r.left - info.canvasRect.left) + anchor.x) * info.sx,
        y: ((r.top - info.canvasRect.top) + anchor.y) * info.sy,
      };
    }
    return { x: anchor.x * info.sx, y: anchor.y * info.sy };
  }

  function getLegacyImage(setId, dataUrl) {
    let img = legacyImageCache[setId];
    if (img && img.dataset.src === dataUrl) return img;
    img = new Image();
    img.dataset.src = dataUrl;
    img.onload = () => {
      if (currentSet && currentSet.id === setId && state.drawings && state.drawings[setId] === dataUrl) {
        redrawCanvas();
      }
    };
    img.src = dataUrl;
    legacyImageCache[setId] = img;
    return img;
  }

  // 이전 버전(비트맵) 필기를 본문 줄에 묶어 두기 위한 행(row) 매핑.
  // 저장된 이미지는 픽셀 좌표만 있으므로, 기준 레이아웃에서 각 행이 속한
  // 문장을 찾아 두고, 레이아웃이 바뀌면 그 문장의 이동량만큼 행을 옮겨 그린다.
  function buildLegacyMap(setId, img) {
    const cached = legacyMapCache[setId];
    if (cached && cached.src === img.dataset.src) return cached;

    const off = document.createElement("canvas");
    off.width = img.naturalWidth;
    off.height = img.naturalHeight;
    const octx = off.getContext("2d", { willReadFrequently: true });
    octx.drawImage(img, 0, 0);
    let data;
    try {
      data = octx.getImageData(0, 0, off.width, off.height).data;
    } catch (_) {
      return null;
    }

    // 기준 레이아웃은 '필사 핵심 표시'를 끈 기본 상태로 측정한다.
    const coreBlocks = Array.from(els.passageBody.querySelectorAll(".para-block.core-copy"));
    coreBlocks.forEach((b) => b.classList.remove("core-copy"));
    const layout = buildStrokeLayout();
    coreBlocks.forEach((b) => b.classList.add("core-copy"));

    const canvas = els.inkCanvas;
    const canvasRect = canvas.getBoundingClientRect();
    const sy = canvasRect.height ? canvas.height / canvasRect.height : 1;
    const sentTops = new Map();
    layout.sentences.forEach((s) => sentTops.set(s.idx, s.rects[0].top));

    const bands = [];
    let current = null;
    for (let y = 0; y < off.height; y++) {
      let hasContent = false;
      const rowOffset = y * off.width * 4;
      for (let x = 0; x < off.width; x++) {
        if (data[rowOffset + x * 4 + 3] > 4) {
          hasContent = true;
          break;
        }
      }
      if (!hasContent) {
        current = null;
        continue;
      }

      const clientY = canvasRect.top + y / sy;
      let bestIdx = null;
      let bestDist = Infinity;
      layout.sentences.forEach((s) => {
        s.rects.forEach((r) => {
          const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = s.idx;
          }
        });
      });

      if (bestIdx && bestDist <= 40) {
        if (!current || current.i !== bestIdx) {
          current = { i: bestIdx, sy: y, sh: 1, offset: clientY - sentTops.get(bestIdx) };
          bands.push(current);
        } else {
          current.sh = y - current.sy + 1;
        }
      } else {
        current = null;
      }
    }

    const map = { src: img.dataset.src, bands, width: off.width, height: off.height };
    legacyMapCache[setId] = map;
    return map;
  }

  function drawLegacyBitmap(ctx, setId, img) {
    const map = buildLegacyMap(setId, img);
    if (!map || !map.bands.length) {
      ctx.drawImage(img, 0, 0);
      return;
    }
    const canvas = els.inkCanvas;
    const canvasRect = canvas.getBoundingClientRect();
    const sy = canvasRect.height ? canvas.height / canvasRect.height : 1;
    const sentenceMap = new Map();
    els.passageBody.querySelectorAll(".sentence").forEach((span) => {
      sentenceMap.set(String(span.dataset.idx), span);
    });

    map.bands.forEach((band) => {
      const span = sentenceMap.get(String(band.i));
      const rects = span ? span.getClientRects() : null;
      let destY;
      if (rects && rects.length) {
        destY = (rects[0].top - canvasRect.top) * sy + band.offset * sy;
      } else {
        destY = band.sy;
      }
      ctx.drawImage(img, 0, band.sy, map.width, band.sh, 0, destY, canvas.width, band.sh);
    });
  }

  function redrawCanvas() {
    const canvas = els.inkCanvas;
    const ctx = canvas.getContext("2d");
    const canvasRect = canvas.getBoundingClientRect();
    const sx = canvasRect.width ? canvas.width / canvasRect.width : 1;
    const sy = canvasRect.height ? canvas.height / canvasRect.height : 1;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!currentSet) return;

    // 이전 버전에서 저장된 비트맵 필기(있는 경우)를 먼저 그림
    const legacy = state.drawings[currentSet.id];
    if (legacy) {
      const img = getLegacyImage(currentSet.id, legacy);
      if (img.complete && img.naturalWidth) drawLegacyBitmap(ctx, currentSet.id, img);
    }

    const strokes = state.strokes[currentSet.id] || [];
    if (!strokes.length) return;

    const sentenceMap = new Map();
    els.passageBody.querySelectorAll(".sentence").forEach((span) => {
      sentenceMap.set(String(span.dataset.idx), span);
    });
    const blockMap = new Map();
    els.passageBody.querySelectorAll(".para-block").forEach((block) => {
      blockMap.set("p" + block.dataset.para, block);
    });
    const info = { canvasRect, sx, sy, sentenceMap, blockMap, charCache: new Map() };

    strokes.forEach((stroke) => {
      if (!stroke.points || stroke.points.length < 2) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (stroke.tool === "eraser") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.lineWidth = 20;
      } else if (stroke.tool === "highlighter") {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = stroke.color || "#e11d48";
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 16;
      } else {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = stroke.color || "#e11d48";
        ctx.globalAlpha = 1.0;
        ctx.lineWidth = 2.4;
      }
      ctx.beginPath();
      let started = false;
      stroke.points.forEach((anchor) => {
        const p = resolveAnchor(anchor, info);
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      });
      ctx.stroke();
      ctx.restore();
    });
  }

  function getSnappedEndPoint(sx, sy, ex, ey) {
    const dx = ex - sx;
    const dy = ey - sy;
    // 텍스트 줄에 맞추기 쉽도록 수평 ±15도 이내면 완벽한 수평 일직선으로 스냅
    const angle = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
    if (angle < 15 || angle > 165) {
      return { x: ex, y: sy };
    }
    // 수직 ±10도 이내면 수직 직선으로 스냅
    if (Math.abs(angle - 90) < 10) {
      return { x: sx, y: ey };
    }
    return { x: ex, y: ey };
  }

  function setupCanvasDrawing() {
    const canvas = els.inkCanvas;
    const ctx = canvas.getContext("2d");
    let strokeStartClient = null;

    function getPt(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (canvas.width / rect.width),
        y: (e.clientY - rect.top) * (canvas.height / rect.height),
      };
    }

    function clientToCanvas(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left) * (canvas.width / rect.width),
        y: (clientY - rect.top) * (canvas.height / rect.height),
      };
    }

    function styleStroke(c) {
      c.lineCap = "round";
      c.lineJoin = "round";
      if (currentTool === "eraser") {
        c.globalCompositeOperation = "destination-out";
        c.lineWidth = 20;
      } else if (currentTool === "highlighter") {
        c.globalCompositeOperation = "source-over";
        c.strokeStyle = els.penColor.value;
        c.globalAlpha = 0.25;
        c.lineWidth = 16;
      } else {
        c.globalCompositeOperation = "source-over";
        c.strokeStyle = els.penColor.value;
        c.globalAlpha = 1.0;
        c.lineWidth = 2.4;
      }
    }

    function isStraightActive() {
      return (
        (currentTool === "pen" || currentTool === "highlighter") &&
        (straightLineMode || shiftDown)
      );
    }

    function drawStraightPreview(startClient, endClient) {
      const a = clientToCanvas(startClient.x, startClient.y);
      const b = clientToCanvas(endClient.x, endClient.y);
      redrawCanvas();
      ctx.save();
      styleStroke(ctx);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    canvas.addEventListener("pointerdown", (e) => {
      if (currentTool === "scroll") return;
      isDrawing = true;
      canvas.setPointerCapture(e.pointerId);
      lastPt = getPt(e);
      strokeLayout = buildStrokeLayout();
      strokeScrollTop = els.passageScroll.scrollTop;
      lastAnchorClient = { x: e.clientX, y: e.clientY };
      strokeStartClient = { x: e.clientX, y: e.clientY };
      currentStroke = {
        tool: currentTool,
        color: els.penColor.value,
        points: [findAnchor(e.clientX, e.clientY, strokeLayout)],
        straight: isStraightActive(),
      };
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!isDrawing || currentTool === "scroll") return;

      if (els.passageScroll.scrollTop !== strokeScrollTop) {
        strokeLayout = buildStrokeLayout();
        strokeScrollTop = els.passageScroll.scrollTop;
      }

      const straight = isStraightActive();
      if (straight && currentStroke && strokeStartClient) {
        // 직선 모드: 시작점 → (수평/수직 보정된) 현재점까지 한 번에 미리보기
        const startClient = strokeStartClient;
        const snapped = getSnappedEndPoint(startClient.x, startClient.y, e.clientX, e.clientY);
        currentStroke.straight = true;
        currentStroke.points = [
          findAnchor(startClient.x, startClient.y, strokeLayout),
          findAnchor(snapped.x, snapped.y, strokeLayout),
        ];
        drawStraightPreview(startClient, snapped);
        lastPt = getPt(e);
        return;
      }

      const pt = getPt(e);
      ctx.save();
      styleStroke(ctx);
      ctx.beginPath();
      ctx.moveTo(lastPt.x, lastPt.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      ctx.restore();
      lastPt = pt;

      if (currentStroke) {
        const dx = e.clientX - lastAnchorClient.x;
        const dy = e.clientY - lastAnchorClient.y;
        if (dx * dx + dy * dy >= 4) {
          currentStroke.points.push(findAnchor(e.clientX, e.clientY, strokeLayout));
          lastAnchorClient = { x: e.clientX, y: e.clientY };
        }
      }
    });

    const endDraw = (e) => {
      if (!isDrawing) return;
      isDrawing = false;
      lastPt = null;
      let savedStraight = false;
      if (currentStroke) {
        const hasEnd = e && typeof e.clientX === "number" && strokeStartClient;
        if (currentStroke.straight) {
          savedStraight = true;
          if (hasEnd) {
            if (els.passageScroll.scrollTop !== strokeScrollTop) {
              strokeLayout = buildStrokeLayout();
              strokeScrollTop = els.passageScroll.scrollTop;
            }
            const startClient = strokeStartClient;
            const snapped = getSnappedEndPoint(startClient.x, startClient.y, e.clientX, e.clientY);
            const startAnchor = findAnchor(startClient.x, startClient.y, strokeLayout);
            const endAnchor = findAnchor(snapped.x, snapped.y, strokeLayout);
            const moved = Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y);
            currentStroke.points = moved >= 1 ? [startAnchor, endAnchor] : [startAnchor];
          }
        } else if (hasEnd) {
          const dx = e.clientX - lastAnchorClient.x;
          const dy = e.clientY - lastAnchorClient.y;
          if (dx * dx + dy * dy >= 1) {
            currentStroke.points.push(findAnchor(e.clientX, e.clientY, strokeLayout));
          }
        }
        if (currentStroke.points.length >= 2 && currentSet) {
          if (!state.strokes[currentSet.id]) state.strokes[currentSet.id] = [];
          state.strokes[currentSet.id].push(currentStroke);
          saveState();
          // 직선 미리보기는 저장된 벡터 획으로 다시 그려 정확히 고정한다.
          if (savedStraight) redrawCanvas();
        } else if (savedStraight) {
          redrawCanvas();
        }
      }
      currentStroke = null;
      strokeLayout = null;
      lastAnchorClient = null;
      strokeStartClient = null;
    };

    canvas.addEventListener("pointerup", endDraw);
    canvas.addEventListener("pointercancel", endDraw);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  init();
})();
