import { el } from "./dom.js";
import { animateElement, animateExit, animatePop } from "./motion.js";
import { renderInlineRichText } from "./renderers.js";

export const PRIMARY_WORKBENCH_VIEWS = Object.freeze([
  Object.freeze({
    kind: "daily",
    route: "#/daily",
    action: "nav-daily",
    shortLabel: "刊",
    label: "晨读刊流",
    icon: "daily",
    returnFullLabel: "返回晨读刊流",
    returnCompactLabel: "返回晨读",
    missingTargetName: "晨读刊流",
  }),
  Object.freeze({
    kind: "deck",
    route: "#/deck",
    action: "nav-deck",
    shortLabel: "览",
    label: "文献速览墙",
    icon: "deck",
    returnFullLabel: "返回文献速览墙",
    returnCompactLabel: "返回速览墙",
    missingTargetName: "文献速览墙",
  }),
  Object.freeze({
    kind: "innovations",
    route: "#/innovations",
    action: "nav-innovations",
    shortLabel: "点",
    label: "原子创新点检索",
    icon: "innovations",
    returnFullLabel: "返回原子创新点检索",
    returnCompactLabel: "返回创新点",
    missingTargetName: "原子创新点检索",
  }),
  Object.freeze({
    kind: "insights",
    route: "#/insights",
    action: "nav-insights",
    shortLabel: "察",
    label: "规律洞察与对比",
    icon: "insights",
    returnFullLabel: "返回规律洞察与对比",
    returnCompactLabel: "返回洞察",
    missingTargetName: "规律洞察与对比",
  }),
]);

export const MAIN_BRANCH_SLUG = "main";

export const PRIMARY_WORKBENCH_VIEW_BY_KIND = Object.freeze(
  Object.fromEntries(PRIMARY_WORKBENCH_VIEWS.map((view) => [view.kind, view]))
);

function safeDecodeSegment(raw) {
  try {
    return decodeURIComponent(String(raw || ""));
  } catch {
    return String(raw || "");
  }
}

