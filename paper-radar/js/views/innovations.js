import { el } from "../dom.js";
import {
  HIGH_DELTA_VERDICTS,
  normalizeAllInnovations,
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
    expandedIds: focusId ? [focusId] : [],
    focusedComparison: focusId ? { sourceId: "", targetId: focusId } : null,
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

function matchesAxisSelection(itemValues, selectedSet) {
  if (selectedSet.size === 0) return true;
  if (!Array.isArray(itemValues)) {
    return selectedSet.has(String(itemValues || ""));
  }
  return itemValues.some((val) => selectedSet.has(val));
}

function compactSearchText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\-_.:/()[\]'"]+/g, "");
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

function matchesSearchTokens(corpus, queryTokens) {
  if (queryTokens.length === 0) return true;
  if (!corpus) return false;
  return queryTokens.every((token) => {
    if (corpus.raw.includes(token)) return true;
    const compactToken = compactSearchText(token);
    return compactToken.length >= 2 && corpus.compact.includes(compactToken);
  });
}

export function renderInnovationsView({
  doc,
  payload,
  filterState,
  onUpdateFilterState,
  actions,
}) {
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

  function commitState(patch, { rerenderBody = true, syncSearchInput = false } = {}) {
    state = { ...state, ...patch };
    onUpdateFilterState?.(state);
    if (syncSearchInput && searchInput.value !== state.query) {
      searchInput.value = state.query;
    }
    if (rerenderBody) {
      renderDynamicSections();
    }
  }

  const searchInput = el(doc, "input", {
    type: "search",
    name: "innovationQuery",
    className: "innovation-search-input",
    placeholder: "搜索中英文关键词：招式标题、子痛点、机制改动、前驱靶子、增量判据...",
    value: state.query,
    dataset: { role: "innovation-search-input" },
    onInput: (evt) => {
      commitState(
        {
          query: evt.target.value,
          preJumpFilterSnapshot: null,
          filterRelaxedNotice: "",
        },
        { rerenderBody: true, syncSearchInput: false }
      );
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
      const active = isHighDeltaPresetActive(state.verdicts);
      commitState({
        verdicts: active ? [] : [...HIGH_DELTA_VERDICTS],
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

  const streamHost = el(doc, "section", {
    className: "innovation-results-column",
    dataset: { role: "innovation-results-stream" },
  });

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

  function renderFacetGroup({ heading, axisName, stateKey, options, countsMap }) {
    const selectedSet = new Set(state[stateKey] || []);
    const pills = options.map((opt) => {
      const count = countsMap.get(opt.id) || 0;
      const isSelected = selectedSet.has(opt.id);
      return el(
        doc,
        "button",
        {
          type: "button",
          className: isSelected ? "facet-option is-selected" : "facet-option",
          "aria-pressed": isSelected ? "true" : "false",
          dataset: {
            action: "toggle-facet",
            facetAxis: axisName,
            facetId: opt.id,
            facetCount: String(count),
          },
          onClick: () => {
            commitState({
              [stateKey]: toggleToken(state[stateKey] || [], opt.id),
              preJumpFilterSnapshot: null,
              filterRelaxedNotice: "",
            });
          },
        },
        [
          el(doc, "span", { className: "facet-option-name", textContent: opt.name }),
          el(doc, "span", {
            className: "facet-option-count",
            textContent: String(count),
          }),
        ]
      );
    });

    return el(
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
  }

  function toggleExpandedCard(innovationId) {
    commitState({
      expandedIds: toggleToken(state.expandedIds || [], innovationId),
    });
  }

  function jumpToCompareNeighbor(sourceInn, neighbor) {
    const targetId = neighbor.innovation_id;
    const { matchedInnovations } = evaluateMatches(state);
    const isTargetCurrentlyVisible = matchedInnovations.some(
      (item) => item.innovation_id === targetId
    );

    const nextExpanded = Array.from(
      new Set([...(state.expandedIds || []), sourceInn.innovation_id, targetId])
    );

    if (!isTargetCurrentlyVisible) {
      const savedSnapshot = state.preJumpFilterSnapshot || {
        domains: [...(state.domains || [])],
        bottlenecks: [...(state.bottlenecks || [])],
        mechanisms: [...(state.mechanisms || [])],
        verdicts: [...(state.verdicts || [])],
        query: state.query || "",
      };
      commitState(
        {
          domains: [],
          bottlenecks: [],
          mechanisms: [],
          verdicts: [],
          query: "",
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
        expandedIds: nextExpanded,
        focusedComparison: {
          sourceId: sourceInn.innovation_id,
          targetId,
          rationale: neighbor.similarity_rationale || "",
        },
        filterRelaxedNotice: "",
      });
    }

    const targetCardNode = streamHost.querySelector(
      `[data-role="workbench-innovation-card"][data-innovation-id="${targetId}"]`
    );
    targetCardNode?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }

  function renderSimilarNeighborsPanel(inn) {
    const neighbors = inn.similar_innovations || [];
    if (neighbors.length === 0) {
      return el(
        doc,
        "section",
        {
          className: "similar-neighbors-drawer",
          dataset: { role: "similar-innovations-panel" },
        },
        [
          el(doc, "p", {
            className: "similar-neighbors-empty",
            textContent: "当前已读库内尚无其他文献的相近原子创新点。",
          }),
        ]
      );
    }

    const items = neighbors.map((neighbor, idx) => {
      const nVerdictId = neighbor.substantive_delta_verdict || "";
      const nVerdictLabel =
        lookups.verdictNameById.get(nVerdictId) || nVerdictId || "未标注判别";

      return el(
        doc,
        "li",
        {
          className: "similar-neighbor-item",
          dataset: {
            role: "similar-neighbor-item",
            neighborId: neighbor.innovation_id,
            neighborPaperId: neighbor.paper_id,
          },
        },
        [
          el(doc, "div", { className: "similar-neighbor-top" }, [
            el(doc, "div", { className: "similar-neighbor-heading-row" }, [
              el(doc, "span", {
                className: "similar-neighbor-rank",
                textContent: `#${idx + 1}`,
              }),
              el(doc, "strong", {
                className: "similar-neighbor-title",
                textContent: neighbor.title || neighbor.innovation_id,
              }),
              el(doc, "span", {
                className: verdictSealClass(nVerdictId),
                textContent: nVerdictLabel,
              }),
            ]),
            el(doc, "div", { className: "similar-neighbor-actions" }, [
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
              el(doc, "a", {
                className: "ext-link",
                href: `#/paper/${encodeURIComponent(neighbor.paper_id)}`,
                dataset: {
                  action: "open-neighbor-paper",
                  paperId: neighbor.paper_id,
                },
                textContent: "阅读所属构思脉络报告",
                onClick: (evt) => {
                  evt.preventDefault();
                  actions.onOpenPaper?.(neighbor.paper_id);
                },
              }),
            ]),
          ]),
          neighbor.paper_title_zh
            ? el(doc, "p", {
                className: "similar-neighbor-paper",
                textContent: `所属文献：${neighbor.paper_title_zh}`,
              })
            : null,
          el(doc, "p", {
            className: "similar-neighbor-rationale",
            dataset: { role: "neighbor-rationale" },
            textContent: `相似关联判据：${neighbor.similarity_rationale || ""}`,
          }),
        ]
      );
    });

    return el(
      doc,
      "section",
      {
        className: "similar-neighbors-drawer",
        dataset: { role: "similar-innovations-panel" },
      },
      [
        el(doc, "h4", {
          className: "similar-neighbors-heading",
          textContent: `离线预计算 Top-${neighbors.length} 相近原子创新点`,
        }),
        el(doc, "ol", { className: "similar-neighbors-list" }, items),
      ]
    );
  }

  function renderInnovationCard(inn) {
    const verdictId = inn.substantive_delta_verdict || "";
    const verdictLabel = lookups.verdictNameById.get(verdictId) || verdictId || "未标注判别";
    const isExpanded = (state.expandedIds || []).includes(inn.innovation_id);
    const isFocusedTarget = state.focusedComparison?.targetId === inn.innovation_id;
    const neighborCount = (inn.similar_innovations || []).length;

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
              el(doc, "button", {
                type: "button",
                className: "workbench-title-toggle",
                textContent: inn.title,
                onClick: () => toggleExpandedCard(inn.innovation_id),
              }),
            ]),
            el(doc, "p", { className: "workbench-parent-paper-row" }, [
              el(doc, "span", { className: "parent-paper-prefix", textContent: "出自文献：" }),
              el(doc, "a", {
                className: "parent-paper-link",
                href: `#/paper/${encodeURIComponent(inn.paper_id)}`,
                dataset: { action: "open-parent-paper", paperId: inn.paper_id },
                textContent: inn.paper_title_zh || inn.paper_id,
                onClick: (evt) => {
                  evt.preventDefault();
                  actions.onOpenPaper?.(inn.paper_id);
                },
              }),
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
            el(doc, "dd", { textContent: inn.sub_bottleneck || "" }),
          ]),
          el(doc, "div", { className: "innovation-triad-step" }, [
            el(doc, "dt", { textContent: "核心机制改动" }),
            el(doc, "dd", { textContent: inn.mechanism_change || "" }),
          ]),
          el(doc, "div", { className: "innovation-triad-step" }, [
            el(doc, "dt", { textContent: "生效前提与副作用" }),
            el(doc, "dd", { textContent: inn.preconditions_and_side_effects || "" }),
          ]),
        ]),
        el(doc, "p", { className: "innovation-rationale" }, [
          el(doc, "strong", { textContent: "实质增量判据：" }),
          inn.verdict_rationale || "",
        ]),
        inn.code_anchor
          ? el(doc, "p", { className: "innovation-code-anchor", dataset: { role: "code-anchor" } }, [
              el(doc, "span", { className: "code-anchor-label", textContent: "核心代码定位：" }),
              el(doc, "code", { textContent: inn.code_anchor }),
            ])
          : null,
        el(doc, "footer", { className: "workbench-innovation-footer" }, [
          el(doc, "button", {
            type: "button",
            className: isExpanded ? "btn btn-active-basket" : "btn",
            "aria-expanded": isExpanded ? "true" : "false",
            dataset: {
              action: "toggle-neighbors",
              innovationId: inn.innovation_id,
            },
            textContent: isExpanded
              ? `收起相近原子创新点（${neighborCount}）`
              : `查看 Top-5 相近原子创新点（${neighborCount}）`,
            onClick: () => toggleExpandedCard(inn.innovation_id),
          }),
          el(doc, "a", {
            className: "ext-link",
            href: `#/paper/${encodeURIComponent(inn.paper_id)}`,
            textContent: "直达单篇构思脉络报告",
            onClick: (evt) => {
              evt.preventDefault();
              actions.onOpenPaper?.(inn.paper_id);
            },
          }),
        ]),
        isExpanded ? renderSimilarNeighborsPanel(inn) : null,
      ]
    );
  }

  function renderDynamicSections() {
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

    facetRailHost.replaceChildren(
      renderFacetGroup({
        heading: "实质增量判别",
        axisName: "verdict",
        stateKey: "verdicts",
        options: verdicts,
        countsMap: verdictCounts,
      }),
      renderFacetGroup({
        heading: "研究领域",
        axisName: "domain",
        stateKey: "domains",
        options: domains,
        countsMap: domainCounts,
      }),
      renderFacetGroup({
        heading: "问题痛点轴",
        axisName: "bottleneck",
        stateKey: "bottlenecks",
        options: bottlenecks,
        countsMap: bottleneckCounts,
      }),
      renderFacetGroup({
        heading: "方法机制轴",
        axisName: "mechanism",
        stateKey: "mechanisms",
        options: mechanisms,
        countsMap: mechanismCounts,
      })
    );

    if (matchedInnovations.length === 0) {
      streamHost.replaceChildren(
        el(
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
                commitState(createEmptyInnovationFilters(), {
                  rerenderBody: true,
                  syncSearchInput: true,
                });
              },
            }),
          ]
        )
      );
      return;
    }

    const orderedForDisplay = [...matchedInnovations];
    const comparisonChildren = [];

    if (state.focusedComparison?.targetId) {
      const sourceInn = innovationsById.get(state.focusedComparison.sourceId);
      const targetInn = innovationsById.get(state.focusedComparison.targetId);

      if (targetInn) {
        const pinnedIds = [targetInn.innovation_id];
        if (sourceInn && sourceInn.innovation_id !== targetInn.innovation_id) {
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

        const sourceLabel = sourceInn ? `「${sourceInn.title}」` : "当前关注招式";
        const targetLabel = `「${targetInn.title}」`;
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
                el(doc, "p", {
                  className: "comparison-focus-headline",
                  textContent: sourceInn
                    ? `近邻招式比对：${sourceLabel} 对照 ${targetLabel}`
                    : `已定位目标招式：${targetLabel}`,
                }),
                state.focusedComparison.rationale
                  ? el(doc, "p", {
                      className: "comparison-focus-rationale",
                      textContent: `相似判据：${state.focusedComparison.rationale}`,
                    })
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
                  if (snapshot) {
                    commitState(
                      {
                        domains: [...(snapshot.domains || [])],
                        bottlenecks: [...(snapshot.bottlenecks || [])],
                        mechanisms: [...(snapshot.mechanisms || [])],
                        verdicts: [...(snapshot.verdicts || [])],
                        query: snapshot.query || "",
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

    streamHost.replaceChildren(
      ...comparisonChildren,
      ...orderedForDisplay.map((inn) => renderInnovationCard(inn))
    );
  }

  renderDynamicSections();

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
