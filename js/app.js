(() => {
  const SETS = Array.isArray(window.CSAT_SETS) ? window.CSAT_SETS : [];
  const STORAGE_KEY = "literacy_app_state_v1";

  const state = loadState();
  let filteredSets = [...SETS];
  let currentSet = null;
  let currentTool = "scroll";
  let straightLineMode = false;
  let isDrawing = false;
  let startPt = null;
  let lastPt = null;
  let strokeBaseImage = null;
  let allSummariesOpen = false;
  let coreCopyVisible = false;
  let currentCoreInfo = { paraNums: [], sentIdxs: [], reasons: {} };
  let activeEvidenceKey = null;

  const els = {
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    workspace: document.querySelector(".workspace"),
    btnSidebarToggle: document.getElementById("btnSidebarToggle"),
    btnSidebarClose: document.getElementById("btnSidebarClose"),
    btnFilterCollapse: document.getElementById("btnFilterCollapse"),
    filterControls: document.getElementById("filterControls"),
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
    btnStraightLine: document.getElementById("btnStraightLine"),
    btnBookmark: document.getElementById("btnBookmark"),
    btnClearCanvas: document.getElementById("btnClearCanvas"),
    btnToggleAllSummaries: document.getElementById("btnToggleAllSummaries"),
    btnToggleCoreCopy: document.getElementById("btnToggleCoreCopy"),
    btnClearEvidence: document.getElementById("btnClearEvidence"),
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
      fontSize: 17,
      dark: false,
      lastSetId: null,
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

    // 태블릿/모바일(1080px 이하)에서는 사이드바를 기본 닫힘 상태로 시작
    if (window.innerWidth <= 1080) {
      els.sidebar.classList.add("collapsed");
    }
    bindEvents();
    applyFilters();

    const initial = SETS.find((s) => s.id === state.lastSetId) || SETS[0];
    if (initial) selectSet(initial.id);
  }

  function bindEvents() {
    function syncBackdrop() {
      const isOpen = !els.sidebar.classList.contains("collapsed");
      const show = isOpen && window.innerWidth <= 1080;
      if (els.sidebarBackdrop) els.sidebarBackdrop.classList.toggle("show", show);
    }

    els.btnSidebarToggle.addEventListener("click", () => {
      els.sidebar.classList.toggle("collapsed");
      syncBackdrop();
      setTimeout(() => resizeCanvas(), 240);
    });

    if (els.sidebarBackdrop) {
      els.sidebarBackdrop.addEventListener("click", () => {
        els.sidebar.classList.add("collapsed");
        syncBackdrop();
      });
    }

    if (els.btnSidebarClose) {
      els.btnSidebarClose.addEventListener("click", () => {
        els.sidebar.classList.add("collapsed");
        syncBackdrop();
        setTimeout(() => resizeCanvas(), 240);
      });
    }

    if (els.btnFilterCollapse && els.filterControls) {
      els.btnFilterCollapse.addEventListener("click", () => {
        const isCollapsed = els.filterControls.classList.toggle("collapsed");
        els.btnFilterCollapse.textContent = isCollapsed ? "필터 펼치기 ▼" : "필터 접기 ▲";
      });
    }

    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.view;
        document.querySelectorAll("[data-view]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        els.workspace.classList.remove("view-passage", "view-study");
        if (mode === "passage") els.workspace.classList.add("view-passage");
        if (mode === "study") els.workspace.classList.add("view-study");
        setTimeout(() => resizeCanvas(), 120);
      });
    });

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

    // 근거 문장 하이라이트 해제 버튼
    if (els.btnClearEvidence) {
      els.btnClearEvidence.addEventListener("click", () => clearEvidence());
    }

    document.querySelectorAll("[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentTool = btn.dataset.tool;
        document.querySelectorAll("[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        els.inkCanvas.classList.toggle("drawing", currentTool !== "scroll");
      });
    });

    if (els.btnStraightLine) {
      els.btnStraightLine.addEventListener("click", () => {
        straightLineMode = !straightLineMode;
        els.btnStraightLine.classList.toggle("active", straightLineMode);
        // 읽기 모드에서 직선 버튼을 누르면 자동으로 형광펜 모드로 전환
        if (straightLineMode && currentTool === "scroll") {
          currentTool = "highlighter";
          document.querySelectorAll("[data-tool]").forEach((b) => {
            b.classList.toggle("active", b.dataset.tool === "highlighter");
          });
          els.inkCanvas.classList.add("drawing");
        }
      });
    }

    els.btnClearCanvas.addEventListener("click", () => {
      if (!currentSet) return;
      const ctx = els.inkCanvas.getContext("2d");
      ctx.clearRect(0, 0, els.inkCanvas.width, els.inkCanvas.height);
      delete state.drawings[currentSet.id];
      saveState();
    });

    setupCanvasDrawing();
    window.addEventListener("resize", () => resizeCanvas());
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
      btn.addEventListener("click", () => selectSet(s.id));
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
    activeEvidenceKey = null;
    if (els.btnClearEvidence) els.btnClearEvidence.classList.add("hidden");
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
    renderQuestions(found);
    renderQaCards(found);
    renderGuide(found);
    renderSetList();

    if (window.innerWidth <= 1080) {
      els.sidebar.classList.add("collapsed");
      if (els.sidebarBackdrop) els.sidebarBackdrop.classList.remove("show");
    }
    els.passageScroll.scrollTop = 0;
    requestAnimationFrame(() => resizeCanvas(true));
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

  function syncEvidenceButtons() {
    document.querySelectorAll(".ev-toggle-btn").forEach((btn) => {
      const isAct = activeEvidenceKey && btn.dataset.evKey === activeEvidenceKey;
      btn.classList.toggle("ev-active", !!isAct);
      btn.textContent = isAct ? "✕ 근거 해제" : (btn.dataset.evLabel || "🔎 근거 문장");
    });
    if (els.btnClearEvidence) {
      els.btnClearEvidence.classList.toggle("hidden", !activeEvidenceKey);
    }
  }

  function clearEvidence() {
    activeEvidenceKey = null;
    document.querySelectorAll(".sentence.evidence-hi").forEach((el) => el.classList.remove("evidence-hi"));
    syncEvidenceButtons();
  }

  function highlightEvidence(indices, evKey = null) {
    if (evKey && activeEvidenceKey === evKey) {
      clearEvidence();
      return;
    }
    document.querySelectorAll(".sentence.evidence-hi").forEach((el) => el.classList.remove("evidence-hi"));
    if (!indices || !indices.length) {
      clearEvidence();
      return;
    }
    activeEvidenceKey = evKey || indices.join(",");
    let firstEl = null;
    indices.forEach((idx) => {
      const el = els.passageBody.querySelector(`.sentence[data-idx="${idx}"]`);
      if (el) {
        el.classList.add("evidence-hi");
        if (!firstEl) firstEl = el;
      }
    });
    syncEvidenceButtons();
    if (firstEl) {
      firstEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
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
        const evKey = `q_${setObj.id}_${q.q_num}`;
        const evBtn = document.createElement("button");
        evBtn.className = "secondary-btn ev-toggle-btn";
        evBtn.dataset.evKey = evKey;
        evBtn.dataset.evLabel = "🔎 근거 문장 보기";
        const isAct = activeEvidenceKey === evKey;
        evBtn.classList.toggle("ev-active", isAct);
        evBtn.textContent = isAct ? "✕ 근거 해제" : "🔎 근거 문장 보기";
        evBtn.addEventListener("click", () => highlightEvidence(q.evidence_idx, evKey));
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
        const evKey = `qa_${setObj.id}_${i}`;
        const evBtn = document.createElement("button");
        evBtn.className = "secondary-btn ev-toggle-btn";
        evBtn.dataset.evKey = evKey;
        evBtn.dataset.evLabel = "🔎 근거 문장";
        const isAct = activeEvidenceKey === evKey;
        evBtn.classList.toggle("ev-active", isAct);
        evBtn.textContent = isAct ? "✕ 근거 해제" : "🔎 근거 문장";
        evBtn.addEventListener("click", () => highlightEvidence(item.evidence_idx, evKey));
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

  function resizeCanvas(restore = false) {
    const stage = els.passageStage;
    const canvas = els.inkCanvas;
    if (!stage || !canvas) return;
    const w = stage.scrollWidth;
    const h = stage.scrollHeight;
    if (!w || !h) return;

    const prevData = !restore ? canvas.toDataURL() : null;
    canvas.width = w;
    canvas.height = h;

    const src = restore && currentSet ? state.drawings[currentSet.id] : prevData;
    if (src) {
      const img = new Image();
      img.onload = () => {
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
      };
      img.src = src;
    }
  }

  function setupCanvasDrawing() {
    const canvas = els.inkCanvas;
    const ctx = canvas.getContext("2d");

    function getPt(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (canvas.width / rect.width),
        y: (e.clientY - rect.top) * (canvas.height / rect.height),
      };
    }

    function snapStraightPoint(from, to) {
      const dx = Math.abs(to.x - from.x);
      const dy = Math.abs(to.y - from.y);
      // 수평/수직에 가까우면 반듯하게 자동 보정 (밑줄·형광펜 칠하기 최적화)
      if (dx > 12 && dy <= 18) return { x: to.x, y: from.y };
      if (dy > 12 && dx <= 14) return { x: from.x, y: to.y };
      return to;
    }

    function strokeSegment(from, to) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (currentTool === "eraser") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.lineWidth = 20;
      } else if (currentTool === "highlighter") {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = els.penColor.value;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 16;
      } else {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = els.penColor.value;
        ctx.globalAlpha = 1.0;
        ctx.lineWidth = 2.4;
      }
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.restore();
    }

    canvas.addEventListener("pointerdown", (e) => {
      if (currentTool === "scroll") return;
      isDrawing = true;
      canvas.setPointerCapture(e.pointerId);
      const pt = getPt(e);
      startPt = pt;
      lastPt = pt;
      if ((straightLineMode || e.shiftKey) && (currentTool === "pen" || currentTool === "highlighter")) {
        strokeBaseImage = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } else {
        strokeBaseImage = null;
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!isDrawing || currentTool === "scroll") return;
      const pt = getPt(e);
      const useStraight = (straightLineMode || e.shiftKey) && (currentTool === "pen" || currentTool === "highlighter");

      if (useStraight && strokeBaseImage && startPt) {
        ctx.putImageData(strokeBaseImage, 0, 0);
        const endPt = snapStraightPoint(startPt, pt);
        strokeSegment(startPt, endPt);
        lastPt = endPt;
      } else {
        strokeSegment(lastPt, pt);
        lastPt = pt;
      }
    });

    const endDraw = () => {
      if (!isDrawing) return;
      isDrawing = false;
      startPt = null;
      lastPt = null;
      strokeBaseImage = null;
      if (currentSet) {
        state.drawings[currentSet.id] = canvas.toDataURL();
        saveState();
      }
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