export function parseWorkbenchRoute(hashRoute) {
  const raw = String(hashRoute || "").trim();
  const qIndex = raw.indexOf("?");
  const hashPathPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const query = qIndex >= 0 ? raw.slice(qIndex + 1) : "";

  let cleaned = hashPathPart.replace(/^#/, "").replace(/^\/+/, "");
  let branch = MAIN_BRANCH_SLUG;
  let explicitBranch = false;

  if (cleaned === "b" || cleaned.startsWith("b/")) {
    const rest = cleaned.slice(2);
    const slashIdx = rest.indexOf("/");
    const rawSlug = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    const decodedSlug = safeDecodeSegment(rawSlug).trim();
    if (decodedSlug) {
      branch = decodedSlug;
      explicitBranch = true;
    }
    cleaned = slashIdx >= 0 ? rest.slice(slashIdx + 1).replace(/^\/+/, "") : "";
  }

  let kind = "daily";
  let paperId = "";
  let recognized = true;

  if (cleaned === "") {
    kind = "daily";
  } else if (Object.hasOwn(PRIMARY_WORKBENCH_VIEW_BY_KIND, cleaned)) {
    kind = PRIMARY_WORKBENCH_VIEW_BY_KIND[cleaned].kind;
  } else if (cleaned.startsWith("paper/")) {
    kind = "paper";
    paperId = safeDecodeSegment(cleaned.slice("paper/".length)).trim();
  } else {
    kind = "daily";
    recognized = false;
  }

  return {
    branch,
    kind,
    paperId,
    query,
    explicitBranch,
    recognized,
  };
}

export function formatWorkbenchRoute({
  branch = MAIN_BRANCH_SLUG,
  kind = "daily",
  paperId = "",
  query = "",
} = {}) {
  const normalizedBranch = String(branch || "").trim() || MAIN_BRANCH_SLUG;
  const safeKind = kind === "paper" ? "paper" : PRIMARY_WORKBENCH_VIEW_BY_KIND[kind] ? kind : "daily";
  const suffix =
    safeKind === "paper" ? `paper/${encodeURIComponent(String(paperId || ""))}` : safeKind;
  const trimmedQuery = String(query || "").replace(/^\?/, "").trim();
  const querySuffix = trimmedQuery ? `?${trimmedQuery}` : "";

  if (normalizedBranch === MAIN_BRANCH_SLUG) {
    return `#/${suffix}${querySuffix}`;
  }
  return `#b/${encodeURIComponent(normalizedBranch)}/${suffix}${querySuffix}`;
}

export function resolvePaperHref(actionsOrFormatter, paperId) {
  const formatter =
    typeof actionsOrFormatter === "function"
      ? actionsOrFormatter
      : typeof actionsOrFormatter?.formatPaperHref === "function"
        ? actionsOrFormatter.formatPaperHref
        : null;
  return formatter ? formatter(paperId) : `#/paper/${encodeURIComponent(paperId)}`;
}

export function resolvePrimaryViewByRoute(hashRoute) {
  const parsed = parseWorkbenchRoute(hashRoute);
  if (!parsed.recognized || parsed.kind === "paper") {
    return null;
  }
  return PRIMARY_WORKBENCH_VIEW_BY_KIND[parsed.kind] || null;
}

export const HIGH_DELTA_VERDICTS = ["mechanism-first", "cross-domain-transfer"];

export const VERDICT_PRIORITY = [
  "mechanism-first",
  "cross-domain-transfer",
  "engineering-synthesis",
  "rebranded-variant",
];

export function createDebouncedTask(callback, delayMs = 150) {
  const parsedDelay = Number(delayMs);
  const effectiveDelay = Number.isFinite(parsedDelay) && parsedDelay > 0 ? parsedDelay : 0;
  let timer = null;
  let hasPending = false;
  let pendingArgs = [];

  function cancel() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    hasPending = false;
    pendingArgs = [];
  }

  function flush(overrideCallback = null) {
    if (!hasPending) return false;
    const args = pendingArgs;
    cancel();
    const fn = typeof overrideCallback === "function" ? overrideCallback : callback;
    fn?.(...args);
    return true;
  }

  function schedule(...args) {
    cancel();
    if (effectiveDelay <= 0) {
      callback?.(...args);
      return;
    }
    hasPending = true;
    pendingArgs = args;
    timer = setTimeout(() => {
      flush();
    }, effectiveDelay);
    timer?.unref?.();
  }

  function isPending() {
    return hasPending;
  }

  return { schedule, flush, cancel, isPending };
}

export function normalizeStars(rawStars) {
  return Math.max(1, Math.min(5, Number(rawStars) || 3));
}

export function formatStars(count) {
  const stars = normalizeStars(count);
  return "★".repeat(stars) + "☆".repeat(5 - stars);
}

export function getPaperVerdictRank(verdictId) {
  const clean = String(verdictId || "").trim();
  if (!clean) return VERDICT_PRIORITY.length;
  const idx = VERDICT_PRIORITY.indexOf(clean);
  return idx === -1 ? VERDICT_PRIORITY.length : idx;
}

export function getHighestPaperVerdict(paper) {
  const innovations = Array.isArray(paper?.atomic_innovations) ? paper.atomic_innovations : [];
  let bestId = "";
  let bestRank = Number.POSITIVE_INFINITY;
  for (const inn of innovations) {
    const verdictId = String(inn?.substantive_delta_verdict || "").trim();
    if (!verdictId) continue;
    const effectiveRank = getPaperVerdictRank(verdictId);
    if (effectiveRank < bestRank) {
      bestRank = effectiveRank;
      bestId = verdictId;
    }
  }
  return bestId;
}

