import { el } from "../dom.js";
import { animateElement, animateExit, animateStagger, createMotionScope } from "../motion.js";
import { renderInlineRichText, renderMathElement } from "../renderers.js";
import {
  HIGH_DELTA_VERDICTS,
  normalizeAllInnovations,
  normalizeTargetKey,
  splitCsvValues,
  toggleToken,
  verdictSealClass,
} from "../shared.js";

const HIGH_DELTA_VERDICT_SET = new Set(HIGH_DELTA_VERDICTS);
const DEFAULT_RED_OCEAN_MIN = 3;

export function createEmptyInsightsState() {
  return {
    domains: [],
    activeTab: "atlas",
    drillSelection: null,
    selectedPaperIds: [],
    synthesisInitialized: false,
  };
}

export function parseInsightsRouteQuery(routeStr) {
  const raw = String(routeStr || "");
  const qIndex = raw.indexOf("?");
  if (qIndex < 0) return null;

  const queryString = raw.slice(qIndex + 1).trim();
  if (!queryString) return null;

  const params = new URLSearchParams(queryString);
  const domains = splitCsvValues([...params.getAll("domain"), ...params.getAll("domains")]);
  const mode = (params.get("mode") || params.get("tab") || "").trim();
  const paperIds = splitCsvValues([...params.getAll("paper"), ...params.getAll("papers")]);
  const bottleneckId = (params.get("bottleneck") || "").trim();
  const mechanismId = (params.get("mechanism") || "").trim();
  const targetId = (params.get("target") || "").trim();

  let drillSelection = null;
  if (bottleneckId && mechanismId) {
    drillSelection = { type: "cell", bottleneckId, mechanismId };
  } else if (targetId) {
    drillSelection = { type: "target", targetId };
  } else if (bottleneckId) {
    drillSelection = { type: "bottleneck", bottleneckId };
  }

  const patch = {};
  if (domains.length > 0) patch.domains = domains;
  if (mode === "synthesis" || paperIds.length > 0) {
    patch.activeTab = "synthesis";
  } else if (mode === "atlas") {
    patch.activeTab = "atlas";
  }
  if (paperIds.length > 0) {
    patch.selectedPaperIds = paperIds;
    patch.synthesisInitialized = true;
  }
  if (drillSelection) {
    patch.drillSelection = drillSelection;
  }
  return patch;
}

function classifyDensityZone(count, redOceanMin = DEFAULT_RED_OCEAN_MIN) {
  if (count <= 0) return "blue-ocean-blank";
  if (count >= redOceanMin) return "red-ocean";
  if (count === 1) return "blue-ocean-seed";
  return "moderate";
}

function formatRatioPercent(ratio) {
  return `${Math.round((Number(ratio) || 0) * 100)}%`;
}

