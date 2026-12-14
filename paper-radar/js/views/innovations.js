import { el } from "../dom.js";
import {
  animateElement,
  animatePageTransition,
  animateStagger,
  createMotionScope,
  prefersReducedMotion,
} from "../motion.js";
import {
  computePagination,
  computeSteppedPage,
  DEFAULT_LIST_PAGE_SIZE,
  findPageForItemId,
  LIST_PAGE_SIZES,
  normalizePageSize,
  remapPageForSizeChange,
  scrollContainerToTop,
  syncPaginationBars,
} from "../pagination.js";
import { renderInlineRichText } from "../renderers.js";
import {
  compactSearchText,
  createDebouncedTask,
  createNeighborsDrawerControl,
  HIGH_DELTA_VERDICTS,
  matchesAxisSelection,
  matchesSearchTokens,
  normalizeAllInnovations,
  resolvePaperHref,
  splitCsvValues,
  toggleToken,
  verdictSealClass,
} from "../shared.js";

export { HIGH_DELTA_VERDICTS };

export function createEmptyInnovationFilters() {
  return {
    domains: [],
    bottlenecks: [],
    mechanisms: [],
    verdicts: [],
    query: "",
    page: 1,
    expandedIds: [],
    focusedComparison: null,
    preJumpFilterSnapshot: null,
    filterRelaxedNotice: "",
  };
}

export function parseInnovationRouteQuery(routeStr) {
  const raw = String(routeStr || "");
  const qIndex = raw.indexOf("?");
  if (qIndex < 0) return null;

  const queryString = raw.slice(qIndex + 1);
  if (!queryString.trim()) return null;

  const params = new URLSearchParams(queryString);
  const domains = splitCsvValues([...params.getAll("domain"), ...params.getAll("domains")]);
  const bottlenecks = splitCsvValues([
    ...params.getAll("bottleneck"),
    ...params.getAll("bottlenecks"),
  ]);
  const mechanisms = splitCsvValues([...params.getAll("mechanism"), ...params.getAll("mechanisms")]);
  let verdicts = splitCsvValues([...params.getAll("verdict"), ...params.getAll("verdicts")]);

  if (params.get("high_delta") === "1" || params.get("highDelta") === "true") {
    verdicts = [...HIGH_DELTA_VERDICTS];
  }

  const query = (params.get("q") || params.get("query") || "").trim();
  const focusId = (params.get("focus") || params.get("innovation") || "").trim();

  return {
    domains,
    bottlenecks,
    mechanisms,
    verdicts,
    query,
    page: 1,
    expandedIds: focusId ? [focusId] : [],
    focusedComparison: focusId ? { sourceId: "", targetId: focusId, pendingAutoPage: true } : null,
    preJumpFilterSnapshot: null,
    filterRelaxedNotice: "",
  };
}

function isHighDeltaPresetActive(verdicts) {
  if (!Array.isArray(verdicts) || verdicts.length !== HIGH_DELTA_VERDICTS.length) {
    return false;
  }
  return HIGH_DELTA_VERDICTS.every((id) => verdicts.includes(id));
}

function buildSearchCorpus(inn, lookups) {
  const parts = [
    inn.title,
    inn.sub_bottleneck,
    inn.mechanism_change,
    inn.preconditions_and_side_effects,
    inn.verdict_rationale,
    inn.code_anchor,
    inn.paper_title_zh,
    inn.paper_title_en,
    lookups.verdictNameById.get(inn.substantive_delta_verdict) || inn.substantive_delta_verdict,
  ];

  for (const dId of inn.domains || []) {
    parts.push(dId, lookups.domainNameById.get(dId) || "");
  }
  for (const bId of inn.bottleneck_tags || []) {
    const bEntry = lookups.bottleneckById.get(bId);
    parts.push(bId, bEntry?.name || "", bEntry?.name_en || "");
  }
  for (const mId of inn.mechanism_tags || []) {
    const mEntry = lookups.mechanismById.get(mId);
    parts.push(mId, mEntry?.name || "", mEntry?.name_en || "");
  }
  for (const target of inn.prior_targets || []) {
    parts.push(target.name || "", target.target_id || "", target.challenged_assumption || "");
  }
  for (const tId of inn.prior_target_ids || []) {
    parts.push(tId);
  }

  const raw = parts.filter(Boolean).join(" \n ").toLowerCase();
  const compact = parts
    .filter(Boolean)
    .map((segment) => compactSearchText(segment))
    .join(" ");
  return { raw, compact };
}