export function getPaperAggregatedAxisTags(paper) {
  const innovations = Array.isArray(paper?.atomic_innovations) ? [...paper.atomic_innovations] : [];
  innovations.sort(
    (a, b) =>
      getPaperVerdictRank(a?.substantive_delta_verdict) -
      getPaperVerdictRank(b?.substantive_delta_verdict)
  );
  const bottleneckIds = [];
  const mechanismIds = [];
  const seenBottlenecks = new Set();
  const seenMechanisms = new Set();
  for (const inn of innovations) {
    for (const rawId of inn?.bottleneck_tags || []) {
      const id = String(rawId || "").trim();
      if (id && !seenBottlenecks.has(id)) {
        seenBottlenecks.add(id);
        bottleneckIds.push(id);
      }
    }
    for (const rawId of inn?.mechanism_tags || []) {
      const id = String(rawId || "").trim();
      if (id && !seenMechanisms.has(id)) {
        seenMechanisms.add(id);
        mechanismIds.push(id);
      }
    }
  }
  return { bottleneckIds, mechanismIds };
}

export function aggregateLibraryAxisOptions(papers, payload) {
  const bottleneckById = new Map((payload?.bottlenecks || []).map((b) => [b.id, b]));
  const mechanismById = new Map((payload?.mechanisms || []).map((m) => [m.id, m]));
  const bottleneckPaperCounts = new Map();
  const mechanismPaperCounts = new Map();

  for (const paper of papers || []) {
    const { bottleneckIds, mechanismIds } = getPaperAggregatedAxisTags(paper);
    for (const id of bottleneckIds) {
      bottleneckPaperCounts.set(id, (bottleneckPaperCounts.get(id) || 0) + 1);
    }
    for (const id of mechanismIds) {
      mechanismPaperCounts.set(id, (mechanismPaperCounts.get(id) || 0) + 1);
    }
  }

  const buildOrdered = (registryList, lookupMap, countsMap) => {
    const ordered = [];
    const seen = new Set();
    for (const entry of registryList || []) {
      if (countsMap.has(entry.id)) {
        seen.add(entry.id);
        ordered.push({ id: entry.id, name: entry.name || entry.id, name_en: entry.name_en || "" });
      }
    }
    for (const id of countsMap.keys()) {
      if (!seen.has(id)) {
        const entry = lookupMap.get(id);
        ordered.push({ id, name: entry?.name || id, name_en: entry?.name_en || "" });
      }
    }
    return ordered;
  };

  return {
    bottlenecks: buildOrdered(payload?.bottlenecks, bottleneckById, bottleneckPaperCounts),
    mechanisms: buildOrdered(payload?.mechanisms, mechanismById, mechanismPaperCounts),
  };
}

export function matchesAxisSelection(itemValues, selectedSet) {
  if (!selectedSet || selectedSet.size === 0) return true;
  if (!Array.isArray(itemValues)) {
    return selectedSet.has(String(itemValues || ""));
  }
  return itemValues.some((val) => selectedSet.has(val));
}

export function compactSearchText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\-_.:/()[\]'"]+/g, "");
}

export function matchesSearchTokens(corpus, queryTokens) {
  if (!queryTokens || queryTokens.length === 0) return true;
  if (!corpus) return false;
  return queryTokens.every((token) => {
    if (corpus.raw.includes(token)) return true;
    const compactToken = compactSearchText(token);
    return compactToken.length >= 2 && corpus.compact.includes(compactToken);
  });
}

export function hasOpenSourceCode(paper) {
  return Boolean(String(paper?.code_url || "").trim());
}