function parseIsoDayMs(dateStr) {
  const token = String(dateStr || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return null;
  const ms = Date.parse(`${token}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function computeScopedInsights({
  payload,
  scopedPapers,
  scopedInnovations,
  redOceanMin,
  recentWindowDays,
  referenceDate,
}) {
  const bottlenecks = payload.bottlenecks || [];
  const mechanisms = payload.mechanisms || [];
  const verdicts = payload.substantive_delta_verdicts || [];

  const cellBuckets = new Map();
  const rowBuckets = new Map(bottlenecks.map((b) => [b.id, []]));
  const colBuckets = new Map(mechanisms.map((m) => [m.id, []]));

  for (const b of bottlenecks) {
    for (const m of mechanisms) {
      cellBuckets.set(`${b.id}::${m.id}`, []);
    }
  }

  for (const inn of scopedInnovations) {
    const bIds = Array.from(new Set(inn.bottleneck_tags || []));
    const mIds = Array.from(new Set(inn.mechanism_tags || []));
    for (const bId of bIds) {
      rowBuckets.get(bId)?.push(inn);
    }
    for (const mId of mIds) {
      colBuckets.get(mId)?.push(inn);
    }
    for (const bId of bIds) {
      for (const mId of mIds) {
        cellBuckets.get(`${bId}::${mId}`)?.push(inn);
      }
    }
  }

  const summarizeAxis = (items) => {
    const total = items.length;
    const high = items.filter((i) => HIGH_DELTA_VERDICT_SET.has(i.substantive_delta_verdict)).length;
    return {
      total_innovations: total,
      high_delta_count: high,
      high_delta_ratio: total > 0 ? high / total : 0,
    };
  };

  const rows = bottlenecks.map((b) => ({
    ...b,
    ...summarizeAxis(rowBuckets.get(b.id) || []),
  }));
  const columns = mechanisms.map((m) => ({
    ...m,
    ...summarizeAxis(colBuckets.get(m.id) || []),
  }));

  const cells = [];
  for (const b of bottlenecks) {
    for (const m of mechanisms) {
      const bucket = cellBuckets.get(`${b.id}::${m.id}`) || [];
      const verdictCounts = Object.fromEntries(verdicts.map((v) => [v.id, 0]));
      const innovationIds = [];
      const seenInn = new Set();
      const paperIds = [];
      const seenPapers = new Set();

      for (const item of bucket) {
        if (item.innovation_id && !seenInn.has(item.innovation_id)) {
          seenInn.add(item.innovation_id);
          innovationIds.push(item.innovation_id);
          const vid = item.substantive_delta_verdict || "";
          if (vid in verdictCounts) {
            verdictCounts[vid] += 1;
          }
        }
        if (item.paper_id && !seenPapers.has(item.paper_id)) {
          seenPapers.add(item.paper_id);
          paperIds.push(item.paper_id);
        }
      }

      const count = innovationIds.length;
      const highCount =
        (verdictCounts["mechanism-first"] || 0) + (verdictCounts["cross-domain-transfer"] || 0);

      cells.push({
        bottleneck_id: b.id,
        mechanism_id: m.id,
        innovation_count: count,
        paper_count: paperIds.length,
        verdict_counts: verdictCounts,
        high_delta_count: highCount,
        high_delta_ratio: count > 0 ? highCount / count : 0,
        density_zone: classifyDensityZone(count, redOceanMin),
        innovation_ids: innovationIds,
        paper_ids: paperIds,
      });
    }
  }

  // Canonical target names from full payload so display names stay stable across domain filters
  const globalTargetNames = new Map();
  for (const item of payload.insights_analytics?.top_attacked_targets || []) {
    if (item.target_id && item.name) {
      globalTargetNames.set(item.target_id, item.name);
    }
  }

  const innovationsByPaper = new Map();
  for (const inn of scopedInnovations) {
    if (!innovationsByPaper.has(inn.paper_id)) {
      innovationsByPaper.set(inn.paper_id, []);
    }
    innovationsByPaper.get(inn.paper_id).push(inn);
  }

  const targetMap = new Map();
  for (const paper of scopedPapers) {
    const seenInPaper = new Set();
    for (const rawT of paper.prior_targets || []) {
      const tid = normalizeTargetKey(rawT);
      if (!tid || seenInPaper.has(tid)) continue;
      seenInPaper.add(tid);

      if (!targetMap.has(tid)) {
        targetMap.set(tid, {
          target_id: tid,
          name: globalTargetNames.get(tid) || rawT.name || tid,
          year_or_venue: rawT.year_or_venue || "",
          challenged_assumptions: [],
          paper_ids: [],
        });
      }
      const entry = targetMap.get(tid);
      if (!entry.year_or_venue && rawT.year_or_venue) {
        entry.year_or_venue = rawT.year_or_venue;
      }
      if (rawT.challenged_assumption && !entry.challenged_assumptions.includes(rawT.challenged_assumption)) {
        entry.challenged_assumptions.push(rawT.challenged_assumption);
      }
      if (!entry.paper_ids.includes(paper.paper_id)) {
        entry.paper_ids.push(paper.paper_id);
      }
    }
  }

  const topAttackedTargets = Array.from(targetMap.values())
    .map((entry) => {
      const innIds = [];
      const seenInn = new Set();
      let highCount = 0;
      for (const pid of entry.paper_ids) {
        for (const inn of innovationsByPaper.get(pid) || []) {
          if (inn.innovation_id && !seenInn.has(inn.innovation_id)) {
            seenInn.add(inn.innovation_id);
            innIds.push(inn.innovation_id);
            if (HIGH_DELTA_VERDICT_SET.has(inn.substantive_delta_verdict)) {
              highCount += 1;
            }
          }
        }
      }
      return {
        ...entry,
        attacking_paper_count: entry.paper_ids.length,
        innovation_count: innIds.length,
        high_delta_count: highCount,
        high_delta_ratio: innIds.length > 0 ? highCount / innIds.length : 0,
        innovation_ids: innIds,
      };
    })
    .sort((a, b) => {
      if (b.attacking_paper_count !== a.attacking_paper_count) {
        return b.attacking_paper_count - a.attacking_paper_count;
      }
      if (b.innovation_count !== a.innovation_count) {
        return b.innovation_count - a.innovation_count;
      }
      if (b.high_delta_count !== a.high_delta_count) {
        return b.high_delta_count - a.high_delta_count;
      }
      return a.target_id.localeCompare(b.target_id);
    });

  // Rising bottlenecks within scoped innovations
  const refMs =
    parseIsoDayMs(referenceDate) ??
    Math.max(
      0,
      ...scopedInnovations.map((i) => parseIsoDayMs(i.ingested_date)).filter((v) => v !== null)
    );
  const windowMs = (Number(recentWindowDays) || 14) * 86_400_000;

  const risingBottlenecks = [];
  for (const b of bottlenecks) {
    const items = rowBuckets.get(b.id) || [];
    if (items.length === 0) continue;

    let recentCount = 0;
    let highCount = 0;
    const paperSet = new Set();
    const recentPaperSet = new Set();
    let latestDate = "";

    for (const item of items) {
      const dStr = String(item.ingested_date || "").slice(0, 10);
      if (dStr > latestDate) latestDate = dStr;
      const itemMs = parseIsoDayMs(dStr);
      const isRecent = refMs > 0 && itemMs !== null ? refMs - itemMs < windowMs : true;
      if (isRecent) {
        recentCount += 1;
        if (item.paper_id) recentPaperSet.add(item.paper_id);
      }
      if (item.paper_id) paperSet.add(item.paper_id);
      if (HIGH_DELTA_VERDICT_SET.has(item.substantive_delta_verdict)) {
        highCount += 1;
      }
    }

    const totalCount = items.length;
    const priorCount = totalCount - recentCount;
    risingBottlenecks.push({
      bottleneck_id: b.id,
      name: b.name,
      name_en: b.name_en || "",
      recent_innovation_count: recentCount,
      prior_innovation_count: priorCount,
      total_innovation_count: totalCount,
      recent_paper_count: recentPaperSet.size,
      total_paper_count: paperSet.size,
      recent_share: recentCount / totalCount,
      momentum_delta: recentCount - priorCount,
      latest_ingested_date: latestDate,
      high_delta_count: highCount,
      high_delta_ratio: highCount / totalCount,
      paper_ids: Array.from(paperSet),
      innovation_ids: items.map((i) => i.innovation_id),
    });
  }

  risingBottlenecks.sort((a, b) => {
    if (b.recent_innovation_count !== a.recent_innovation_count) {
      return b.recent_innovation_count - a.recent_innovation_count;
    }
    const posMomA = Math.max(0, a.momentum_delta);
    const posMomB = Math.max(0, b.momentum_delta);
    if (posMomB !== posMomA) return posMomB - posMomA;
    if (b.high_delta_count !== a.high_delta_count) {
      return b.high_delta_count - a.high_delta_count;
    }
    if (b.total_innovation_count !== a.total_innovation_count) {
      return b.total_innovation_count - a.total_innovation_count;
    }
    return a.bottleneck_id.localeCompare(b.bottleneck_id);
  });

  return {
    cooccurrence_matrix: {
      red_ocean_min_count: redOceanMin,
      rows,
      columns,
      cells,
    },
    top_attacked_targets: topAttackedTargets,
    rising_bottlenecks: risingBottlenecks,
  };
}

export function renderInsightsView({
  doc,
  payload,
  insightsState,
  onUpdateInsightsState,
  readerState,
  actions,
  registerCleanup = null,
}) {
  const win = doc?.defaultView || (typeof window !== "undefined" ? window : null);
  const motionScope = createMotionScope();
  let activeDrilldownMotionHandle = null;

  function cancelDrilldownMotion() {
    if (activeDrilldownMotionHandle) {
      motionScope.cancel(activeDrilldownMotionHandle);
      activeDrilldownMotionHandle = null;
    }
  }

  registerCleanup?.(() => {
    cancelDrilldownMotion();
    motionScope.cancelAll();
  });
  const domains = payload.domains || [];
  const bottlenecks = payload.bottlenecks || [];
  const mechanisms = payload.mechanisms || [];
  const verdicts = payload.substantive_delta_verdicts || [];
  const allPapers = payload.papers || [];
  const allInnovations = normalizeAllInnovations(payload);
  const precomputed = payload.insights_analytics || {};
  const redOceanMin =
    Number(precomputed.cooccurrence_matrix?.red_ocean_min_count) || DEFAULT_RED_OCEAN_MIN;
  const recentWindowDays = Number(precomputed.recent_window_days) || 14;
  const referenceDate = precomputed.reference_date || "";

  const domainNameById = new Map(domains.map((d) => [d.id, d.name]));
  const bottleneckById = new Map(bottlenecks.map((b) => [b.id, b]));
  const mechanismById = new Map(mechanisms.map((m) => [m.id, m]));
  const verdictNameById = new Map(verdicts.map((v) => [v.id, v.name]));
  const paperById = new Map(allPapers.map((p) => [p.paper_id, p]));
  const innovationById = new Map(allInnovations.map((inn) => [inn.innovation_id, inn]));

  const canonicalTargetNameById = new Map();
  for (const item of precomputed.top_attacked_targets || []) {
    if (item.target_id && item.name) {
      canonicalTargetNameById.set(item.target_id, item.name);
    }
  }
  const orderedForTargets = [...allPapers].sort((a, b) => {
    const dCmp = String(a.ingested_date || "").localeCompare(String(b.ingested_date || ""));
    if (dCmp !== 0) return dCmp;
    const nCmp = (Number(a.source_issue_number) || 0) - (Number(b.source_issue_number) || 0);
    if (nCmp !== 0) return nCmp;
    return String(a.paper_id || "").localeCompare(String(b.paper_id || ""));
  });
  for (const paper of orderedForTargets) {
    for (const rawT of paper.prior_targets || []) {
      const tid = normalizeTargetKey(rawT);
      if (tid && rawT.name && !canonicalTargetNameById.has(tid)) {
        canonicalTargetNameById.set(tid, rawT.name);
      }
    }
  }

  let state = {
    ...createEmptyInsightsState(),
    ...insightsState,
  };

  const rootNode = el(doc, "main", {
    className: "insights-workbench-root",
    dataset: { role: "insights-view" },
  });

  const drilldownInner = el(doc, "div", { className: "drawer-collapse-inner" });
  const drilldownHost = el(
    doc,
    "div",
    {
      className: "insights-drilldown-host",
      dataset: { role: "insights-drilldown-host", open: "false" },
    },
    [drilldownInner]
  );
  let isAtlasMounted = false;

  function syncAtlasSelectionHighlights() {
    const sel = state.drillSelection;
    for (const cellBtn of Array.from(rootNode.querySelectorAll('[data-role="matrix-cell"]'))) {
      const selected =
        sel?.type === "cell" &&
        sel.bottleneckId === cellBtn.dataset.bottleneckId &&
        sel.mechanismId === cellBtn.dataset.mechanismId;
      cellBtn.classList.toggle("is-selected", selected);
      cellBtn.setAttribute("aria-pressed", selected ? "true" : "false");
    }

    for (const item of Array.from(rootNode.querySelectorAll('[data-role="top-target-item"]'))) {
      const selected = sel?.type === "target" && sel.targetId === item.dataset.targetId;
      item.classList.toggle("is-selected", selected);
      const trigger = item.querySelector('[data-action="drill-target"]');
      if (trigger) {
        trigger.setAttribute("aria-pressed", selected ? "true" : "false");
      }
    }

    for (const item of Array.from(rootNode.querySelectorAll('[data-role="rising-bottleneck-item"]'))) {
      const selected = sel?.type === "bottleneck" && sel.bottleneckId === item.dataset.bottleneckId;
      item.classList.toggle("is-selected", selected);
      const trigger = item.querySelector('[data-action="drill-rising-bottleneck"]');
      if (trigger) {
        trigger.setAttribute("aria-pressed", selected ? "true" : "false");
      }
    }
  }

  function renderDrilldownIntoHost(analytics, { animate = false } = {}) {
    cancelDrilldownMotion();
    const panel = renderDrilldownPanel(analytics);
    if (!panel) {
      drilldownHost.dataset.open = "false";
      drilldownHost.classList.remove("is-open");
      const existingPanel = drilldownInner.querySelector?.('[data-role="insights-drilldown-panel"]');
      if (animate && existingPanel) {
        activeDrilldownMotionHandle = motionScope.track(
          animateExit(
            existingPanel,
            {
              opacity: [1, 0],
              transform: ["translateY(0px)", "translateY(-6px)"],
            },
            {
              duration: 170,
              win,
              onComplete() {
                if (drilldownHost.dataset.open === "false") {
                  drilldownInner.replaceChildren();
                }
              },
            }
          )
        );
      } else {
        drilldownInner.replaceChildren();
      }
      return;
    }

    drilldownHost.dataset.open = "true";
    drilldownHost.classList.add("is-open");
    drilldownInner.replaceChildren(panel);

    if (animate) {
      const panelHandle = animateElement(
        panel,
        {
          opacity: [0, 1],
          transform: ["translateY(8px)", "translateY(0px)"],
        },
        { duration: 220, win }
      );
      const cards = Array.from(panel.querySelectorAll('[data-role="drilldown-innovation-card"]'));
      const cardsHandle =
        cards.length > 0
          ? animateStagger(
              cards,
              {
                opacity: [0, 1],
                transform: ["translateY(6px)", "translateY(0px)"],
              },
              { stepMs: 24, maxStaggerItems: 6, duration: 190, win }
            )
          : null;

      activeDrilldownMotionHandle = motionScope.track({
        finished: Promise.all([panelHandle.finished, cardsHandle?.finished].filter(Boolean)).then(
          () => {}
        ),
        cancel() {
          panelHandle.cancel();
          cardsHandle?.cancel?.();
        },
      });
    }
  }

  function updateDrillSelectionInPlace(nextDrillSelection) {
    state = { ...state, drillSelection: nextDrillSelection };
    onUpdateInsightsState?.(state);
    if (!isAtlasMounted || state.activeTab !== "atlas") {
      renderContent();
      return;
    }
    syncAtlasSelectionHighlights();
    const { analytics } = resolveActiveAnalytics();
    renderDrilldownIntoHost(analytics, { animate: true });
  }

  function commitState(patch) {
    state = { ...state, ...patch };
    onUpdateInsightsState?.(state);
    renderContent();
  }

  function resolveActiveAnalytics() {
    const selectedDomainSet = new Set(state.domains || []);
    const scopedPapers =
      selectedDomainSet.size === 0
        ? allPapers
        : allPapers.filter((p) => (p.domains || []).some((dId) => selectedDomainSet.has(dId)));
    const scopedInnovations =
      selectedDomainSet.size === 0
        ? allInnovations
        : allInnovations.filter((inn) =>
            (inn.domains || []).some((dId) => selectedDomainSet.has(dId))
          );

    if (
      selectedDomainSet.size === 0 &&
      precomputed.cooccurrence_matrix &&
      Array.isArray(precomputed.top_attacked_targets) &&
      Array.isArray(precomputed.rising_bottlenecks)
    ) {
      return {
        scopedPapers,
        scopedInnovations,
        analytics: precomputed,
      };
    }

    return {
      scopedPapers,
      scopedInnovations,
      analytics: computeScopedInsights({
        payload,
        scopedPapers,
        scopedInnovations,
        redOceanMin,
        recentWindowDays,
        referenceDate,
      }),
    };
  }

  function renderDomainFilterBar() {
    const selectedSet = new Set(state.domains || []);
    return el(
      doc,
      "nav",
      {
        className: "domain-filter-tray insights-domain-tray",
        "aria-label": "规律洞察研究领域范围筛选",
        dataset: { role: "insights-domain-filter" },
      },
      [
        el(doc, "span", { className: "filter-label", textContent: "统计范围" }),
        el(doc, "button", {
          type: "button",
          className: "domain-pill",
          "aria-pressed": selectedSet.size === 0 ? "true" : "false",
          dataset: { action: "clear-insights-domains" },
          textContent: "全部领域",
          onClick: () => commitState({ domains: [] }),
        }),
        ...domains.map((domain) =>
          el(doc, "button", {
            type: "button",
            className: "domain-pill",
            "aria-pressed": selectedSet.has(domain.id) ? "true" : "false",
            dataset: { action: "toggle-insights-domain", domainId: domain.id },
            textContent: domain.name,
            onClick: () =>
              commitState({
                domains: toggleToken(state.domains || [], domain.id),
              }),
          })
        ),
      ]
    );
  }

  function renderCooccurrenceMatrix(matrix) {
    const rows = matrix.rows || [];
    const columns = matrix.columns || [];
    const cellByKey = new Map(
      (matrix.cells || []).map((cell) => [`${cell.bottleneck_id}::${cell.mechanism_id}`, cell])
    );

    const legend = el(doc, "div", { className: "matrix-zone-legend" }, [
      el(doc, "span", {
        className: "matrix-legend-chip zone-red-ocean",
        textContent: `红海高频格（>= ${redOceanMin} 条创新点）`,
      }),
      el(doc, "span", {
        className: "matrix-legend-chip zone-moderate",
        textContent: "活跃探索格（2 条）",
      }),
      el(doc, "span", {
        className: "matrix-legend-chip zone-blue-seed",
        textContent: "蓝海萌芽格（1 条）",
      }),
      el(doc, "span", {
        className: "matrix-legend-chip zone-blue-blank",
        textContent: "蓝海空白格（0 条待破局）",
      }),
    ]);

    const thead = el(doc, "thead", {}, [
      el(doc, "tr", {}, [
        el(doc, "th", {
          scope: "col",
          className: "matrix-corner-header",
          textContent: "共性痛点 \\ 核心机制",
        }),
        ...columns.map((col) =>
          el(
            doc,
            "th",
            {
              scope: "col",
              className: "matrix-col-header",
              dataset: { mechanismId: col.id },
            },
            [
              el(doc, "span", { className: "matrix-axis-title", textContent: col.name }),
              el(doc, "span", {
                className: "matrix-axis-subcount",
                textContent: `${col.total_innovations || 0} 条`,
              }),
            ]
          )
        ),
      ]),
    ]);

    const tbodyRows = rows.map((row) => {
      const tdCells = columns.map((col) => {
        const cell = cellByKey.get(`${row.id}::${col.id}`) || {
          bottleneck_id: row.id,
          mechanism_id: col.id,
          innovation_count: 0,
          paper_count: 0,
          high_delta_count: 0,
          high_delta_ratio: 0,
          density_zone: "blue-ocean-blank",
          innovation_ids: [],
          paper_ids: [],
        };

        const isSelected =
          state.drillSelection?.type === "cell" &&
          state.drillSelection.bottleneckId === row.id &&
          state.drillSelection.mechanismId === col.id;

        const zoneClass = `matrix-cell-btn zone-${cell.density_zone}${
          isSelected ? " is-selected" : ""
        }`;
        const pctLabel =
          cell.innovation_count > 0
            ? `高增量 ${formatRatioPercent(cell.high_delta_ratio)}`
            : "空白蓝海";

        return el(doc, "td", { className: "matrix-grid-td" }, [
          el(
            doc,
            "button",
            {
              type: "button",
              className: zoneClass,
              "aria-pressed": isSelected ? "true" : "false",
              dataset: {
                role: "matrix-cell",
                bottleneckId: row.id,
                mechanismId: col.id,
                count: String(cell.innovation_count),
                highDeltaCount: String(cell.high_delta_count),
                highDeltaRatio: String(cell.high_delta_ratio),
                densityZone: cell.density_zone,
              },
              onClick: () =>
                updateDrillSelectionInPlace({
                  type: "cell",
                  bottleneckId: row.id,
                  mechanismId: col.id,
                }),
            },
            [
              el(doc, "span", {
                className: "matrix-cell-count",
                textContent: String(cell.innovation_count),
              }),
              el(doc, "span", {
                className: "matrix-cell-meta",
                textContent: pctLabel,
              }),
            ]
          ),
        ]);
      });

      return el(doc, "tr", { dataset: { bottleneckRowId: row.id } }, [
        el(doc, "th", { scope: "row", className: "matrix-row-header" }, [
          el(doc, "span", { className: "matrix-axis-title", textContent: row.name }),
          el(doc, "span", {
            className: "matrix-axis-subcount",
            textContent: `${row.total_innovations || 0} 条`,
          }),
        ]),
        ...tdCells,
      ]);
    });

    const table = el(
      doc,
      "table",
      {
        className: "cooccurrence-matrix-table",
        dataset: { role: "cooccurrence-matrix" },
      },
      [thead, el(doc, "tbody", {}, tbodyRows)]
    );

    return el(
      doc,
      "section",
      {
        className: "insights-matrix-panel",
        dataset: { role: "cooccurrence-matrix-section" },
      },
      [
        el(doc, "header", { className: "insights-section-header" }, [
          el(doc, "div", {}, [
            el(doc, "h2", {
              className: "insights-section-heading",
              textContent: "痛点-机制共现矩阵热力图",
            }),
            el(doc, "p", {
              className: "insights-section-lead",
              textContent:
                "基于受控标签注册表归一化双轴聚合，点击任意交叉格立即下钻查看对应原子创新点与所属论文。",
            }),
          ]),
          legend,
        ]),
        el(doc, "div", { className: "matrix-scroll-viewport" }, [table]),
      ]
    );
  }

  function renderTrendBoards(topTargets, risingBottlenecks) {
    const targetItems =
      topTargets.length === 0
        ? [
            el(doc, "li", {
              className: "trend-empty-item",
              textContent: "当前领域范围内暂无前驱靶子记录。",
            }),
          ]
        : topTargets.map((target, idx) => {
            const isSelected =
              state.drillSelection?.type === "target" &&
              state.drillSelection.targetId === target.target_id;
            return el(
              doc,
              "li",
              {
                className: isSelected ? "trend-rank-item is-selected" : "trend-rank-item",
                dataset: {
                  role: "top-target-item",
                  targetId: target.target_id,
                  paperCount: String(target.attacking_paper_count),
                  innovationCount: String(target.innovation_count),
                },
              },
              [
                el(
                  doc,
                  "button",
                  {
                    type: "button",
                    className: "trend-rank-trigger",
                    "aria-pressed": isSelected ? "true" : "false",
                    dataset: {
                      action: "drill-target",
                      targetId: target.target_id,
                    },
                    onClick: () =>
                      updateDrillSelectionInPlace({
                        type: "target",
                        targetId: target.target_id,
                      }),
                  },
                  [
                    el(doc, "div", { className: "trend-rank-top" }, [
                      el(doc, "span", {
                        className: "trend-rank-index",
                        textContent: `#${idx + 1}`,
                      }),
                      el(doc, "strong", {
                        className: "trend-rank-name",
                        textContent: target.name,
                      }),
                      target.year_or_venue
                        ? el(doc, "span", {
                            className: "trend-rank-venue",
                            textContent: target.year_or_venue,
                          })
                        : null,
                    ]),
                    el(doc, "div", { className: "trend-rank-metrics" }, [
                      el(doc, "span", {
                        className: "trend-metric-pill",
                        textContent: `${target.attacking_paper_count} 篇文献攻击`,
                      }),
                      el(doc, "span", {
                        className: "trend-metric-pill",
                        textContent: `${target.innovation_count} 条关联创新点`,
                      }),
                      el(doc, "span", {
                        className: "trend-metric-pill trend-metric-high-delta",
                        textContent: `高增量 ${formatRatioPercent(target.high_delta_ratio)}`,
                      }),
                    ]),
                    target.challenged_assumptions?.[0]
                      ? el(doc, "p", { className: "trend-rank-excerpt" }, [
                          "核心被挑战假设：",
                          ...renderInlineRichText(doc, target.challenged_assumptions[0]),
                        ])
                      : null,
                  ]
                ),
              ]
            );
          });

    const risingItems =
      risingBottlenecks.length === 0
        ? [
            el(doc, "li", {
              className: "trend-empty-item",
              textContent: "当前领域范围内暂无升温痛点数据。",
            }),
          ]
        : risingBottlenecks.map((item, idx) => {
            const isSelected =
              state.drillSelection?.type === "bottleneck" &&
              state.drillSelection.bottleneckId === item.bottleneck_id;
            const momentumSign =
              item.momentum_delta > 0 ? `+${item.momentum_delta}` : String(item.momentum_delta);

            return el(
              doc,
              "li",
              {
                className: isSelected ? "trend-rank-item is-selected" : "trend-rank-item",
                dataset: {
                  role: "rising-bottleneck-item",
                  bottleneckId: item.bottleneck_id,
                  recentCount: String(item.recent_innovation_count),
                  totalCount: String(item.total_innovation_count),
                },
              },
              [
                el(
                  doc,
                  "button",
                  {
                    type: "button",
                    className: "trend-rank-trigger",
                    "aria-pressed": isSelected ? "true" : "false",
                    dataset: {
                      action: "drill-rising-bottleneck",
                      bottleneckId: item.bottleneck_id,
                    },
                    onClick: () =>
                      updateDrillSelectionInPlace({
                        type: "bottleneck",
                        bottleneckId: item.bottleneck_id,
                      }),
                  },
                  [
                    el(doc, "div", { className: "trend-rank-top" }, [
                      el(doc, "span", {
                        className: "trend-rank-index",
                        textContent: `#${idx + 1}`,
                      }),
                      el(doc, "strong", {
                        className: "trend-rank-name",
                        textContent: item.name,
                      }),
                    ]),
                    el(doc, "div", { className: "trend-rank-metrics" }, [
                      el(doc, "span", {
                        className: "trend-metric-pill",
                        textContent: `近 ${recentWindowDays} 天新增 ${item.recent_innovation_count} / 总计 ${item.total_innovation_count}`,
                      }),
                      el(doc, "span", {
                        className: "trend-metric-pill",
                        textContent: `动量差 ${momentumSign}`,
                      }),
                      el(doc, "span", {
                        className: "trend-metric-pill trend-metric-high-delta",
                        textContent: `高增量 ${formatRatioPercent(item.high_delta_ratio)}`,
                      }),
                    ]),
                  ]
                ),
              ]
            );
          });

    return el(doc, "section", { className: "insights-trends-grid" }, [
      el(
        doc,
        "section",
        {
          className: "insights-trend-card",
          dataset: { role: "top-targets-board" },
        },
        [
          el(doc, "h2", {
            className: "insights-section-heading",
            textContent: "高频被攻击前驱靶子榜",
          }),
          el(doc, "p", {
            className: "insights-section-lead",
            textContent: "跨拼写归一聚合最常被新文献推翻或改进的代表性基线。",
          }),
          el(doc, "ol", { className: "trend-rank-list" }, targetItems),
        ]
      ),
      el(
        doc,
        "section",
        {
          className: "insights-trend-card",
          dataset: { role: "rising-bottlenecks-board" },
        },
        [
          el(doc, "h2", {
            className: "insights-section-heading",
            textContent: "近期升温痛点榜",
          }),
          el(doc, "p", {
            className: "insights-section-lead",
            textContent: `对比近 ${recentWindowDays} 天收录窗口与早期基线的攻关热度及高增量比例。`,
          }),
          el(doc, "ol", { className: "trend-rank-list" }, risingItems),
        ]
      ),
    ]);
  }

  function resolveDrilldownContext(analytics) {
    const sel = state.drillSelection;
    if (!sel) return null;

    if (sel.type === "cell") {
      const bEntry = bottleneckById.get(sel.bottleneckId);
      const mEntry = mechanismById.get(sel.mechanismId);
      const cell = (analytics.cooccurrence_matrix?.cells || []).find(
        (c) => c.bottleneck_id === sel.bottleneckId && c.mechanism_id === sel.mechanismId
      );
      const matchedInnovations = (cell?.innovation_ids || [])
        .map((id) => innovationById.get(id))
        .filter(Boolean);
      const paperIds = Array.from(
        new Set(matchedInnovations.map((inn) => inn.paper_id).filter(Boolean))
      );

      return {
        heading: `交叉格下钻：「${bEntry?.name || sel.bottleneckId}」 × 「${
          mEntry?.name || sel.mechanismId
        }」`,
        isBlankCell: matchedInnovations.length === 0,
        matchedInnovations,
        paperIds,
        innovationFilterJump: {
          domains: [...(state.domains || [])],
          bottlenecks: [sel.bottleneckId],
          mechanisms: [sel.mechanismId],
        },
      };
    }

    if (sel.type === "target") {
      const targetEntry = (analytics.top_attacked_targets || []).find(
        (t) => t.target_id === sel.targetId
      );
      const matchedInnovations = (targetEntry?.innovation_ids || [])
        .map((id) => innovationById.get(id))
        .filter(Boolean);
      const paperIds = targetEntry?.paper_ids || [];
      const targetName = targetEntry?.name || sel.targetId;

      return {
        heading: `前驱靶子下钻：围绕「${targetName}」的攻关脉络`,
        subtitle: targetEntry?.challenged_assumptions?.[0]
          ? `高频被挑战旧假设：${targetEntry.challenged_assumptions[0]}`
          : "",
        isBlankCell: false,
        matchedInnovations,
        paperIds,
        innovationFilterJump: {
          domains: [...(state.domains || [])],
          query: targetName,
        },
      };
    }

    if (sel.type === "bottleneck") {
      const bEntry = bottleneckById.get(sel.bottleneckId);
      const trendEntry = (analytics.rising_bottlenecks || []).find(
        (item) => item.bottleneck_id === sel.bottleneckId
      );
      const matchedInnovations = (trendEntry?.innovation_ids || [])
        .map((id) => innovationById.get(id))
        .filter(Boolean);
      const paperIds = trendEntry?.paper_ids || [];

      return {
        heading: `升温痛点下钻：「${bEntry?.name || sel.bottleneckId}」`,
        isBlankCell: matchedInnovations.length === 0,
        matchedInnovations,
        paperIds,
        innovationFilterJump: {
          domains: [...(state.domains || [])],
          bottlenecks: [sel.bottleneckId],
        },
      };
    }

    return null;
  }

  function renderDrilldownPanel(analytics) {
    const ctx = resolveDrilldownContext(analytics);
    if (!ctx) return null;

    const headerActions = [];
    if (ctx.paperIds.length > 0) {
      headerActions.push(
        el(doc, "button", {
          type: "button",
          className: "btn btn-active-basket",
          dataset: { action: "synthesize-drilldown-papers" },
          textContent: `横向对比关联文献（${ctx.paperIds.length} 篇）`,
          onClick: () =>
            commitState({
              activeTab: "synthesis",
              selectedPaperIds: [...ctx.paperIds],
              synthesisInitialized: true,
            }),
        })
      );
    }
    headerActions.push(
      el(doc, "button", {
        type: "button",
        className: "btn",
        dataset: { action: "jump-drilldown-to-innovations" },
        textContent: "前往原子创新点检索台深筛",
        onClick: () => actions.onDrillInnovations?.(ctx.innovationFilterJump),
      }),
      el(doc, "button", {
        type: "button",
        className: "btn",
        dataset: { action: "clear-drilldown" },
        textContent: "收起下钻",
        onClick: () => updateDrillSelectionInPlace(null),
      })
    );

    const bodyChildren = [];
    if (ctx.matchedInnovations.length === 0) {
      bodyChildren.push(
        el(doc, "div", { className: "drilldown-blank-notice" }, [
          el(doc, "p", {
            className: "drilldown-blank-headline",
            textContent:
              "蓝海空白坐标：当前筛选范围内尚无已读文献采用该机制攻克此痛点。",
          }),
          el(doc, "p", {
            className: "drilldown-blank-copy",
            textContent:
              "可结合该行其他机制的失效边界与该列机制的生效前提，评估跨机制正交迁移的选题切入空间。",
          }),
        ])
      );
    } else {
      const parentLinks = ctx.paperIds
        .map((pid) => paperById.get(pid))
        .filter(Boolean)
        .map((paper) =>
          el(
            doc,
            "a",
            {
              className: "drilldown-paper-pill",
              href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
              dataset: {
                action: "open-drilldown-paper-summary",
                paperId: paper.paper_id,
              },
              onClick: (evt) => {
                evt.preventDefault();
                actions.onOpenPaper?.(paper.paper_id);
              },
            },
            [...renderInlineRichText(doc, paper.title_zh), `（${paper.publication_status || paper.year}）`]
          )
        );

      bodyChildren.push(
        el(doc, "div", { className: "drilldown-papers-strip" }, [
          el(doc, "span", {
            className: "drilldown-papers-label",
            textContent: `关联文献（${ctx.paperIds.length} 篇）：`,
          }),
          ...parentLinks,
        ])
      );

      const cards = ctx.matchedInnovations.map((inn) => {
        const verdictId = inn.substantive_delta_verdict || "";
        const verdictLabel = verdictNameById.get(verdictId) || verdictId || "未标注判别";
        const parentPaper = paperById.get(inn.paper_id);

        return el(
          doc,
          "article",
          {
            className: "drilldown-innovation-sheet",
            dataset: {
              role: "drilldown-innovation-card",
              innovationId: inn.innovation_id,
              paperId: inn.paper_id,
              verdict: verdictId,
            },
          },
          [
            el(doc, "header", { className: "workbench-innovation-header" }, [
              el(doc, "div", { className: "workbench-innovation-title-group" }, [
                el(
                  doc,
                  "h3",
                  { className: "workbench-innovation-title" },
                  renderInlineRichText(doc, inn.title)
                ),
                el(doc, "p", { className: "workbench-parent-paper-row" }, [
                  el(doc, "span", { className: "parent-paper-prefix", textContent: "所属论文：" }),
                  el(
                    doc,
                    "a",
                    {
                      className: "parent-paper-link",
                      href: `#/paper/${encodeURIComponent(inn.paper_id)}`,
                      dataset: {
                        action: "open-drilldown-paper",
                        paperId: inn.paper_id,
                      },
                      onClick: (evt) => {
                        evt.preventDefault();
                        actions.onOpenPaper?.(inn.paper_id);
                      },
                    },
                    renderInlineRichText(doc, inn.paper_title_zh || parentPaper?.title_zh || inn.paper_id)
                  ),
                ]),
              ]),
              el(doc, "span", {
                className: verdictSealClass(verdictId),
                textContent: verdictLabel,
              }),
            ]),
            el(doc, "div", { className: "axis-chip-row" }, [
              ...(inn.domains || []).map((dId) =>
                el(doc, "span", {
                  className: "domain-badge",
                  textContent: domainNameById.get(dId) || dId,
                })
              ),
              ...(inn.bottleneck_tags || []).map((bId) =>
                el(doc, "span", {
                  className: "axis-chip axis-chip-bottleneck",
                  textContent: `痛点：${bottleneckById.get(bId)?.name || bId}`,
                })
              ),
              ...(inn.mechanism_tags || []).map((mId) =>
                el(doc, "span", {
                  className: "axis-chip axis-chip-mechanism",
                  textContent: `机制：${mechanismById.get(mId)?.name || mId}`,
                })
              ),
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
          ]
        );
      });

      bodyChildren.push(el(doc, "div", { className: "drilldown-cards-list" }, cards));
    }

    return el(
      doc,
      "section",
      {
        className: "insights-drilldown-ledger",
        dataset: { role: "insights-drilldown-panel", open: "true" },
      },
      [
        el(doc, "header", { className: "insights-drilldown-header" }, [
          el(doc, "div", {}, [
            el(doc, "h2", {
              className: "insights-section-heading",
              textContent: ctx.heading,
            }),
            el(
              doc,
              "p",
              { className: "insights-section-lead" },
              ctx.subtitle
                ? renderInlineRichText(doc, ctx.subtitle)
                : [
                    `共命中 ${ctx.matchedInnovations.length} 条原子创新点，涉及 ${ctx.paperIds.length} 篇已读文献。`,
                  ]
            ),
          ]),
          el(doc, "div", { className: "insights-drilldown-actions" }, headerActions),
        ]),
        ...bodyChildren,
      ]
    );
  }

  function resolveValidBasketIds() {
    return Array.from(
      new Set((readerState?.contrastBasketIds || []).filter((id) => paperById.has(id)))
    );
  }

  function resolveSynthesisPaperIds(scopedPapers) {
    const explicit = Array.from(
      new Set((state.selectedPaperIds || []).filter((id) => paperById.has(id)))
    );
    if (state.synthesisInitialized || explicit.length > 0) {
      return explicit;
    }
    const basketIds = resolveValidBasketIds();
    if (basketIds.length > 0) {
      return basketIds;
    }
    return scopedPapers.map((p) => p.paper_id);
  }

  function renderInsightsModeBar(scopedPapers) {
    const isSynthesis = state.activeTab === "synthesis";
    const activeSynthIds = resolveSynthesisPaperIds(scopedPapers);
    const validBasketIds = resolveValidBasketIds();

    return el(
      doc,
      "section",
      {
        className: "insights-mode-bar",
        "aria-label": "规律洞察与横向对比工作模式切换",
        dataset: { role: "insights-mode-bar" },
      },
      [
        el(doc, "div", { className: "insights-mode-tabs" }, [
          el(doc, "button", {
            type: "button",
            className: !isSynthesis ? "insights-mode-tab is-active" : "insights-mode-tab",
            "aria-pressed": !isSynthesis ? "true" : "false",
            dataset: { action: "switch-insights-tab", tab: "atlas" },
            textContent: "痛点-机制热力图与趋势榜",
            onClick: () => commitState({ activeTab: "atlas" }),
          }),
          el(doc, "button", {
            type: "button",
            className: isSynthesis ? "insights-mode-tab is-active" : "insights-mode-tab",
            "aria-pressed": isSynthesis ? "true" : "false",
            dataset: { action: "switch-insights-tab", tab: "synthesis" },
            textContent: `多篇横向对比表（${activeSynthIds.length} 篇）`,
            onClick: () =>
              commitState({
                activeTab: "synthesis",
                selectedPaperIds: activeSynthIds,
                synthesisInitialized: true,
              }),
          }),
        ]),
        el(doc, "div", { className: "insights-mode-shortcuts" }, [
          el(doc, "button", {
            type: "button",
            className: validBasketIds.length > 0 ? "btn btn-active-basket" : "btn",
            disabled: validBasketIds.length === 0 ? true : undefined,
            dataset: { action: "load-basket-into-synthesis" },
            textContent: `载入对比篮（${validBasketIds.length} 篇）`,
            onClick: () =>
              commitState({
                activeTab: "synthesis",
                selectedPaperIds: validBasketIds,
                synthesisInitialized: true,
              }),
          }),
          el(doc, "button", {
            type: "button",
            className: "btn",
            disabled: scopedPapers.length === 0 ? true : undefined,
            dataset: { action: "load-scoped-into-synthesis" },
            textContent: `全选当前领域文献（${scopedPapers.length} 篇）`,
            onClick: () =>
              commitState({
                activeTab: "synthesis",
                selectedPaperIds: scopedPapers.map((p) => p.paper_id),
                synthesisInitialized: true,
              }),
          }),
        ]),
      ]
    );
  }

  function renderSynthesisRow(paper) {
    const domainBadges = (paper.domains || []).map((dId) =>
      el(doc, "span", {
        className: "domain-badge",
        dataset: { domainId: dId },
        textContent: domainNameById.get(dId) || dId,
      })
    );

    const metaTokens = [
      paper.publication_status,
      paper.year ? String(paper.year) : "",
      paper.authors_affiliation,
    ]
      .filter(Boolean)
      .map((token) => el(doc, "span", { className: "synthesis-meta-token", textContent: token }));

    const paperCol = el(
      doc,
      "th",
      {
        scope: "row",
        className: "synthesis-cell synthesis-sticky-col",
        dataset: { col: "paper" },
      },
      [
        el(
          doc,
          "a",
          {
            className: "synthesis-paper-title-link",
            href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
            dataset: { action: "open-synthesis-paper", paperId: paper.paper_id },
            onClick: (evt) => {
              evt.preventDefault();
              actions.onOpenPaper?.(paper.paper_id);
            },
          },
          renderInlineRichText(doc, paper.title_zh || paper.title_en || paper.paper_id)
        ),
        metaTokens.length > 0
          ? el(doc, "div", { className: "synthesis-meta-row" }, metaTokens)
          : null,
        domainBadges.length > 0
          ? el(doc, "div", { className: "synthesis-domains-row" }, domainBadges)
          : null,
        el(doc, "div", { className: "synthesis-report-jump-row" }, [
          el(doc, "a", {
            className: "ext-link",
            href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
            dataset: { action: "open-synthesis-paper-report", paperId: paper.paper_id },
            textContent: "直达构思脉络报告",
            onClick: (evt) => {
              evt.preventDefault();
              actions.onOpenPaper?.(paper.paper_id);
            },
          }),
        ]),
      ]
    );

    const rawTargets = paper.prior_targets || [];
    const targetBlocks =
      rawTargets.length > 0
        ? rawTargets.map((target) => {
            const tid = normalizeTargetKey(target);
            const canonicalName = canonicalTargetNameById.get(tid) || target.name || tid;
            return el(doc, "div", { className: "synthesis-target-entry" }, [
              el(doc, "div", { className: "synthesis-target-head" }, [
                el(doc, "strong", {
                  className: "synthesis-target-name",
                  textContent: canonicalName,
                }),
                target.year_or_venue
                  ? el(doc, "span", {
                      className: "synthesis-target-venue",
                      textContent: target.year_or_venue,
                    })
                  : null,
              ]),
              target.challenged_assumption
                ? el(
                    doc,
                    "p",
                    { className: "synthesis-subcopy" },
                    renderInlineRichText(doc, target.challenged_assumption)
                  )
                : null,
            ]);
          })
        : [
            el(
              doc,
              "p",
              { className: "synthesis-subcopy" },
              renderInlineRichText(doc, paper.true_bottleneck || "未单列前驱靶子")
            ),
          ];

    const targetsCol = el(
      doc,
      "td",
      { className: "synthesis-cell", dataset: { col: "prior-targets" } },
      targetBlocks
    );

    const paperInnovations = paper.atomic_innovations || [];
    const mechanismBlocks =
      paperInnovations.length > 0
        ? paperInnovations.map((inn) =>
            el(doc, "div", { className: "synthesis-mechanism-entry" }, [
              el(
                doc,
                "strong",
                { className: "synthesis-entry-title" },
                renderInlineRichText(doc, inn.title || "")
              ),
              inn.mechanism_change
                ? el(
                    doc,
                    "p",
                    { className: "synthesis-subcopy" },
                    renderInlineRichText(doc, inn.mechanism_change)
                  )
                : null,
              (inn.mechanism_tags || []).length > 0
                ? el(
                    doc,
                    "div",
                    { className: "synthesis-chip-strip" },
                    (inn.mechanism_tags || []).map((mId) =>
                      el(doc, "span", {
                        className: "axis-chip axis-chip-mechanism",
                        textContent: mechanismById.get(mId)?.name || mId,
                      })
                    )
                  )
                : null,
            ])
          )
        : [
            el(
              doc,
              "p",
              { className: "synthesis-subcopy" },
              renderInlineRichText(doc, paper.breakthrough_point || "未提取原子创新点机制")
            ),
          ];

    const mechanismsCol = el(
      doc,
      "td",
      { className: "synthesis-cell", dataset: { col: "mechanisms" } },
      mechanismBlocks
    );

    const formulas = paper.method_backbone?.core_formulas || [];
    const formulaBlocks =
      formulas.length > 0
        ? formulas.map((formula) =>
            el(
              doc,
              "div",
              { className: "synthesis-formula-entry", dataset: { role: "synthesis-formula" } },
              [
                formula.name
                  ? el(
                      doc,
                      "span",
                      { className: "synthesis-formula-label" },
                      renderInlineRichText(doc, formula.name)
                    )
                  : null,
                renderMathElement(doc, formula.latex || "", { displayMode: true }),
              ]
            )
          )
        : [
            el(doc, "p", {
              className: "synthesis-muted-empty",
              textContent: "未提取形式化核心公式",
            }),
          ];

    const formulasCol = el(
      doc,
      "td",
      { className: "synthesis-cell synthesis-formula-col", dataset: { col: "formulas" } },
      formulaBlocks
    );

    const evidenceItems = paper.evidence_items || [];
    const evidenceBlocks =
      evidenceItems.length > 0
        ? evidenceItems.map((ev) =>
            el(doc, "div", { className: "synthesis-evidence-entry" }, [
              el(
                doc,
                "p",
                { className: "synthesis-subcopy" },
                renderInlineRichText(doc, ev.claim || "")
              ),
              ev.provenance
                ? el(doc, "span", {
                    className: "provenance-tag",
                    dataset: { role: "synthesis-provenance" },
                    textContent: ev.provenance,
                  })
                : null,
            ])
          )
        : [
            el(
              doc,
              "p",
              { className: "synthesis-subcopy" },
              renderInlineRichText(doc, paper.hard_result || "未标注主实验收益")
            ),
          ];

    const evidenceCol = el(
      doc,
      "td",
      { className: "synthesis-cell", dataset: { col: "evidence" } },
      evidenceBlocks
    );

    const limitationLines = [];
    for (const inn of paperInnovations) {
      if (inn.preconditions_and_side_effects) {
        limitationLines.push({
          tag: "生效前提与代价",
          text: inn.preconditions_and_side_effects,
        });
      }
    }
    const critique = paper.critique_and_transfer || {};
    for (const assumption of critique.hidden_assumptions || []) {
      if (assumption) {
        limitationLines.push({ tag: "隐含假设", text: assumption });
      }
    }
    for (const boundary of critique.untested_boundaries || []) {
      if (boundary) {
        limitationLines.push({ tag: "未验证边界", text: boundary });
      }
    }

    const limitationBlocks =
      limitationLines.length > 0
        ? limitationLines.map((item) =>
            el(doc, "p", { className: "synthesis-limitation-line" }, [
              el(doc, "strong", {
                className: "synthesis-limitation-tag",
                textContent: `${item.tag}：`,
              }),
              ...renderInlineRichText(doc, item.text),
            ])
          )
        : [
            el(doc, "p", {
              className: "synthesis-muted-empty",
              textContent: "未记录额外副作用或边界",
            }),
          ];

    const limitationsCol = el(
      doc,
      "td",
      { className: "synthesis-cell", dataset: { col: "limitations" } },
      limitationBlocks
    );

    const verdictBlocks =
      paperInnovations.length > 0
        ? paperInnovations.map((inn) => {
            const vid = inn.substantive_delta_verdict || "";
            const vLabel = verdictNameById.get(vid) || vid || "未标注判别";
            return el(doc, "div", { className: "synthesis-verdict-entry" }, [
              el(doc, "div", { className: "synthesis-verdict-head" }, [
                el(doc, "span", {
                  className: verdictSealClass(vid),
                  dataset: { role: "synthesis-verdict-seal", verdict: vid },
                  textContent: vLabel,
                }),
                inn.title
                  ? el(
                      doc,
                      "span",
                      { className: "synthesis-verdict-inn-title" },
                      renderInlineRichText(doc, inn.title)
                    )
                  : null,
              ]),
              inn.verdict_rationale
                ? el(
                    doc,
                    "p",
                    { className: "synthesis-subcopy" },
                    renderInlineRichText(doc, inn.verdict_rationale)
                  )
                : null,
            ]);
          })
        : [
            el(doc, "p", {
              className: "synthesis-muted-empty",
              textContent: "暂无实质增量判别记录",
            }),
          ];

    const verdictsCol = el(
      doc,
      "td",
      { className: "synthesis-cell", dataset: { col: "verdicts" } },
      verdictBlocks
    );

    return el(
      doc,
      "tr",
      {
        className: "synthesis-matrix-row",
        dataset: { role: "synthesis-row", paperId: paper.paper_id },
      },
      [paperCol, targetsCol, mechanismsCol, formulasCol, evidenceCol, limitationsCol, verdictsCol]
    );
  }

  function renderSynthesisWorkspace(scopedPapers) {
    const activeSelectedIds = resolveSynthesisPaperIds(scopedPapers);
    const selectedSet = new Set(activeSelectedIds);
    const selectedPapers = activeSelectedIds.map((id) => paperById.get(id)).filter(Boolean);

    const candidateIds = new Set(scopedPapers.map((p) => p.paper_id));
    const extraSelectedPapers = selectedPapers.filter((p) => !candidateIds.has(p.paper_id));
    const candidatePapers = [...scopedPapers, ...extraSelectedPapers];

    const selectorPanel = el(
      doc,
      "section",
      {
        className: "synthesis-selector-panel",
        dataset: { role: "synthesis-selector-panel" },
      },
      [
        el(doc, "div", { className: "synthesis-selector-header" }, [
          el(doc, "div", {}, [
            el(doc, "h2", {
              className: "insights-section-heading",
              textContent: "多篇横向对比表",
            }),
            el(doc, "p", {
              className: "insights-section-lead",
              textContent: `当前已并排对齐 ${selectedPapers.length} 篇文献。可随时点选下方文献增删参比集合，或从对比篮与筛选结果一键批量载入。`,
            }),
          ]),
          el(doc, "div", { className: "synthesis-selector-actions" }, [
            el(doc, "button", {
              type: "button",
              className: "btn",
              disabled: selectedPapers.length === 0 ? true : undefined,
              dataset: { action: "clear-synthesis-selection" },
              textContent: "清空所选",
              onClick: () =>
                commitState({
                  selectedPaperIds: [],
                  synthesisInitialized: true,
                }),
            }),
          ]),
        ]),
        candidatePapers.length > 0
          ? el(
              doc,
              "div",
              {
                className: "synthesis-paper-pills",
                dataset: { role: "synthesis-paper-selector" },
              },
              candidatePapers.map((paper) => {
                const isPicked = selectedSet.has(paper.paper_id);
                return el(
                  doc,
                  "button",
                  {
                    type: "button",
                    className: isPicked ? "synthesis-paper-pill is-selected" : "synthesis-paper-pill",
                    "aria-pressed": isPicked ? "true" : "false",
                    dataset: {
                      action: "toggle-synthesis-paper",
                      paperId: paper.paper_id,
                    },
                    onClick: () =>
                      commitState({
                        selectedPaperIds: toggleToken(activeSelectedIds, paper.paper_id),
                        synthesisInitialized: true,
                      }),
                  },
                  renderInlineRichText(doc, paper.title_zh || paper.title_en || paper.paper_id)
                );
              })
            )
          : null,
      ]
    );

    if (selectedPapers.length === 0) {
      const validBasketIds = resolveValidBasketIds();
      return el(
        doc,
        "section",
        {
          className: "synthesis-workspace-panel",
          dataset: { role: "synthesis-table-section" },
        },
        [
          selectorPanel,
          el(
            doc,
            "div",
            {
              className: "empty-feed-notice synthesis-empty-notice",
              dataset: { role: "synthesis-empty-notice" },
            },
            [
              el(doc, "p", {
                textContent:
                  "尚未勾选参比文献。可点击上方任意文献标签加入横向拆表，或一键载入当前筛选范围内的全部文献。",
              }),
              el(doc, "div", { className: "synthesis-empty-actions" }, [
                validBasketIds.length > 0
                  ? el(doc, "button", {
                      type: "button",
                      className: "btn btn-primary",
                      dataset: { action: "empty-load-basket-synthesis" },
                      textContent: `载入对比篮文献（${validBasketIds.length} 篇）`,
                      onClick: () =>
                        commitState({
                          selectedPaperIds: validBasketIds,
                          synthesisInitialized: true,
                        }),
                    })
                  : null,
                scopedPapers.length > 0
                  ? el(doc, "button", {
                      type: "button",
                      className: "btn",
                      dataset: { action: "empty-load-scoped-synthesis" },
                      textContent: `载入当前领域文献（${scopedPapers.length} 篇）`,
                      onClick: () =>
                        commitState({
                          selectedPaperIds: scopedPapers.map((p) => p.paper_id),
                          synthesisInitialized: true,
                        }),
                    })
                  : null,
              ]),
            ]
          ),
        ]
      );
    }

    const columnSpecs = [
      { key: "paper", label: "论文与领域", sticky: true },
      { key: "prior-targets", label: "前驱靶子", sticky: false },
      { key: "mechanisms", label: "核心机制增量", sticky: false },
      { key: "formulas", label: "关键公式形式", sticky: false },
      { key: "evidence", label: "主实验收益与出处", sticky: false },
      { key: "limitations", label: "引入代价与局限", sticky: false },
      { key: "verdicts", label: "实质增量判别", sticky: false },
    ];

    const thead = el(doc, "thead", {}, [
      el(
        doc,
        "tr",
        {},
        columnSpecs.map((col) =>
          el(doc, "th", {
            scope: "col",
            className: col.sticky
              ? "synthesis-col-header synthesis-sticky-col"
              : "synthesis-col-header",
            dataset: { colHeader: col.key },
            textContent: col.label,
          })
        )
      ),
    ]);

    const tbody = el(
      doc,
      "tbody",
      {},
      selectedPapers.map((paper) => renderSynthesisRow(paper))
    );

    const table = el(
      doc,
      "table",
      {
        className: "multi-paper-synthesis-table",
        dataset: { role: "synthesis-table" },
      },
      [thead, tbody]
    );

    return el(
      doc,
      "section",
      {
        className: "synthesis-workspace-panel",
        dataset: { role: "synthesis-table-section" },
      },
      [
        selectorPanel,
        el(doc, "div", { className: "synthesis-scroll-viewport" }, [table]),
      ]
    );
  }

  function renderContent() {
    const { scopedPapers, analytics } = resolveActiveAnalytics();
    if (state.activeTab === "synthesis") {
      isAtlasMounted = false;
      cancelDrilldownMotion();
      rootNode.replaceChildren(
        ...[
          renderInsightsModeBar(scopedPapers),
          renderDomainFilterBar(),
          renderSynthesisWorkspace(scopedPapers),
        ].filter(Boolean)
      );
      return;
    }

    renderDrilldownIntoHost(analytics, { animate: false });
    isAtlasMounted = true;
    rootNode.replaceChildren(
      ...[
        renderInsightsModeBar(scopedPapers),
        renderDomainFilterBar(),
        renderCooccurrenceMatrix(analytics.cooccurrence_matrix),
        drilldownHost,
        renderTrendBoards(analytics.top_attacked_targets, analytics.rising_bottlenecks),
      ].filter(Boolean)
    );
  }

  renderContent();
  return rootNode;
}