export function renderInnovationsView({
  doc,
  payload,
  filterState,
  onUpdateFilterState,
  readerState = {},
  actions,
  registerCleanup = null,
  registerStateSync = null,
  registerMount = null,
  registerPaginationHandler = null,
  onPageChanged = null,
  searchDebounceMs = 150,
}) {
  const win = doc?.defaultView || (typeof window !== "undefined" ? window : null);
  const motionScope = createMotionScope();
  let activeResultsMotionHandle = null;
  let currentReaderState = readerState || {};
  let currentPagination = null;
  let isMounted = false;
  let pendingInitialFocusScrollId = "";

  function getCurrentPageSize() {
    return normalizePageSize(
      currentReaderState.listPageSize,
      LIST_PAGE_SIZES,
      DEFAULT_LIST_PAGE_SIZE
    );
  }

  const searchDebouncer = createDebouncedTask((committedQuery) => {
    if (committedQuery !== state.query) {
      commitSearchQuery(committedQuery);
    }
  }, searchDebounceMs);

  function cancelResultsMotion() {
    if (activeResultsMotionHandle) {
      motionScope.cancel(activeResultsMotionHandle);
      activeResultsMotionHandle = null;
    }
  }

  registerCleanup?.(() => {
    searchDebouncer.cancel();
    cancelResultsMotion();
    motionScope.cancelAll();
  });
  const domains = payload.domains || [];
  const bottlenecks = payload.bottlenecks || [];
  const mechanisms = payload.mechanisms || [];
  const verdicts = payload.substantive_delta_verdicts || [];

  const lookups = {
    domainNameById: new Map(domains.map((d) => [d.id, d.name])),
    bottleneckById: new Map(bottlenecks.map((b) => [b.id, b])),
    mechanismById: new Map(mechanisms.map((m) => [m.id, m])),
    verdictNameById: new Map(verdicts.map((v) => [v.id, v.name])),
  };

  const allInnovations = normalizeAllInnovations(payload);
  const innovationsById = new Map(allInnovations.map((inn) => [inn.innovation_id, inn]));
  const searchCorpusById = new Map(
    allInnovations.map((inn) => [inn.innovation_id, buildSearchCorpus(inn, lookups)])
  );

  let state = {
    ...createEmptyInnovationFilters(),
    ...filterState,
  };

  function commitState(
    patch,
    {
      rerenderBody = true,
      syncSearchInput = false,
      animateResults = true,
      pageTransitionDirection = null,
      scrollToTop = false,
    } = {}
  ) {
    state = { ...state, ...patch };
    onUpdateFilterState?.(state);
    if (syncSearchInput && searchInput.value !== state.query) {
      searchInput.value = state.query;
    }
    if (rerenderBody) {
      renderDynamicSections({ animateResults, pageTransitionDirection, scrollToTop });
    }
  }

  function commitSearchQuery(nextQuery) {
    onPageChanged?.();
    commitState(
      {
        query: nextQuery,
        page: 1,
        preJumpFilterSnapshot: null,
        filterRelaxedNotice: "",
      },
      { rerenderBody: true, syncSearchInput: false }
    );
  }

  function flushPendingSearch({ rerenderBody = true } = {}) {
    if (!searchDebouncer.isPending()) {
      return false;
    }
    let queryChanged = false;
    searchDebouncer.flush((nextQuery) => {
      if (nextQuery === state.query) return;
      queryChanged = true;
      if (rerenderBody) {
        commitSearchQuery(nextQuery);
      } else {
        state = {
          ...state,
          query: nextQuery,
          page: 1,
          preJumpFilterSnapshot: null,
          filterRelaxedNotice: "",
        };
      }
    });
    return queryChanged;
  }

  const searchInput = el(doc, "input", {
    type: "search",
    name: "innovationQuery",
    className: "innovation-search-input",
    placeholder: "搜索中英文关键词：招式标题、子痛点、机制改动、前驱靶子、增量判据...",
    value: state.query,
    dataset: { role: "innovation-search-input" },
    onInput: (evt) => {
      searchDebouncer.schedule(String(evt.target.value ?? ""));
    },
    onKeyDown: (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault?.();
        if (!flushPendingSearch({ rerenderBody: true })) {
          const currentVal = String(searchInput.value ?? "");
          if (currentVal !== state.query) {
            commitSearchQuery(currentVal);
          }
        }
      }
    },
    onChange: () => {
      if (!flushPendingSearch({ rerenderBody: true })) {
        const currentVal = String(searchInput.value ?? "");
        if (currentVal !== state.query) {
          commitSearchQuery(currentVal);
        }
      }
    },
  });
  searchInput.value = state.query;

  const highDeltaBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    "aria-pressed": "false",
    dataset: { action: "preset-high-delta" },
    textContent: "高增量精筛（机制首创 / 跨界迁移）",
    onClick: () => {
      flushPendingSearch({ rerenderBody: false });
      const active = isHighDeltaPresetActive(state.verdicts);
      onPageChanged?.();
      commitState({
        verdicts: active ? [] : [...HIGH_DELTA_VERDICTS],
        page: 1,
        preJumpFilterSnapshot: null,
        filterRelaxedNotice: "",
      });
    },
  });

  const resetFiltersBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "reset-innovation-filters" },
    textContent: "重置筛选",
    onClick: () => {
      searchDebouncer.cancel();
      onPageChanged?.();
      commitState(createEmptyInnovationFilters(), {
        rerenderBody: true,
        syncSearchInput: true,
      });
    },
  });

  let currentMatchedPaperIds = [];

  const synthesizeFilteredBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "synthesize-filtered-innovations" },
    textContent: "横向对比命中文献（0 篇）",
    onClick: () => {
      flushPendingSearch({ rerenderBody: true });
      if (currentMatchedPaperIds.length > 0) {
        actions.onOpenSynthesis?.(currentMatchedPaperIds);
      }
    },
  });

  const presetControlsHost = el(doc, "div", { className: "innovation-toolbar-actions" }, [
    highDeltaBtn,
    synthesizeFilteredBtn,
    resetFiltersBtn,
  ]);
  const summaryHost = el(doc, "p", {
    className: "innovation-match-summary",
    dataset: { role: "innovation-match-summary" },
  });

  const toolbar = el(
    doc,
    "section",
    {
      className: "innovation-toolbar-ledger",
      "aria-label": "原子创新点全文检索与快捷筛选",
    },
    [
      el(doc, "div", { className: "innovation-search-row" }, [searchInput, presetControlsHost]),
      summaryHost,
    ]
  );

  const facetRailHost = el(doc, "aside", {
    className: "innovation-facet-rail",
    dataset: { role: "innovation-facet-rail" },
  });

  const topPaginationHost = el(doc, "div", {
    className: "innovations-pagination-host innovations-pagination-top",
    dataset: { role: "innovations-pagination-top" },
  });

  const comparisonHost = el(doc, "div", {
    className: "innovations-comparison-host",
    dataset: { role: "innovations-comparison-host" },
  });

  const resultsListEl = el(doc, "div", {
    className: "innovations-results-list",
    dataset: { role: "innovations-results-list" },
  });

  const bottomPaginationHost = el(doc, "div", {
    className: "innovations-pagination-host innovations-pagination-bottom",
    dataset: { role: "innovations-pagination-bottom" },
  });

  const streamHost = el(
    doc,
    "section",
    {
      className: "innovation-results-column",
      dataset: { role: "innovation-results-stream" },
    },
    [topPaginationHost, comparisonHost, resultsListEl, bottomPaginationHost]
  );

  function evaluateMatches(activeState) {
    const domainSet = new Set(activeState.domains || []);
    const bottleneckSet = new Set(activeState.bottlenecks || []);
    const mechanismSet = new Set(activeState.mechanisms || []);
    const verdictSet = new Set(activeState.verdicts || []);
    const queryTokens = String(activeState.query || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const matchesWithoutAxis = (omittedAxis) =>
      allInnovations.filter((inn) => {
        const corpus = searchCorpusById.get(inn.innovation_id);
        if (!matchesSearchTokens(corpus, queryTokens)) return false;
        if (omittedAxis !== "domain" && !matchesAxisSelection(inn.domains || [], domainSet)) {
          return false;
        }
        if (
          omittedAxis !== "bottleneck" &&
          !matchesAxisSelection(inn.bottleneck_tags || [], bottleneckSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "mechanism" &&
          !matchesAxisSelection(inn.mechanism_tags || [], mechanismSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "verdict" &&
          !matchesAxisSelection(inn.substantive_delta_verdict, verdictSet)
        ) {
          return false;
        }
        return true;
      });

    const matchedInnovations = matchesWithoutAxis(null);

    const domainBase = matchesWithoutAxis("domain");
    const bottleneckBase = matchesWithoutAxis("bottleneck");
    const mechanismBase = matchesWithoutAxis("mechanism");
    const verdictBase = matchesWithoutAxis("verdict");

    const domainCounts = new Map(domains.map((d) => [d.id, 0]));
    for (const inn of domainBase) {
      for (const id of new Set(inn.domains || [])) {
        domainCounts.set(id, (domainCounts.get(id) || 0) + 1);
      }
    }

    const bottleneckCounts = new Map(bottlenecks.map((b) => [b.id, 0]));
    for (const inn of bottleneckBase) {
      for (const id of new Set(inn.bottleneck_tags || [])) {
        bottleneckCounts.set(id, (bottleneckCounts.get(id) || 0) + 1);
      }
    }

    const mechanismCounts = new Map(mechanisms.map((m) => [m.id, 0]));
    for (const inn of mechanismBase) {
      for (const id of new Set(inn.mechanism_tags || [])) {
        mechanismCounts.set(id, (mechanismCounts.get(id) || 0) + 1);
      }
    }

    const verdictCounts = new Map(verdicts.map((v) => [v.id, 0]));
    for (const inn of verdictBase) {
      const vid = inn.substantive_delta_verdict;
      if (vid) {
        verdictCounts.set(vid, (verdictCounts.get(vid) || 0) + 1);
      }
    }

    return {
      matchedInnovations,
      domainCounts,
      bottleneckCounts,
      mechanismCounts,
      verdictCounts,
    };
  }

  function buildFacetGroup({ heading, axisName, stateKey, options }) {
    const entries = [];
    const pills = options.map((opt) => {
      const countEl = el(doc, "span", {
        className: "facet-option-count",
        textContent: "0",
      });
      const buttonEl = el(
        doc,
        "button",
        {
          type: "button",
          className: "facet-option",
          "aria-pressed": "false",
          dataset: {
            action: "toggle-facet",
            facetAxis: axisName,
            facetId: opt.id,
            facetCount: "0",
          },
          onClick: () => {
            flushPendingSearch({ rerenderBody: false });
            onPageChanged?.();
            commitState({
              [stateKey]: toggleToken(state[stateKey] || [], opt.id),
              page: 1,
              preJumpFilterSnapshot: null,
              filterRelaxedNotice: "",
            });
          },
        },
        [el(doc, "span", { className: "facet-option-name", textContent: opt.name }), countEl]
      );
      entries.push({ optId: opt.id, buttonEl, countEl });
      return buttonEl;
    });

    const sectionEl = el(
      doc,
      "section",
      {
        className: "facet-group",
        dataset: { role: "facet-group", facetAxis: axisName },
      },
      [
        el(doc, "h2", { className: "facet-group-heading", textContent: heading }),
        el(doc, "div", { className: "facet-options-list" }, pills),
      ]
    );

    return {
      sectionEl,
      sync(countsMap) {
        const selectedSet = new Set(state[stateKey] || []);
        for (const entry of entries) {
          const count = countsMap.get(entry.optId) || 0;
          const isSelected = selectedSet.has(entry.optId);
          entry.buttonEl.className = isSelected ? "facet-option is-selected" : "facet-option";
          entry.buttonEl.setAttribute("aria-pressed", isSelected ? "true" : "false");
          entry.buttonEl.dataset.facetCount = String(count);
          entry.countEl.textContent = String(count);
        }
      },
    };
  }

  const facetGroups = {
    verdict: buildFacetGroup({
      heading: "实质增量判别",
      axisName: "verdict",
      stateKey: "verdicts",
      options: verdicts,
    }),
    domain: buildFacetGroup({
      heading: "研究领域",
      axisName: "domain",
      stateKey: "domains",
      options: domains,
    }),
    bottleneck: buildFacetGroup({
      heading: "问题痛点轴",
      axisName: "bottleneck",
      stateKey: "bottlenecks",
      options: bottlenecks,
    }),
    mechanism: buildFacetGroup({
      heading: "方法机制轴",
      axisName: "mechanism",
      stateKey: "mechanisms",
      options: mechanisms,
    }),
  };

  facetRailHost.replaceChildren(
    facetGroups.verdict.sectionEl,
    facetGroups.domain.sectionEl,
    facetGroups.bottleneck.sectionEl,
    facetGroups.mechanism.sectionEl
  );

  function scrollCardIntoView(innovationId) {
    if (!innovationId) return;
    const targetCardNode = resultsListEl.querySelector(
      `[data-role="workbench-innovation-card"][data-innovation-id="${innovationId}"]`
    );
    targetCardNode?.scrollIntoView?.({
      behavior: prefersReducedMotion(win) ? "auto" : "smooth",
      block: "center",
    });
  }

  function jumpToCompareNeighbor(sourceInn, neighbor) {
    flushPendingSearch({ rerenderBody: false });
    const targetId = neighbor.innovation_id;
    const { matchedInnovations } = evaluateMatches(state);
    const isTargetCurrentlyVisible = matchedInnovations.some(
      (item) => item.innovation_id === targetId
    );

    const nextExpanded = Array.from(
      new Set([...(state.expandedIds || []), sourceInn.innovation_id, targetId])
    );

    onPageChanged?.();

    if (!isTargetCurrentlyVisible) {
      const savedSnapshot = state.preJumpFilterSnapshot || {
        domains: [...(state.domains || [])],
        bottlenecks: [...(state.bottlenecks || [])],
        mechanisms: [...(state.mechanisms || [])],
        verdicts: [...(state.verdicts || [])],
        query: state.query || "",
        page: state.page || 1,
      };
      commitState(
        {
          domains: [],
          bottlenecks: [],
          mechanisms: [],
          verdicts: [],
          query: "",
          page: 1,
          expandedIds: nextExpanded,
          focusedComparison: {
            sourceId: sourceInn.innovation_id,
            targetId,
            rationale: neighbor.similarity_rationale || "",
          },
          preJumpFilterSnapshot: savedSnapshot,
          filterRelaxedNotice:
            "目标近邻原先被当前筛选条件隐藏，已自动放宽筛选并将比对双卡并排置顶（退出聚焦时自动恢复原筛选）。",
        },
        { rerenderBody: true, syncSearchInput: true }
      );
    } else {
      commitState({
        page: 1,
        expandedIds: nextExpanded,
        focusedComparison: {
          sourceId: sourceInn.innovation_id,
          targetId,
          rationale: neighbor.similarity_rationale || "",
        },
        filterRelaxedNotice: "",
      });
    }

    scrollCardIntoView(targetId);
  }

  function renderInnovationCard(inn) {
    const verdictId = inn.substantive_delta_verdict || "";
    const verdictLabel = lookups.verdictNameById.get(verdictId) || verdictId || "未标注判别";
    const isExpanded = (state.expandedIds || []).includes(inn.innovation_id);
    const isFocusedTarget = state.focusedComparison?.targetId === inn.innovation_id;

    const domainBadges = (inn.domains || []).map((domainId) =>
      el(doc, "span", {
        className: "domain-badge",
        dataset: { domainId },
        textContent: lookups.domainNameById.get(domainId) || domainId,
      })
    );

    const bottleneckChips = (inn.bottleneck_tags || []).map((tid) =>
      el(doc, "span", {
        className: "axis-chip axis-chip-bottleneck",
        dataset: { bottleneckId: tid },
        textContent: `痛点：${lookups.bottleneckById.get(tid)?.name || tid}`,
      })
    );

    const mechanismChips = (inn.mechanism_tags || []).map((tid) =>
      el(doc, "span", {
        className: "axis-chip axis-chip-mechanism",
        dataset: { mechanismId: tid },
        textContent: `机制：${lookups.mechanismById.get(tid)?.name || tid}`,
      })
    );

    const priorTargetChips = (inn.prior_targets || []).map((target) =>
      el(doc, "span", {
        className: "axis-chip axis-chip-target",
        dataset: { targetId: target.target_id || "" },
        textContent: `靶子：${target.name}`,
      })
    );

    const {
      toggleBtn: toggleNeighborsBtn,
      drawerHost,
      toggle: toggleCardNeighborsInPlace,
    } = createNeighborsDrawerControl({
      doc,
      win,
      motionScope,
      innovationId: inn.innovation_id,
      neighbors: inn.similar_innovations || [],
      verdictNameById: lookups.verdictNameById,
      actionName: "toggle-neighbors",
      hostClassName: "workbench-neighbors-host",
      initialOpen: isExpanded,
      renderPrimaryAction: (neighbor) =>
        el(doc, "button", {
          type: "button",
          className: "btn",
          dataset: {
            action: "jump-to-neighbor",
            targetInnovationId: neighbor.innovation_id,
          },
          textContent: "跳转比对此招式",
          onClick: () => jumpToCompareNeighbor(inn, neighbor),
        }),
      onOpenPaper: (pid) => actions.onOpenPaper?.(pid),
      formatPaperHref: actions.formatPaperHref,
      onToggle: () => {
        const nextExpandedIds = toggleToken(state.expandedIds || [], inn.innovation_id);
        state = { ...state, expandedIds: nextExpandedIds };
        onUpdateFilterState?.(state);
        return nextExpandedIds.includes(inn.innovation_id);
      },
    });

    return el(
      doc,
      "article",
      {
        className: isFocusedTarget
          ? "workbench-innovation-sheet is-comparison-target"
          : "workbench-innovation-sheet",
        dataset: {
          role: "workbench-innovation-card",
          innovationId: inn.innovation_id,
          paperId: inn.paper_id,
          verdict: verdictId,
          comparisonFocused: isFocusedTarget ? "true" : undefined,
        },
      },
      [
        el(doc, "header", { className: "workbench-innovation-header" }, [
          el(doc, "div", { className: "workbench-innovation-title-group" }, [
            el(doc, "h3", { className: "workbench-innovation-title" }, [
              el(
                doc,
                "button",
                {
                  type: "button",
                  className: "workbench-title-toggle",
                  onClick: toggleCardNeighborsInPlace,
                },
                renderInlineRichText(doc, inn.title)
              ),
            ]),
            el(doc, "p", { className: "workbench-parent-paper-row" }, [
              el(doc, "span", { className: "parent-paper-prefix", textContent: "出自文献：" }),
              el(
                doc,
                "a",
                {
                  className: "parent-paper-link",
                  href: resolvePaperHref(actions, inn.paper_id),
                  dataset: { action: "open-parent-paper", paperId: inn.paper_id },
                  onClick: (evt) => {
                    evt.preventDefault();
                    actions.onOpenPaper?.(inn.paper_id);
                  },
                },
                renderInlineRichText(doc, inn.paper_title_zh || inn.paper_id)
              ),
            ]),
          ]),
          el(doc, "span", {
            className: verdictSealClass(verdictId),
            dataset: { role: "verdict-seal" },
            textContent: verdictLabel,
          }),
        ]),
        el(doc, "div", { className: "axis-chip-row" }, [
          ...domainBadges,
          ...bottleneckChips,
          ...mechanismChips,
          ...priorTargetChips,
        ]),
        el(doc, "dl", { className: "innovation-triad-grid" }, [
          el(doc, "div", { className: "innovation-triad-step" }, [
            el(doc, "dt", { textContent: "目标子痛点" }),
            el(doc, "dd", {}, renderInlineRichText(doc, inn.sub_bottleneck || "")),
          ]),
          el(doc, "div", { className: "innovation-triad-step" }, [
            el(doc, "dt", { textContent: "核心机制改动" }),
            el(doc, "dd", {}, renderInlineRichText(doc, inn.mechanism_change || "")),
          ]),
          el(doc, "div", { className: "innovation-triad-step" }, [
            el(doc, "dt", { textContent: "生效前提与副作用" }),
            el(doc, "dd", {}, renderInlineRichText(doc, inn.preconditions_and_side_effects || "")),
          ]),
        ]),
        el(doc, "p", { className: "innovation-rationale" }, [
          el(doc, "strong", { textContent: "实质增量判据：" }),
          ...renderInlineRichText(doc, inn.verdict_rationale || ""),
        ]),
        inn.code_anchor
          ? el(doc, "p", { className: "innovation-code-anchor", dataset: { role: "code-anchor" } }, [
              el(doc, "span", { className: "code-anchor-label", textContent: "核心代码定位：" }),
              el(doc, "code", { textContent: inn.code_anchor }),
            ])
          : null,
        el(doc, "footer", { className: "workbench-innovation-footer" }, [
          toggleNeighborsBtn,
          el(doc, "a", {
            className: "ext-link",
            href: resolvePaperHref(actions, inn.paper_id),
            textContent: "直达单篇构思脉络报告",
            onClick: (evt) => {
              evt.preventDefault();
              actions.onOpenPaper?.(inn.paper_id);
            },
          }),
        ]),
        drawerHost,
      ]
    );
  }

  function goToPage(nextPage, { direction = 0, scroll = true } = {}) {
    if (flushPendingSearch({ rerenderBody: true })) {
      return true;
    }
    const totalPages = currentPagination?.totalPages || 1;
    const currentPage = state.page || 1;
    const clamped = Math.max(
      1,
      Math.min(totalPages, Number.parseInt(String(nextPage ?? 1), 10) || 1)
    );
    if (clamped === currentPage) return false;
    const resolvedDirection = direction !== 0 ? direction : clamped > currentPage ? 1 : -1;
    onPageChanged?.();
    commitState(
      { page: clamped },
      {
        rerenderBody: true,
        syncSearchInput: false,
        animateResults: false,
        pageTransitionDirection: resolvedDirection,
        scrollToTop: scroll,
      }
    );
    return true;
  }

  function handlePageSizeChange(nextSize) {
    flushPendingSearch({ rerenderBody: true });
    const normalizedNext = normalizePageSize(nextSize, LIST_PAGE_SIZES, DEFAULT_LIST_PAGE_SIZE);
    const oldSize = getCurrentPageSize();
    if (normalizedNext === oldSize) return;
    const remapped = remapPageForSizeChange({
      currentPage: state.page || 1,
      oldPageSize: oldSize,
      newPageSize: normalizedNext,
      totalItems: currentPagination?.totalItems || 0,
    });
    state = { ...state, page: remapped };
    onUpdateFilterState?.(state);
    onPageChanged?.();
    if (typeof actions.onSetListPageSize === "function") {
      actions.onSetListPageSize(normalizedNext);
    } else {
      currentReaderState = { ...currentReaderState, listPageSize: normalizedNext };
      renderDynamicSections({
        animateResults: false,
        pageTransitionDirection: 0,
        scrollToTop: true,
      });
    }
  }

  function syncInnovationsPaginationBars(pagination) {
    syncPaginationBars({
      doc,
      topHost: topPaginationHost,
      bottomHost: bottomPaginationHost,
      pagination,
      scope: "innovations",
      unitLabel: "条",
      pageSizeOptions: LIST_PAGE_SIZES,
      topAriaLabel: "原子创新点顶部分页",
      bottomAriaLabel: "原子创新点底部分页",
      onPageChange: (nextPage, { direction }) => goToPage(nextPage, { direction, scroll: true }),
      onPageSizeChange: handlePageSizeChange,
    });
  }

  function renderDynamicSections({
    animateResults = false,
    pageTransitionDirection = null,
    scrollToTop = false,
  } = {}) {
    cancelResultsMotion();
    const {
      matchedInnovations,
      domainCounts,
      bottleneckCounts,
      mechanismCounts,
      verdictCounts,
    } = evaluateMatches(state);

    const highDeltaActive = isHighDeltaPresetActive(state.verdicts);
    const hasAnyActiveFilter =
      state.domains.length > 0 ||
      state.bottlenecks.length > 0 ||
      state.mechanisms.length > 0 ||
      state.verdicts.length > 0 ||
      Boolean(String(state.query || "").trim());

    highDeltaBtn.className = highDeltaActive ? "btn btn-active-read" : "btn";
    highDeltaBtn.setAttribute("aria-pressed", highDeltaActive ? "true" : "false");

    const canReset = hasAnyActiveFilter || Boolean(state.focusedComparison);
    if (canReset) {
      resetFiltersBtn.removeAttribute("disabled");
    } else {
      resetFiltersBtn.setAttribute("disabled", "");
    }

    currentMatchedPaperIds = Array.from(
      new Set(matchedInnovations.map((inn) => inn.paper_id).filter(Boolean))
    );
    synthesizeFilteredBtn.textContent = `横向对比命中文献（${currentMatchedPaperIds.length} 篇）`;
    if (currentMatchedPaperIds.length > 0) {
      synthesizeFilteredBtn.removeAttribute("disabled");
    } else {
      synthesizeFilteredBtn.setAttribute("disabled", "");
    }

    summaryHost.textContent = `当前命中 ${matchedInnovations.length} / 库内总计 ${allInnovations.length} 条原子创新点`;

    facetGroups.verdict.sync(verdictCounts);
    facetGroups.domain.sync(domainCounts);
    facetGroups.bottleneck.sync(bottleneckCounts);
    facetGroups.mechanism.sync(mechanismCounts);

    if (matchedInnovations.length === 0) {
      currentPagination = computePagination([], {
        page: 1,
        pageSize: getCurrentPageSize(),
      });
      if (state.page !== 1) {
        state = { ...state, page: 1 };
        onUpdateFilterState?.(state);
      }
      syncInnovationsPaginationBars(currentPagination);
      comparisonHost.replaceChildren();

      const emptyNotice = el(
        doc,
        "div",
        {
          className: "empty-feed-notice",
          dataset: { role: "empty-innovations" },
        },
        [
          el(doc, "p", {
            className: "empty-innovations-copy",
            textContent: "当前分面组合与搜索词下没有匹配的原子创新点。可放宽某一维标签或点击重置筛选。",
          }),
          el(doc, "button", {
            type: "button",
            className: "btn btn-primary",
            dataset: { action: "empty-reset-filters" },
            textContent: "清空全部筛选条件",
            onClick: () => {
              searchDebouncer.cancel();
              onPageChanged?.();
              commitState(createEmptyInnovationFilters(), {
                rerenderBody: true,
                syncSearchInput: true,
              });
            },
          }),
        ]
      );
      resultsListEl.replaceChildren(emptyNotice);
      if (animateResults) {
        activeResultsMotionHandle = motionScope.track(
          animateElement(
            emptyNotice,
            {
              opacity: [0, 1],
              transform: ["translateY(6px)", "translateY(0px)"],
            },
            { duration: 180, win }
          )
        );
      }
      return;
    }

    const orderedForDisplay = [...matchedInnovations];
    const comparisonChildren = [];
    let focusScrollTargetId = "";

    if (state.focusedComparison?.targetId) {
      const sourceInn = state.focusedComparison.sourceId
        ? innovationsById.get(state.focusedComparison.sourceId)
        : null;
      const targetInn = innovationsById.get(state.focusedComparison.targetId);

      if (targetInn) {
        if (sourceInn) {
          const pinnedIds = [targetInn.innovation_id];
          if (sourceInn.innovation_id !== targetInn.innovation_id) {
            pinnedIds.unshift(sourceInn.innovation_id);
          }
          const pinnedSet = new Set(pinnedIds);
          const pinnedItems = pinnedIds
            .map((id) => orderedForDisplay.find((item) => item.innovation_id === id))
            .filter(Boolean);
          const remainingItems = orderedForDisplay.filter(
            (item) => !pinnedSet.has(item.innovation_id)
          );
          orderedForDisplay.splice(0, orderedForDisplay.length, ...pinnedItems, ...remainingItems);
        } else if (state.focusedComparison.pendingAutoPage !== false) {
          const targetPage = findPageForItemId(orderedForDisplay, targetInn.innovation_id, {
            pageSize: getCurrentPageSize(),
            getId: (item) => item.innovation_id,
          });
          state = {
            ...state,
            page: targetPage > 0 ? targetPage : state.page || 1,
            focusedComparison: {
              ...state.focusedComparison,
              pendingAutoPage: false,
            },
          };
          onUpdateFilterState?.(state);
          focusScrollTargetId = targetInn.innovation_id;
        }

        comparisonChildren.push(
          el(
            doc,
            "section",
            {
              className: "comparison-focus-bar",
              dataset: { role: "comparison-focus-bar" },
            },
            [
              el(doc, "div", { className: "comparison-focus-copy" }, [
                el(
                  doc,
                  "p",
                  { className: "comparison-focus-headline" },
                  sourceInn
                    ? [
                        "近邻招式比对：「",
                        ...renderInlineRichText(doc, sourceInn.title),
                        "」 对照 「",
                        ...renderInlineRichText(doc, targetInn.title),
                        "」",
                      ]
                    : ["已定位目标招式：「", ...renderInlineRichText(doc, targetInn.title), "」"]
                ),
                state.focusedComparison.rationale
                  ? el(doc, "p", { className: "comparison-focus-rationale" }, [
                      "相似判据：",
                      ...renderInlineRichText(doc, state.focusedComparison.rationale),
                    ])
                  : null,
                state.filterRelaxedNotice
                  ? el(doc, "p", {
                      className: "comparison-focus-notice",
                      textContent: state.filterRelaxedNotice,
                    })
                  : null,
              ]),
              el(doc, "button", {
                type: "button",
                className: "btn",
                dataset: { action: "clear-comparison-focus" },
                textContent: "退出比对聚焦",
                onClick: () => {
                  const snapshot = state.preJumpFilterSnapshot;
                  onPageChanged?.();
                  if (snapshot) {
                    commitState(
                      {
                        domains: [...(snapshot.domains || [])],
                        bottlenecks: [...(snapshot.bottlenecks || [])],
                        mechanisms: [...(snapshot.mechanisms || [])],
                        verdicts: [...(snapshot.verdicts || [])],
                        query: snapshot.query || "",
                        page: snapshot.page || 1,
                        focusedComparison: null,
                        preJumpFilterSnapshot: null,
                        filterRelaxedNotice: "",
                      },
                      { rerenderBody: true, syncSearchInput: true }
                    );
                  } else {
                    commitState({
                      focusedComparison: null,
                      preJumpFilterSnapshot: null,
                      filterRelaxedNotice: "",
                    });
                  }
                },
              }),
            ]
          )
        );
      }
    }

    const pagination = computePagination(orderedForDisplay, {
      page: state.page || 1,
      pageSize: getCurrentPageSize(),
    });
    if (pagination.currentPage !== state.page) {
      state = { ...state, page: pagination.currentPage };
      onUpdateFilterState?.(state);
    }
    currentPagination = pagination;

    syncInnovationsPaginationBars(pagination);
    if (comparisonChildren.length > 0) {
      comparisonHost.replaceChildren(...comparisonChildren);
    } else {
      comparisonHost.replaceChildren();
    }

    const renderedCards = pagination.pageItems.map((inn) => renderInnovationCard(inn));
    resultsListEl.replaceChildren(...renderedCards);

    if (focusScrollTargetId) {
      if (isMounted) {
        scrollCardIntoView(focusScrollTargetId);
      } else {
        pendingInitialFocusScrollId = focusScrollTargetId;
      }
    } else if (scrollToTop) {
      scrollContainerToTop(topPaginationHost, { win });
    }

    if (pageTransitionDirection !== null) {
      activeResultsMotionHandle = motionScope.track(
        animatePageTransition(resultsListEl, {
          direction: pageTransitionDirection,
          win,
        })
      );
    } else if (animateResults && renderedCards.length > 0) {
      activeResultsMotionHandle = motionScope.track(
        animateStagger(
          renderedCards,
          {
            opacity: [0, 1],
            transform: ["translateY(6px)", "translateY(0px)"],
          },
          { stepMs: 26, maxStaggerItems: 8, duration: 200, win }
        )
      );
    }
  }

  registerPaginationHandler?.({
    stepPage(delta) {
      const next = computeSteppedPage(currentPagination, delta);
      if (!next) return false;
      return goToPage(next.page, { direction: next.direction, scroll: true });
    },
  });

  registerStateSync?.((nextState, { changeType = "bulk" } = {}) => {
    currentReaderState = nextState || {};
    if (changeType === "pageSize") {
      renderDynamicSections({
        animateResults: false,
        pageTransitionDirection: 0,
        scrollToTop: true,
      });
      return true;
    }
    if (changeType === "bulk") {
      renderDynamicSections({ animateResults: false });
      return true;
    }
    return true;
  });

  renderDynamicSections({ animateResults: false });

  const finalizeMount = () => {
    isMounted = true;
    if (pendingInitialFocusScrollId) {
      const targetId = pendingInitialFocusScrollId;
      pendingInitialFocusScrollId = "";
      scrollCardIntoView(targetId);
    }
  };
  if (typeof registerMount === "function") {
    registerMount(finalizeMount);
  } else {
    finalizeMount();
  }

  return el(
    doc,
    "main",
    {
      className: "innovations-workbench-root",
      dataset: { role: "innovations-view" },
    },
    [
      toolbar,
      el(doc, "div", { className: "innovations-workbench-layout" }, [facetRailHost, streamHost]),
    ]
  );
}