export function formatConciseAffiliation(affiliation, year) {
  const raw = String(affiliation || "")
    .replace(/\u00b7/g, " / ")
    .replace(/\s+/g, " ")
    .trim();
  const cleanYear = year ? String(year).trim() : "";

  if (!raw) {
    return cleanYear;
  }

  const segments = raw
    .split(/\s*(?:[,;、/]|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);

  let concise = segments.slice(0, 2).join(" / ");
  if (segments.length > 2) {
    concise = `${concise} 等`;
  }
  if (concise.length > 30) {
    concise = `${concise.slice(0, 29).trimEnd()}…`;
  }
  return cleanYear ? `${concise} / ${cleanYear}` : concise;
}

export function resolveGlanceBrief(paper, { maxFallbackChars = 72 } = {}) {
  const brief = paper?.glance_brief && typeof paper.glance_brief === "object" ? paper.glance_brief : {};
  const oneLiner = String(brief.one_liner || "").replace(/\u00b7/g, " / ").trim();
  const keySignal = String(brief.key_signal || "").replace(/\u00b7/g, " / ").trim();
  if (oneLiner) {
    return {
      oneLiner,
      keySignal,
      isFallback: false,
    };
  }

  const rawFallback = String(paper?.breakthrough_point || paper?.true_bottleneck || "")
    .replace(/\u00b7/g, " / ")
    .replace(/\s+/g, " ")
    .trim();
  const truncated =
    rawFallback.length > maxFallbackChars
      ? `${rawFallback.slice(0, maxFallbackChars).trimEnd()}…`
      : rawFallback;

  return {
    oneLiner: truncated,
    keySignal,
    isFallback: true,
  };
}

export function buildArchetypeNameMap(payload) {
  const list = Array.isArray(payload?.paper_archetypes) ? payload.paper_archetypes : [];
  return new Map(list.map((entry) => [entry.id, entry.name]));
}

export function getPaperArchetypeIds(paper) {
  if (!Array.isArray(paper?.paper_archetypes)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of paper.paper_archetypes) {
    const id = String(raw || "").trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export const DEFAULT_PUBLICATION_TIERS = Object.freeze([
  Object.freeze({ id: "ccf-a", name: "CCF A", name_en: "CCF Class A" }),
  Object.freeze({ id: "ccf-b", name: "CCF B", name_en: "CCF Class B" }),
  Object.freeze({ id: "ccf-c", name: "CCF C", name_en: "CCF Class C" }),
  Object.freeze({ id: "sci-q1", name: "SCI 1区", name_en: "CAS SCI Q1" }),
  Object.freeze({ id: "sci-q2", name: "SCI 2区", name_en: "CAS SCI Q2" }),
  Object.freeze({ id: "sci-q3", name: "SCI 3区", name_en: "CAS SCI Q3" }),
  Object.freeze({ id: "sci-q4", name: "SCI 4区", name_en: "CAS SCI Q4" }),
  Object.freeze({ id: "arxiv", name: "arXiv", name_en: "arXiv Preprint" }),
]);

const DEFAULT_PUBLICATION_TIER_NAME_BY_ID = new Map(
  DEFAULT_PUBLICATION_TIERS.map((entry) => [entry.id, entry.name])
);

const TOP_PUBLICATION_TIERS = new Set(["ccf-a", "sci-q1"]);
const FORMAL_PUBLICATION_TIERS = new Set(["ccf-b", "ccf-c", "sci-q2", "sci-q3", "sci-q4"]);

export function buildPublicationTierNameMap(payload) {
  const map = new Map(DEFAULT_PUBLICATION_TIER_NAME_BY_ID);
  const list = Array.isArray(payload?.publication_tiers) ? payload.publication_tiers : [];
  for (const entry of list) {
    if (entry?.id && entry?.name) {
      map.set(entry.id, entry.name);
    }
  }
  return map;
}

export function resolvePublicationTierName(tierId, tierNameById = null) {
  const clean = String(tierId || "").trim();
  if (!clean) return "";
  if (tierNameById instanceof Map && tierNameById.has(clean)) {
    return tierNameById.get(clean);
  }
  return DEFAULT_PUBLICATION_TIER_NAME_BY_ID.get(clean) || clean;
}

export function resolvePaperPublicationTiers(paper) {
  const raw = Array.isArray(paper?.publication_tiers) ? paper.publication_tiers : [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const id = String(item || "").trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (out.length > 0) return out;
  if (/^\s*arxiv\b/i.test(String(paper?.publication_status || ""))) {
    return ["arxiv"];
  }
  return [];
}

export function classifyPublicationTier(tierId) {
  const clean = String(tierId || "").trim();
  if (TOP_PUBLICATION_TIERS.has(clean)) return "top";
  if (FORMAL_PUBLICATION_TIERS.has(clean)) return "formal";
  if (clean === "arxiv") return "preprint";
  return "unknown";
}

export function publicationTierRankClass(tierId) {
  const rank = classifyPublicationTier(tierId);
  if (rank === "top") return "pub-tier-top";
  if (rank === "formal") return "pub-tier-formal";
  if (rank === "preprint") return "pub-tier-preprint";
  return "";
}

export function publicationTierBadgeClass(tierId) {
  const rankClass = publicationTierRankClass(tierId);
  return rankClass ? `pub-tier-badge ${rankClass}` : "pub-tier-badge";
}

export function renderPublicationTierBadges(doc, paper, tierNameById = null, options = {}) {
  const role = options.role || "pub-tier-badge";
  const tierIds = resolvePaperPublicationTiers(paper);
  return tierIds.map((tierId) => {
    const label = resolvePublicationTierName(tierId, tierNameById);
    const rank = classifyPublicationTier(tierId);
    return el(doc, "span", {
      className: publicationTierBadgeClass(tierId),
      dataset: {
        role,
        tierId,
        tierRank: rank,
      },
      textContent: label,
    });
  });
}

export function renderPublicationTierGroup(doc, paper, tierNameById = null, options = {}) {
  const badges = renderPublicationTierBadges(doc, paper, tierNameById, {
    role: "pub-tier-badge",
    ...options,
  });
  if (badges.length === 0) return null;
  return el(
    doc,
    "span",
    {
      className: "paper-tier-group",
      dataset: { role: "pub-tier-group" },
    },
    badges
  );
}

export function verdictSealClass(verdictId) {
  switch (verdictId) {
    case "mechanism-first":
      return "verdict-seal verdict-mechanism-first";
    case "cross-domain-transfer":
      return "verdict-seal verdict-cross-domain";
    case "engineering-synthesis":
      return "verdict-seal verdict-engineering";
    case "rebranded-variant":
      return "verdict-seal verdict-rebranded";
    default:
      return "verdict-seal";
  }
}

export function normalizeTargetKey(targetOrName) {
  if (targetOrName && typeof targetOrName === "object") {
    if (targetOrName.target_id) {
      return String(targetOrName.target_id).trim().toLowerCase();
    }
    return normalizeTargetKey(targetOrName.name || "");
  }
  return String(targetOrName || "")
    .replace(/\u00b7/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.:/()[\]'"]+/g, "");
}

export function splitCsvValues(values) {
  const out = [];
  const seen = new Set();
  for (const raw of values || []) {
    for (const part of String(raw || "").split(",")) {
      const token = part.trim();
      if (token && !seen.has(token)) {
        seen.add(token);
        out.push(token);
      }
    }
  }
  return out;
}

export function toggleToken(list, token) {
  const clean = String(token || "").trim();
  if (!clean) return list;
  return list.includes(clean) ? list.filter((item) => item !== clean) : [...list, clean];
}

export function normalizeAllInnovations(payload) {
  if (Array.isArray(payload?.atomic_innovations) && payload.atomic_innovations.length > 0) {
    return payload.atomic_innovations;
  }
  const fallback = [];
  for (const paper of payload?.papers || []) {
    const priorTargets = paper.prior_targets || [];
    const priorTargetIds = priorTargets
      .map((t) => normalizeTargetKey(t))
      .filter(Boolean);
    (paper.atomic_innovations || []).forEach((inn, idx) => {
      fallback.push({
        ...inn,
        innovation_id: inn.innovation_id || `${paper.paper_id}#inn-${idx + 1}`,
        paper_id: paper.paper_id,
        paper_title_zh: paper.title_zh || "",
        paper_title_en: paper.title_en || "",
        year: paper.year,
        publication_status: paper.publication_status || "",
        ingested_date: paper.ingested_date || "",
        domains: paper.domains || [],
        prior_target_ids: priorTargetIds,
        prior_targets: priorTargets,
      });
    });
  }
  return fallback;
}

export function getPaperTriageState(readerState, paperId) {
  return {
    isRead: (readerState?.readPaperIds || []).includes(paperId),
    isStarred: (readerState?.starredPaperIds || []).includes(paperId),
    inBasket: (readerState?.contrastBasketIds || []).includes(paperId),
  };
}

export function syncPaperTriageButtons(
  { readBtn = null, starBtn = null, basketBtn = null } = {},
  { isRead = false, isStarred = false, inBasket = false } = {},
  { compact = false, markBasketClass = false } = {}
) {
  if (readBtn) {
    readBtn.className = isRead ? "btn btn-active-read" : "btn";
    readBtn.setAttribute("aria-pressed", isRead ? "true" : "false");
    readBtn.textContent = isRead ? "已读" : compact ? "已读" : "标记已读";
  }
  if (starBtn) {
    starBtn.className = isStarred ? "btn btn-active-star" : "btn";
    starBtn.setAttribute("aria-pressed", isStarred ? "true" : "false");
    starBtn.textContent = isStarred ? "已收藏" : "收藏";
  }
  if (basketBtn) {
    basketBtn.className = inBasket
      ? markBasketClass
        ? "btn btn-active-basket is-in-basket"
        : "btn btn-active-basket"
      : "btn";
    basketBtn.setAttribute("aria-pressed", inBasket ? "true" : "false");
    basketBtn.textContent = inBasket
      ? compact
        ? "在对比篮"
        : "已在对比篮"
      : compact
        ? "对比篮"
        : "加入对比篮";
  }
}

export function syncCardTriageControls(
  entry,
  readerState,
  { compact = false, markBasketClass = true } = {}
) {
  const triage = getPaperTriageState(readerState, entry.paper.paper_id);
  const { isRead, isStarred, inBasket } = triage;

  entry.cardEl.classList.toggle("is-read", isRead);
  entry.cardEl.classList.toggle("is-starred", isStarred);
  entry.cardEl.classList.toggle("is-in-basket", inBasket);
  entry.cardEl.dataset.read = String(isRead);
  entry.cardEl.dataset.starred = String(isStarred);
  entry.cardEl.dataset.inBasket = String(inBasket);

  syncPaperTriageButtons(entry, triage, { compact, markBasketClass });

  if (entry.readBadgeEl) {
    entry.readBadgeEl.classList.toggle("is-visible", isRead);
    entry.readBadgeEl.dataset.visible = String(isRead);
    entry.readBadgeEl.textContent = isRead ? "已读" : "";
  }
  return triage;
}

export function triggerCardTriagePop(entry, changeType, { motionScope = null, win } = {}) {
  const popOptions = (scale) => (win !== undefined ? { scale, win } : { scale });
  if (changeType === "read") {
    motionScope?.track?.(animatePop(entry.readBtn, popOptions(1.09)));
    if (entry.cardEl?.dataset?.read === "true" && entry.readBadgeEl) {
      motionScope?.track?.(animatePop(entry.readBadgeEl, popOptions(1.1)));
    }
  } else if (changeType === "star") {
    motionScope?.track?.(animatePop(entry.starBtn, popOptions(1.12)));
  } else if (changeType === "basket") {
    motionScope?.track?.(animatePop(entry.basketBtn, popOptions(1.08)));
  }
}

export function renderSimilarNeighborsPanel({
  doc,
  neighbors,
  verdictNameById,
  renderPrimaryAction,
  onOpenPaper,
  formatPaperHref = null,
}) {
  if (!Array.isArray(neighbors) || neighbors.length === 0) {
    return el(
      doc,
      "section",
      {
        className: "similar-neighbors-drawer",
        dataset: { role: "similar-innovations-panel", open: "true" },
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
    const nVerdictLabel = verdictNameById.get(nVerdictId) || nVerdictId || "未标注判别";
    const paperHref = resolvePaperHref(formatPaperHref, neighbor.paper_id);
    const primaryActionEl =
      typeof renderPrimaryAction === "function" ? renderPrimaryAction(neighbor) : null;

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
            el(
              doc,
              "strong",
              { className: "similar-neighbor-title" },
              renderInlineRichText(doc, neighbor.title || neighbor.innovation_id)
            ),
            el(doc, "span", {
              className: verdictSealClass(nVerdictId),
              textContent: nVerdictLabel,
            }),
          ]),
          el(doc, "div", { className: "similar-neighbor-actions" }, [
            primaryActionEl,
            el(doc, "a", {
              className: "ext-link",
              href: paperHref,
              dataset: {
                action: "open-neighbor-paper",
                paperId: neighbor.paper_id,
              },
              textContent: "阅读所属构思脉络报告",
              onClick: (evt) => {
                evt.preventDefault();
                onOpenPaper?.(neighbor.paper_id);
              },
            }),
          ]),
        ]),
        neighbor.paper_title_zh
          ? el(doc, "p", { className: "similar-neighbor-paper" }, [
              "所属文献：",
              ...renderInlineRichText(doc, neighbor.paper_title_zh),
            ])
          : null,
        el(
          doc,
          "p",
          {
            className: "similar-neighbor-rationale",
            dataset: { role: "neighbor-rationale" },
          },
          ["相似关联判据：", ...renderInlineRichText(doc, neighbor.similarity_rationale || "")]
        ),
      ]
    );
  });

  return el(
    doc,
    "section",
    {
      className: "similar-neighbors-drawer",
      dataset: { role: "similar-innovations-panel", open: "true" },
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

export function createNeighborsDrawerControl({
  doc,
  win,
  motionScope,
  innovationId,
  neighbors = [],
  verdictNameById,
  actionName,
  hostClassName,
  initialOpen = false,
  renderPrimaryAction,
  onOpenPaper,
  formatPaperHref = null,
  onToggle = null,
}) {
  let isOpen = Boolean(initialOpen);
  let activeDrawerHandle = null;

  const buildPanel = () =>
    renderSimilarNeighborsPanel({
      doc,
      neighbors,
      verdictNameById,
      renderPrimaryAction,
      onOpenPaper,
      formatPaperHref,
    });

  const drawerInner = el(
    doc,
    "div",
    { className: "drawer-collapse-inner" },
    isOpen ? [buildPanel()] : []
  );

  const drawerHost = el(
    doc,
    "div",
    {
      className: isOpen
        ? `${hostClassName} neighbors-drawer-shell is-open`
        : `${hostClassName} neighbors-drawer-shell`,
      dataset: {
        role: "neighbors-drawer-shell",
        open: isOpen ? "true" : "false",
      },
    },
    [drawerInner]
  );

  const labelFor = (open) =>
    open
      ? `收起相近原子创新点（${neighbors.length}）`
      : `查看 Top-5 相近原子创新点（${neighbors.length}）`;

  const toggleBtn = el(doc, "button", {
    type: "button",
    className: isOpen ? "btn btn-active-basket" : "btn",
    "aria-expanded": isOpen ? "true" : "false",
    dataset: {
      action: actionName,
      innovationId,
    },
    textContent: labelFor(isOpen),
  });

  function toggle() {
    isOpen = typeof onToggle === "function" ? Boolean(onToggle(!isOpen)) : !isOpen;
    if (activeDrawerHandle) {
      motionScope?.cancel?.(activeDrawerHandle);
      activeDrawerHandle = null;
    }

    toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    toggleBtn.className = isOpen ? "btn btn-active-basket" : "btn";
    toggleBtn.textContent = labelFor(isOpen);
    drawerHost.dataset.open = isOpen ? "true" : "false";
    drawerHost.classList.toggle("is-open", isOpen);
    motionScope?.track?.(animatePop(toggleBtn, { scale: 1.04, win }));

    if (isOpen) {
      const panel = buildPanel();
      drawerInner.replaceChildren(panel);
      activeDrawerHandle = motionScope?.track?.(
        animateElement(
          panel,
          {
            opacity: [0, 1],
            transform: ["translateY(-6px)", "translateY(0px)"],
          },
          { duration: 220, win }
        )
      );
    } else {
      const existingPanel = drawerInner.querySelector?.('[data-role="similar-innovations-panel"]');
      activeDrawerHandle = motionScope?.track?.(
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
              if (!isOpen) {
                drawerInner.replaceChildren();
              }
            },
          }
        )
      );
    }
  }

  toggleBtn.addEventListener("click", toggle);

  return { toggleBtn, drawerHost, toggle };
}
