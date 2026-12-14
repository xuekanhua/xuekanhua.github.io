import { el } from "../dom.js";
import { animatePageTransition, animateStagger, createMotionScope } from "../motion.js";
import {
  computePagination,
  computeSteppedPage,
  DECK_PAGE_SIZES,
  DEFAULT_DECK_PAGE_SIZE,
  normalizePageSize,
  remapPageForSizeChange,
  scrollContainerToTop,
  syncPaginationBars,
} from "../pagination.js";
import { renderInlineRichText } from "../renderers.js";
import {
  DEFAULT_PUBLICATION_TIERS,
  aggregateLibraryAxisOptions,
  buildArchetypeNameMap,
  buildPublicationTierNameMap,
  classifyPublicationTier,
  compactSearchText,
  createDebouncedTask,
  formatConciseAffiliation,
  formatStars,
  getHighestPaperVerdict,
  getPaperAggregatedAxisTags,
  getPaperArchetypeIds,
  getPaperVerdictRank,
  hasOpenSourceCode,
  matchesAxisSelection,
  matchesSearchTokens,
  resolvePaperHref,
  normalizeStars,
  publicationTierBadgeClass,
  publicationTierRankClass,
  resolveGlanceBrief,
  resolvePaperPublicationTiers,
  resolvePublicationTierName,
  syncCardTriageControls,
  toggleToken,
  triggerCardTriagePop,
  verdictSealClass,
} from "../shared.js";

const VALID_SORT_MODES = new Set(["newest", "stars", "verdict"]);

const SORT_OPTIONS = [
  { value: "newest", label: "最新收录" },
  { value: "stars", label: "推荐星级优先" },
  { value: "verdict", label: "增量判别优先" },
];

const QUICK_FLAG_OPTIONS = [
  { flag: "unread", stateKey: "unreadOnly", label: "未读" },
  { flag: "starred", stateKey: "starredOnly", label: "已收藏" },
  { flag: "openSource", stateKey: "openSourceOnly", label: "有开源代码" },
  { flag: "highValue", stateKey: "highValueOnly", label: "高价值 4-5★" },
];

const PAGE_RESET_STATE_KEYS = [
  "query",
  "domains",
  "archetypes",
  "tiers",
  "verdicts",
  "bottlenecks",
  "mechanisms",
  "unreadOnly",
  "starredOnly",
  "openSourceOnly",
  "highValueOnly",
  "sortBy",
];

export function createEmptyDeckState() {
  return {
    query: "",
    domains: [],
    archetypes: [],
    tiers: [],
    verdicts: [],
    bottlenecks: [],
    mechanisms: [],
    unreadOnly: false,
    starredOnly: false,
    openSourceOnly: false,
    highValueOnly: false,
    sortBy: "newest",
    advancedOpen: false,
    page: 1,
  };
}

function hasActiveFilters(state) {
  return Boolean(
    String(state.query || "").trim() ||
      (state.domains || []).length > 0 ||
      (state.archetypes || []).length > 0 ||
      (state.tiers || []).length > 0 ||
      (state.verdicts || []).length > 0 ||
      (state.bottlenecks || []).length > 0 ||
      (state.mechanisms || []).length > 0 ||
      state.unreadOnly ||
      state.starredOnly ||
      state.openSourceOnly ||
      state.highValueOnly
  );
}

function summarizeActiveFilters(activeState, lookups) {
  const parts = [];
  const trimmedQuery = String(activeState.query || "").trim();
  if (trimmedQuery) {
    parts.push(`关键词「${trimmedQuery}」`);
  }
  if ((activeState.domains || []).length > 0) {
    const names = activeState.domains.map((id) => lookups.domainNameById.get(id) || id);
    parts.push(`研究领域：${names.join(" / ")}`);
  }
  if ((activeState.archetypes || []).length > 0) {
    const names = activeState.archetypes.map((id) => lookups.archetypeNameById.get(id) || id);
    parts.push(`论文形态：${names.join(" / ")}`);
  }
  if ((activeState.tiers || []).length > 0) {
    const names = activeState.tiers.map((id) => lookups.publicationTierNameById.get(id) || id);
    parts.push(`发表等级：${names.join(" / ")}`);
  }
  if ((activeState.verdicts || []).length > 0) {
    const names = activeState.verdicts.map((id) => lookups.verdictNameById.get(id) || id);
    parts.push(`最高增量：${names.join(" / ")}`);
  }
  if ((activeState.bottlenecks || []).length > 0) {
    const names = activeState.bottlenecks.map((id) => lookups.bottleneckById.get(id)?.name || id);
    parts.push(`共性痛点：${names.join(" / ")}`);
  }
  if ((activeState.mechanisms || []).length > 0) {
    const names = activeState.mechanisms.map((id) => lookups.mechanismById.get(id)?.name || id);
    parts.push(`核心机制：${names.join(" / ")}`);
  }
  const activeFlags = QUICK_FLAG_OPTIONS.filter((opt) => Boolean(activeState[opt.stateKey])).map(
    (opt) => opt.label
  );
  if (activeFlags.length > 0) {
    parts.push(activeFlags.join(" / "));
  }
  return parts;
}

function normalizeSortMode(sortBy) {
  return VALID_SORT_MODES.has(sortBy) ? sortBy : "newest";
}

function getPaperDateKey(paper) {
  return String(paper?.ingested_date || paper?.reading_date || "");
}

function sortDeckPapers(papers, metaByPaperId, sortBy) {
  const mode = normalizeSortMode(sortBy);
  return [...(papers || [])].sort((a, b) => {
    const dateCmp = getPaperDateKey(b).localeCompare(getPaperDateKey(a));
    const issueCmp = Number(b.source_issue_number || 0) - Number(a.source_issue_number || 0);
    const starsCmp =
      normalizeStars(b.recommendation_stars) - normalizeStars(a.recommendation_stars);
    const verdictRankA = getPaperVerdictRank(metaByPaperId.get(a.paper_id)?.highestVerdictId);
    const verdictRankB = getPaperVerdictRank(metaByPaperId.get(b.paper_id)?.highestVerdictId);
    const verdictCmp = verdictRankA - verdictRankB;
    const idCmp = String(a.paper_id || "").localeCompare(String(b.paper_id || ""));

    if (mode === "stars") {
      return starsCmp || verdictCmp || dateCmp || issueCmp || idCmp;
    }
    if (mode === "verdict") {
      return verdictCmp || starsCmp || dateCmp || issueCmp || idCmp;
    }
    return dateCmp || issueCmp || starsCmp || verdictCmp || idCmp;
  });
}

function stripSearchablePaperIdPrefix(paperId) {
  return String(paperId || "").replace(/^(?:arxiv|doi|openreview)-/i, "");
}

function buildPaperSearchCorpus(paper, meta, lookups) {
  const brief = meta.brief;
  const parts = [
    stripSearchablePaperIdPrefix(paper.paper_id),
    paper.title_zh,
    paper.title_en,
    brief.oneLiner,
    brief.keySignal,
    paper.breakthrough_point,
    paper.authors_affiliation,
    paper.publication_status,
    meta.highestVerdictId,
    meta.highestVerdictId ? lookups.verdictNameById.get(meta.highestVerdictId) || "" : "",
  ];

  for (const dId of meta.domainIds) {
    parts.push(dId, lookups.domainNameById.get(dId) || "");
  }
  for (const aId of meta.archetypeIds) {
    const entry = lookups.archetypeById.get(aId);
    parts.push(aId, entry?.name || "", entry?.name_en || "");
  }
  for (const tierId of meta.publicationTierIds) {
    const entry = lookups.publicationTierById.get(tierId);
    parts.push(
      tierId,
      lookups.publicationTierNameById.get(tierId) || "",
      entry?.name || "",
      entry?.name_en || ""
    );
  }
  for (const bId of meta.bottleneckIds) {
    const entry = lookups.bottleneckById.get(bId);
    parts.push(bId, entry?.name || "", entry?.name_en || "");
  }
  for (const mId of meta.mechanismIds) {
    const entry = lookups.mechanismById.get(mId);
    parts.push(mId, entry?.name || "", entry?.name_en || "");
  }

  const raw = parts.filter(Boolean).join(" \n ").toLowerCase();
  const compact = parts
    .filter(Boolean)
    .map((segment) => compactSearchText(segment))
    .join(" ");
  return { raw, compact };
}

function createCardFilterChip({ doc, className, title, dataset, label, onToggle }) {
  return el(doc, "button", {
    type: "button",
    className: `${className} deck-card-filter-chip`,
    "aria-pressed": "false",
    title,
    dataset,
    textContent: label,
    onClick: (evt) => {
      evt.preventDefault?.();
      evt.stopPropagation?.();
      onToggle?.();
    },
  });
}

function setPressedActive(btn, active) {
  if (!btn) return;
  btn.classList.toggle("is-active", active);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
}

function syncChipGroupActive(entries, selectedSet) {
  for (const item of entries) {
    setPressedActive(item.btn, selectedSet.has(item.id));
  }
}

function buildDeckCardEntry({ doc, paper, meta, lookups, actions, onCardFilter }) {
  const {
    highestVerdictId,
    isOpenSource,
    brief,
    archetypeIds,
    publicationTierIds,
    domainIds,
    bottleneckIds,
    mechanismIds,
  } = meta;
  const highestVerdictLabel = highestVerdictId
    ? lookups.verdictNameById.get(highestVerdictId) || highestVerdictId
    : "";
  const metaText = formatConciseAffiliation(paper.authors_affiliation, paper.year);
  const paperHref = resolvePaperHref(actions, paper.paper_id);
  const normalizedStars = normalizeStars(paper.recommendation_stars);

  const topLeftItems = [];
  let verdictBtn = null;
  if (highestVerdictId) {
    verdictBtn = createCardFilterChip({
      doc,
      className: verdictSealClass(highestVerdictId),
      title: `按最高增量「${highestVerdictLabel}」筛选`,
      dataset: {
        role: "deck-highest-verdict",
        action: "card-toggle-verdict",
        verdictId: highestVerdictId,
      },
      label: highestVerdictLabel,
      onToggle: () => onCardFilter?.toggleVerdict(highestVerdictId),
    });
    topLeftItems.push(verdictBtn);
  }
  topLeftItems.push(
    el(doc, "span", {
      className: "deck-stars",
      dataset: {
        role: "deck-stars",
        stars: String(normalizedStars),
      },
      "aria-label": `推荐星级 ${normalizedStars} 星`,
      textContent: formatStars(paper.recommendation_stars),
    })
  );
  const tierBtns = publicationTierIds.map((tierId) => {
    const label = resolvePublicationTierName(tierId, lookups.publicationTierNameById);
    return {
      id: tierId,
      btn: createCardFilterChip({
        doc,
        className: publicationTierBadgeClass(tierId),
        title: `按发表等级「${label}」筛选`,
        dataset: {
          role: "deck-tier-badge",
          action: "toggle-tier",
          tierId,
          tierRank: classifyPublicationTier(tierId),
        },
        label,
        onToggle: () => onCardFilter?.toggleTier(tierId),
      }),
    };
  });
  for (const item of tierBtns) {
    topLeftItems.push(item.btn);
  }

  const readBadgeEl = el(doc, "span", {
    className: "paper-read-badge deck-read-badge",
    "aria-hidden": "true",
    dataset: { role: "deck-read-badge", visible: "false" },
  });

  const topRightItems = [readBadgeEl];
  let openSourceBtn = null;
  if (isOpenSource) {
    openSourceBtn = createCardFilterChip({
      doc,
      className: "deck-opensource-badge",
      title: paper.code_url ? `筛选有开源代码（${paper.code_url}）` : "筛选有开源代码",
      dataset: {
        role: "deck-opensource-badge",
        action: "card-toggle-opensource",
      },
      label: "开源",
      onToggle: () => onCardFilter?.toggleOpenSource(),
    });
    topRightItems.push(openSourceBtn);
  }

  const titleLink = el(
    doc,
    "a",
    {
      className: "deck-card-title-link",
      href: paperHref,
      dataset: {
        action: "open-paper",
        role: "deck-card-title",
        paperId: paper.paper_id,
      },
      onClick: (evt) => {
        if (evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
        evt.preventDefault();
        evt.stopPropagation?.();
        actions.onOpenPaper?.(paper.paper_id);
      },
    },
    renderInlineRichText(doc, paper.title_zh || paper.title_en || paper.paper_id)
  );

  const briefNodes = [
    el(
      doc,
      "p",
      {
        className: brief.isFallback ? "deck-one-liner is-fallback" : "deck-one-liner",
        dataset: {
          role: "deck-one-liner",
          fallback: brief.isFallback ? "true" : "false",
        },
      },
      renderInlineRichText(doc, brief.oneLiner)
    ),
  ];

  if (brief.keySignal) {
    briefNodes.push(
      el(
        doc,
        "p",
        {
          className: "deck-key-signal",
          dataset: { role: "deck-key-signal" },
        },
        renderInlineRichText(doc, brief.keySignal)
      )
    );
  }

  const archetypeBtns = archetypeIds.map((archId) => {
    const label = lookups.archetypeNameById.get(archId) || archId;
    return {
      id: archId,
      btn: createCardFilterChip({
        doc,
        className: "deck-archetype-chip",
        title: `按论文形态「${label}」筛选`,
        dataset: {
          role: "deck-archetype-tag",
          action: "card-toggle-archetype",
          archetypeId: archId,
        },
        label,
        onToggle: () => onCardFilter?.toggleArchetype(archId),
      }),
    };
  });

  const domainBtns = domainIds.map((domainId) => {
    const label = lookups.domainNameById.get(domainId) || domainId;
    return {
      id: domainId,
      btn: createCardFilterChip({
        doc,
        className: "domain-badge",
        title: `按研究领域「${label}」筛选`,
        dataset: {
          role: "deck-domain-tag",
          action: "card-toggle-domain",
          domainId,
        },
        label,
        onToggle: () => onCardFilter?.toggleDomain(domainId),
      }),
    };
  });

  // Surface at most 1 concise highest-priority bottleneck + 1 mechanism tag on the card
  // to keep visual density low while enabling direct click-to-filter on axis badges.
  const primaryBottleneckIds = bottleneckIds.slice(0, 1);
  const primaryMechanismIds = mechanismIds.slice(0, 1);

  const bottleneckBtns = primaryBottleneckIds.map((bId) => {
    const label = lookups.bottleneckById.get(bId)?.name || bId;
    return {
      id: bId,
      btn: createCardFilterChip({
        doc,
        className: "axis-chip axis-chip-bottleneck",
        title: `按痛点「${label}」筛选`,
        dataset: {
          role: "deck-bottleneck-tag",
          action: "card-toggle-bottleneck",
          bottleneckId: bId,
        },
        label,
        onToggle: () => onCardFilter?.toggleBottleneck(bId),
      }),
    };
  });

  const mechanismBtns = primaryMechanismIds.map((mId) => {
    const label = lookups.mechanismById.get(mId)?.name || mId;
    return {
      id: mId,
      btn: createCardFilterChip({
        doc,
        className: "axis-chip axis-chip-mechanism",
        title: `按机制「${label}」筛选`,
        dataset: {
          role: "deck-mechanism-tag",
          action: "card-toggle-mechanism",
          mechanismId: mId,
        },
        label,
        onToggle: () => onCardFilter?.toggleMechanism(mId),
      }),
    };
  });

  const tagNodes = [
    ...archetypeBtns.map((item) => item.btn),
    ...domainBtns.map((item) => item.btn),
    ...bottleneckBtns.map((item) => item.btn),
    ...mechanismBtns.map((item) => item.btn),
  ];

  const readBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "toggle-read", paperId: paper.paper_id },
    textContent: "标记已读",
    onClick: (evt) => {
      evt.stopPropagation?.();
      actions.onToggleRead?.(paper.paper_id);
    },
  });
  const starBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "toggle-star", paperId: paper.paper_id },
    textContent: "收藏",
    onClick: (evt) => {
      evt.stopPropagation?.();
      actions.onToggleStar?.(paper.paper_id);
    },
  });
  const basketBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "toggle-basket", paperId: paper.paper_id },
    textContent: "加入对比篮",
    onClick: (evt) => {
      evt.stopPropagation?.();
      actions.onToggleBasket?.(paper.paper_id);
    },
  });

  const cardFooterEl = el(
    doc,
    "footer",
    {
      className: "deck-card-footer",
      dataset: { role: "deck-card-footer" },
    },
    [readBtn, starBtn, basketBtn]
  );

  const cardEl = el(
    doc,
    "article",
    {
      className: "deck-card",
      dataset: {
        role: "deck-card",
        paperId: paper.paper_id,
        verdictId: highestVerdictId,
        openSource: isOpenSource ? "true" : "false",
        read: "false",
        starred: "false",
        inBasket: "false",
      },
      onClick: (evt) => {
        if (evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
        const target = evt.target;
        if (target?.closest?.("a, button")) return;
        actions.onOpenPaper?.(paper.paper_id);
      },
    },
    [
      el(doc, "div", { className: "deck-card-top" }, [
        el(doc, "div", { className: "deck-card-signals" }, topLeftItems),
        el(doc, "div", { className: "deck-card-flags" }, topRightItems),
      ]),
      el(doc, "h3", { className: "deck-card-title" }, [titleLink]),
      metaText
        ? el(doc, "p", {
            className: "deck-card-meta",
            dataset: { role: "deck-affiliation-year" },
            textContent: metaText,
          })
        : null,
      el(doc, "div", { className: "deck-brief" }, briefNodes),
      tagNodes.length > 0
        ? el(
            doc,
            "div",
            {
              className: "deck-card-tags",
              dataset: { role: "deck-card-tags" },
            },
            tagNodes
          )
        : null,
      cardFooterEl,
    ]
  );

  return {
    paper,
    meta,
    cardEl,
    readBadgeEl,
    readBtn,
    starBtn,
    basketBtn,
    verdictBtn,
    openSourceBtn,
    tierBtns,
    archetypeBtns,
    domainBtns,
    bottleneckBtns,
    mechanismBtns,
  };
}

function syncCardTriageState(entry, activeReaderState) {
  syncCardTriageControls(entry, activeReaderState, { compact: false, markBasketClass: true });
}

function syncCardFilterStates(entry, activeState) {
  setPressedActive(entry.verdictBtn, new Set(activeState.verdicts || []).has(entry.meta.highestVerdictId));
  setPressedActive(entry.openSourceBtn, Boolean(activeState.openSourceOnly));
  syncChipGroupActive(entry.tierBtns, new Set(activeState.tiers || []));
  syncChipGroupActive(entry.archetypeBtns, new Set(activeState.archetypes || []));
  syncChipGroupActive(entry.domainBtns, new Set(activeState.domains || []));
  syncChipGroupActive(entry.bottleneckBtns, new Set(activeState.bottlenecks || []));
  syncChipGroupActive(entry.mechanismBtns, new Set(activeState.mechanisms || []));
}

export function renderPaperDeckView({
  doc,
  payload,
  deckState = null,
  onUpdateDeckState = null,
  readerState = null,
  actions = {},
  registerCleanup = null,
  registerStateSync = null,
  registerMount = null,
  registerPaginationHandler = null,
  onPageChanged = null,
  searchDebounceMs = 150,
}) {
  const domains = Array.isArray(payload?.domains) ? payload.domains : [];
  const archetypes = Array.isArray(payload?.paper_archetypes) ? payload.paper_archetypes : [];
  const publicationTiers =
    Array.isArray(payload?.publication_tiers) && payload.publication_tiers.length > 0
      ? payload.publication_tiers
      : DEFAULT_PUBLICATION_TIERS;
  const verdicts = Array.isArray(payload?.substantive_delta_verdicts)
    ? payload.substantive_delta_verdicts
    : [];
  const bottlenecks = Array.isArray(payload?.bottlenecks) ? payload.bottlenecks : [];
  const mechanisms = Array.isArray(payload?.mechanisms) ? payload.mechanisms : [];

  const lookups = {
    domainNameById: new Map(domains.map((d) => [d.id, d.name])),
    archetypeById: new Map(archetypes.map((a) => [a.id, a])),
    archetypeNameById: buildArchetypeNameMap(payload),
    publicationTierById: new Map(publicationTiers.map((t) => [t.id, t])),
    publicationTierNameById: buildPublicationTierNameMap(payload),
    verdictNameById: new Map(verdicts.map((v) => [v.id, v.name])),
    bottleneckById: new Map(bottlenecks.map((b) => [b.id, b])),
    mechanismById: new Map(mechanisms.map((m) => [m.id, m])),
  };

  const multiWordTierPhrases = publicationTiers
    .map((entry) => String(entry?.name || "").trim().toLowerCase())
    .filter((name) => /\s/.test(name))
    .sort((a, b) => b.length - a.length);

  function tokenizeDeckQuery(rawQuery) {
    let remaining = String(rawQuery || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!remaining) return [];
    const tokens = [];
    for (const phrase of multiWordTierPhrases) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      const re = new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, "g");
      if (re.test(remaining)) {
        tokens.push(phrase);
        remaining = remaining.replace(re, "$1").trim().replace(/\s+/g, " ");
      }
    }
    if (remaining) {
      tokens.push(...remaining.split(/\s+/).filter(Boolean));
    }
    return tokens;
  }

  let state = {
    ...createEmptyDeckState(),
    ...(deckState || {}),
  };
  state.tiers = Array.from(
    new Set((state.tiers || []).map((id) => String(id || "").trim()).filter(Boolean))
  );
  state.sortBy = normalizeSortMode(state.sortBy);
  const parsedInitialPage = Number.parseInt(String(state.page ?? 1), 10);
  state.page = Number.isFinite(parsedInitialPage) && parsedInitialPage >= 1 ? parsedInitialPage : 1;
  let currentReaderState = readerState || {};

  const allPapers = Array.isArray(payload?.papers) ? payload.papers : [];
  const aggregatedAxisOptions = aggregateLibraryAxisOptions(allPapers, payload);
  const metaByPaperId = new Map();
  const searchCorpusById = new Map();
  const cardEntryByPaperId = new Map();
  const mountedPaperIds = new Set();

  function getHostWindow() {
    return doc?.defaultView || (typeof window !== "undefined" ? window : null);
  }

  function getCurrentPageSize() {
    return normalizePageSize(
      currentReaderState.deckPageSize,
      DECK_PAGE_SIZES,
      DEFAULT_DECK_PAGE_SIZE
    );
  }

  const onCardFilter = {
    toggleDomain(domainId) {
      commitState({ domains: toggleToken(state.domains || [], domainId) });
    },
    toggleArchetype(archetypeId) {
      commitState({ archetypes: toggleToken(state.archetypes || [], archetypeId) });
    },
    toggleTier(tierId) {
      commitState({ tiers: toggleToken(state.tiers || [], tierId) });
    },
    toggleVerdict(verdictId) {
      commitState({ verdicts: toggleToken(state.verdicts || [], verdictId) });
    },
    toggleBottleneck(bottleneckId) {
      commitState({ bottlenecks: toggleToken(state.bottlenecks || [], bottleneckId) });
    },
    toggleMechanism(mechanismId) {
      commitState({ mechanisms: toggleToken(state.mechanisms || [], mechanismId) });
    },
    toggleOpenSource() {
      commitState({ openSourceOnly: !state.openSourceOnly });
    },
  };

  for (const paper of allPapers) {
    const { bottleneckIds, mechanismIds } = getPaperAggregatedAxisTags(paper);
    const meta = {
      highestVerdictId: getHighestPaperVerdict(paper),
      isOpenSource: hasOpenSourceCode(paper),
      brief: resolveGlanceBrief(paper),
      archetypeIds: getPaperArchetypeIds(paper),
      publicationTierIds: resolvePaperPublicationTiers(paper),
      domainIds: Array.isArray(paper.domains) ? paper.domains : [],
      bottleneckIds,
      mechanismIds,
    };
    metaByPaperId.set(paper.paper_id, meta);
    searchCorpusById.set(paper.paper_id, buildPaperSearchCorpus(paper, meta, lookups));
  }

  function getOrBuildDeckCardEntry(paper) {
    let entry = cardEntryByPaperId.get(paper.paper_id);
    if (!entry) {
      const meta = metaByPaperId.get(paper.paper_id);
      entry = buildDeckCardEntry({ doc, paper, meta, lookups, actions, onCardFilter });
      cardEntryByPaperId.set(paper.paper_id, entry);
    }
    syncCardTriageState(entry, currentReaderState);
    syncCardFilterStates(entry, state);
    return entry;
  }

  const searchDebouncer = createDebouncedTask((nextQuery) => {
    if (nextQuery !== state.query) {
      commitState({ query: nextQuery }, { syncSearchInput: false });
    }
  }, searchDebounceMs);

  function flushPendingDeckQuery() {
    let queryChanged = false;
    searchDebouncer.flush((flushedQuery) => {
      if (flushedQuery !== state.query) {
        queryChanged = true;
        commitState({ query: flushedQuery }, { syncSearchInput: false });
      }
    });
    return queryChanged;
  }

  function flushSearchInputNow() {
    if (searchDebouncer.isPending()) {
      flushPendingDeckQuery();
      return;
    }
    const nextQ = String(searchInput.value ?? "");
    if (nextQ !== state.query) {
      commitState({ query: nextQ }, { syncSearchInput: false });
    }
  }

  let pageTransitionHandle = null;
  let pageStaggerHandle = null;
  const motionScope = createMotionScope();
  registerCleanup?.(() => {
    searchDebouncer.cancel();
    if (pageTransitionHandle) {
      motionScope.cancel(pageTransitionHandle);
      pageTransitionHandle = null;
    }
    if (pageStaggerHandle) {
      motionScope.cancel(pageStaggerHandle);
      pageStaggerHandle = null;
    }
    motionScope.cancelAll();
  });

  const countPillEl = el(doc, "span", {
    className: "deck-count-pill",
    dataset: { role: "deck-count" },
    textContent: `共 ${allPapers.length} 篇`,
  });

  let currentMatchedPaperIds = [];

  const synthesizeFilteredBtn = el(doc, "button", {
    type: "button",
    className: "btn btn-primary deck-synthesize-btn",
    dataset: { action: "synthesize-deck-filtered" },
    textContent: `当前筛选横向对比（${allPapers.length} 篇）`,
    onClick: () => {
      if (searchDebouncer.isPending()) {
        flushSearchInputNow();
      }
      if (currentMatchedPaperIds.length === 0) return;
      actions.onOpenSynthesis?.(currentMatchedPaperIds);
    },
  });

  const header = el(
    doc,
    "header",
    {
      className: "deck-header",
      dataset: { role: "deck-header" },
    },
    [
      el(doc, "div", { className: "deck-header-row" }, [
        el(doc, "div", { className: "deck-heading-group" }, [
          el(doc, "h2", { className: "deck-heading", textContent: "文献速览墙" }),
          countPillEl,
        ]),
      ]),
      el(doc, "p", {
        className: "deck-lead",
        textContent: "面向全库的多列小卡初筛视图：2 秒直击一瞥速写、增量判别与受控形态标签，点击直达构思脉络报告。",
      }),
    ]
  );

  const searchInput = el(doc, "input", {
    type: "search",
    name: "deckQuery",
    className: "deck-search-input",
    placeholder: "搜索中英文标题、一瞥速写、机构或受控标签...",
    value: state.query,
    dataset: { role: "deck-search-input" },
    onInput: (evt) => {
      searchDebouncer.schedule(String(evt.target.value ?? ""));
    },
    onChange: () => {
      flushSearchInputNow();
    },
    onKeyDown: (evt) => {
      if (evt.key === "Enter") {
        flushSearchInputNow();
      }
    },
  });
  searchInput.value = state.query;

  const sortSelect = el(
    doc,
    "select",
    {
      className: "deck-sort-select",
      name: "deckSort",
      "aria-label": "文献排序方式",
      dataset: { role: "deck-sort-select" },
      onChange: (evt) => {
        commitState({ sortBy: normalizeSortMode(evt.target.value) });
      },
    },
    SORT_OPTIONS.map((opt) =>
      el(doc, "option", {
        value: opt.value,
        textContent: opt.label,
      })
    )
  );
  sortSelect.value = state.sortBy;

  const sortControl = el(doc, "label", { className: "deck-sort-control" }, [
    el(doc, "span", { className: "deck-sort-label", textContent: "排序" }),
    sortSelect,
  ]);

  const advancedToggleLabelEl = el(doc, "span", {
    className: "deck-advanced-toggle-label",
    textContent: "进阶双轴筛选",
  });
  const advancedToggleBtn = el(
    doc,
    "button",
    {
      type: "button",
      className: "btn deck-advanced-toggle",
      "aria-expanded": state.advancedOpen ? "true" : "false",
      dataset: { action: "toggle-deck-advanced" },
      onClick: () => {
        commitState({ advancedOpen: !state.advancedOpen });
      },
    },
    [advancedToggleLabelEl]
  );

  const toolbarResetBtn = el(doc, "button", {
    type: "button",
    className: "btn deck-toolbar-reset",
    dataset: { action: "clear-deck-filters" },
    textContent: "清空筛选",
    onClick: () => resetAllFilters(),
  });
  toolbarResetBtn.setAttribute("hidden", "");

  const quickFlagEntries = QUICK_FLAG_OPTIONS.map((opt) => {
    const btn = el(doc, "button", {
      type: "button",
      className: "deck-quick-toggle",
      "aria-pressed": "false",
      dataset: {
        action: "toggle-deck-flag",
        flag: opt.flag,
      },
      textContent: opt.label,
      onClick: () => {
        commitState({ [opt.stateKey]: !state[opt.stateKey] });
      },
    });
    return { ...opt, btn };
  });

  const quickTogglesRow = el(
    doc,
    "div",
    {
      className: "deck-quick-toggles",
      dataset: { role: "deck-quick-toggles" },
    },
    [
      el(doc, "span", { className: "deck-facet-label", textContent: "快捷筛选" }),
      el(
        doc,
        "div",
        { className: "deck-facet-chips" },
        quickFlagEntries.map((entry) => entry.btn)
      ),
    ]
  );

  const primaryFacetsHost = el(doc, "div", {
    className: "deck-facets-primary",
    dataset: { role: "deck-facets-primary" },
  });

  const advancedDrawerEl = el(doc, "div", {
    className: state.advancedOpen ? "deck-advanced-drawer is-open" : "deck-advanced-drawer",
    dataset: {
      role: "deck-advanced-drawer",
      open: state.advancedOpen ? "true" : "false",
    },
  });
  if (!state.advancedOpen) {
    advancedDrawerEl.setAttribute("hidden", "");
  }

  const filterBar = el(
    doc,
    "section",
    {
      className: "deck-filter-bar",
      dataset: { role: "deck-filter-bar" },
      "aria-label": "文献速览多维受控筛选",
    },
    [
      el(doc, "div", { className: "deck-toolbar-row" }, [
        searchInput,
        sortControl,
        advancedToggleBtn,
        toolbarResetBtn,
        synthesizeFilteredBtn,
      ]),
      quickTogglesRow,
      primaryFacetsHost,
      advancedDrawerEl,
    ]
  );

  const topPaginationHost = el(doc, "div", {
    className: "deck-pagination-host deck-pagination-top",
    dataset: { role: "deck-pagination-top" },
  });

  const resultsHost = el(doc, "div", {
    className: "deck-results-host",
    dataset: { role: "deck-results-host" },
  });

  const bottomPaginationHost = el(doc, "div", {
    className: "deck-pagination-host deck-pagination-bottom",
    dataset: { role: "deck-pagination-bottom" },
  });

  const gridEl = el(doc, "section", {
    className: "deck-grid",
    dataset: { role: "deck-grid" },
    "aria-label": "文献速览卡片网格",
  });

  function evaluateMatches(activeState) {
    const domainSet = new Set(activeState.domains || []);
    const archetypeSet = new Set(activeState.archetypes || []);
    const tierSet = new Set(activeState.tiers || []);
    const verdictSet = new Set(activeState.verdicts || []);
    const bottleneckSet = new Set(activeState.bottlenecks || []);
    const mechanismSet = new Set(activeState.mechanisms || []);
    const readSet = new Set(currentReaderState.readPaperIds || []);
    const starSet = new Set(currentReaderState.starredPaperIds || []);
    const queryTokens = tokenizeDeckQuery(activeState.query);

    const matchesWithoutAxis = (omittedAxis) =>
      allPapers.filter((paper) => {
        const meta = metaByPaperId.get(paper.paper_id);
        const corpus = searchCorpusById.get(paper.paper_id);
        if (!matchesSearchTokens(corpus, queryTokens)) return false;
        if (activeState.unreadOnly && readSet.has(paper.paper_id)) return false;
        if (activeState.starredOnly && !starSet.has(paper.paper_id)) return false;
        if (activeState.openSourceOnly && !meta.isOpenSource) return false;
        if (activeState.highValueOnly && normalizeStars(paper.recommendation_stars) < 4) {
          return false;
        }
        if (omittedAxis !== "domain" && !matchesAxisSelection(meta.domainIds, domainSet)) {
          return false;
        }
        if (
          omittedAxis !== "archetype" &&
          !matchesAxisSelection(meta.archetypeIds, archetypeSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "tier" &&
          !matchesAxisSelection(meta.publicationTierIds, tierSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "verdict" &&
          !matchesAxisSelection(meta.highestVerdictId, verdictSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "bottleneck" &&
          !matchesAxisSelection(meta.bottleneckIds, bottleneckSet)
        ) {
          return false;
        }
        if (
          omittedAxis !== "mechanism" &&
          !matchesAxisSelection(meta.mechanismIds, mechanismSet)
        ) {
          return false;
        }
        return true;
      });

    const countFacetAxis = (axisName, options, extractValues) => {
      const counts = new Map(options.map((opt) => [opt.id, 0]));
      for (const paper of matchesWithoutAxis(axisName)) {
        const meta = metaByPaperId.get(paper.paper_id);
        const rawValues = extractValues(meta);
        const values = Array.isArray(rawValues) ? rawValues : rawValues ? [rawValues] : [];
        for (const id of new Set(values)) {
          if (id) {
            counts.set(id, (counts.get(id) || 0) + 1);
          }
        }
      }
      return counts;
    };

    const matchedPapers = matchesWithoutAxis(null);
    return {
      matchedPapers,
      domainCounts: countFacetAxis("domain", domains, (meta) => meta.domainIds),
      archetypeCounts: countFacetAxis("archetype", archetypes, (meta) => meta.archetypeIds),
      tierCounts: countFacetAxis("tier", publicationTiers, (meta) => meta.publicationTierIds),
      verdictCounts: countFacetAxis("verdict", verdicts, (meta) => meta.highestVerdictId),
      bottleneckCounts: countFacetAxis(
        "bottleneck",
        aggregatedAxisOptions.bottlenecks,
        (meta) => meta.bottleneckIds
      ),
      mechanismCounts: countFacetAxis(
        "mechanism",
        aggregatedAxisOptions.mechanisms,
        (meta) => meta.mechanismIds
      ),
    };
  }

  function createFacetRowControl({
    label,
    axisName,
    stateKey,
    options,
    actionName = "toggle-deck-facet",
    getExtraDataset = null,
    getExtraClasses = null,
  }) {
    const entries = options.map((opt) => {
      const extraClasses =
        typeof getExtraClasses === "function" ? getExtraClasses(opt).filter(Boolean) : [];
      const extraDataset = typeof getExtraDataset === "function" ? getExtraDataset(opt) || {} : {};
      const countEl = el(doc, "span", {
        className: "deck-filter-chip-count",
        textContent: "0",
      });
      const btn = el(
        doc,
        "button",
        {
          type: "button",
          className: ["deck-filter-chip", ...extraClasses].join(" "),
          "aria-pressed": "false",
          dataset: {
            action: actionName,
            facetAxis: axisName,
            facetId: opt.id,
            ...extraDataset,
            facetCount: "0",
          },
          onClick: () => {
            commitState({ [stateKey]: toggleToken(state[stateKey] || [], opt.id) });
          },
        },
        [
          el(doc, "span", { className: "deck-filter-chip-label", textContent: opt.name }),
          countEl,
        ]
      );
      return { id: opt.id, btn, countEl, extraClasses };
    });

    const rowEl = el(
      doc,
      "div",
      {
        className: "deck-facet-row",
        dataset: { role: "deck-facet-group", facetAxis: axisName },
      },
      [
        el(doc, "span", { className: "deck-facet-label", textContent: label }),
        el(
          doc,
          "div",
          { className: "deck-facet-chips" },
          entries.map((item) => item.btn)
        ),
      ]
    );

    function sync(selectedValues, countsMap) {
      const selectedSet = new Set(selectedValues || []);
      for (const item of entries) {
        const count = countsMap.get(item.id) || 0;
        const isActive = selectedSet.has(item.id);
        const classNames = ["deck-filter-chip", ...item.extraClasses];
        if (isActive) classNames.push("is-active");
        if (count === 0 && !isActive) classNames.push("is-empty");
        item.btn.className = classNames.join(" ");
        item.btn.setAttribute("aria-pressed", isActive ? "true" : "false");
        item.btn.dataset.facetCount = String(count);
        item.countEl.textContent = String(count);
      }
    }

    return { rowEl, sync };
  }

  const domainFacetControl =
    domains.length > 0
      ? createFacetRowControl({
          label: "研究领域",
          axisName: "domain",
          stateKey: "domains",
          options: domains,
        })
      : null;
  const archetypeFacetControl =
    archetypes.length > 0
      ? createFacetRowControl({
          label: "论文形态",
          axisName: "archetype",
          stateKey: "archetypes",
          options: archetypes,
        })
      : null;
  const tierFacetControl =
    publicationTiers.length > 0
      ? createFacetRowControl({
          label: "发表等级",
          axisName: "tier",
          stateKey: "tiers",
          options: publicationTiers,
          actionName: "toggle-tier",
          getExtraDataset: (opt) => ({
            tierId: opt.id,
            tierRank: classifyPublicationTier(opt.id),
          }),
          getExtraClasses: (opt) => ["deck-tier-chip", publicationTierRankClass(opt.id)],
        })
      : null;
  const verdictFacetControl =
    verdicts.length > 0
      ? createFacetRowControl({
          label: "最高增量",
          axisName: "verdict",
          stateKey: "verdicts",
          options: verdicts,
        })
      : null;

  primaryFacetsHost.replaceChildren(
    ...[
      domainFacetControl?.rowEl,
      archetypeFacetControl?.rowEl,
      tierFacetControl?.rowEl,
      verdictFacetControl?.rowEl,
    ].filter(Boolean)
  );

  const bottleneckFacetControl =
    aggregatedAxisOptions.bottlenecks.length > 0
      ? createFacetRowControl({
          label: "共性痛点",
          axisName: "bottleneck",
          stateKey: "bottlenecks",
          options: aggregatedAxisOptions.bottlenecks,
        })
      : null;
  const mechanismFacetControl =
    aggregatedAxisOptions.mechanisms.length > 0
      ? createFacetRowControl({
          label: "核心机制",
          axisName: "mechanism",
          stateKey: "mechanisms",
          options: aggregatedAxisOptions.mechanisms,
        })
      : null;

  const advancedRows = [bottleneckFacetControl?.rowEl, mechanismFacetControl?.rowEl].filter(Boolean);
  if (advancedRows.length > 0) {
    advancedDrawerEl.replaceChildren(...advancedRows);
  } else {
    advancedDrawerEl.replaceChildren(
      el(doc, "p", {
        className: "deck-advanced-empty",
        textContent: "当前文献库暂无可聚合的痛点-机制双轴标签。",
      })
    );
  }

  let initialCardEls = [];
  let lastRenderedGridSignature = null;
  let lastPaginationSignature = null;
  let currentPagination = computePagination([], {
    page: state.page,
    pageSize: getCurrentPageSize(),
  });

  function goToPage(nextPage, { direction = 0, scroll = true } = {}) {
    if (flushPendingDeckQuery()) {
      return true;
    }
    const totalPages = currentPagination?.totalPages || 1;
    const clamped = Math.max(
      1,
      Math.min(totalPages, Number.parseInt(String(nextPage ?? 1), 10) || 1)
    );
    if (clamped === state.page) return false;
    const resolvedDirection = direction !== 0 ? direction : clamped > state.page ? 1 : -1;
    state = { ...state, page: clamped };
    onUpdateDeckState?.(state);
    onPageChanged?.();
    syncView({ animateDirection: resolvedDirection, scrollToTop: scroll });
    return true;
  }

  function handlePageSizeChange(nextSize) {
    flushPendingDeckQuery();
    const normalizedNext = normalizePageSize(nextSize, DECK_PAGE_SIZES, DEFAULT_DECK_PAGE_SIZE);
    const oldSize = getCurrentPageSize();
    if (normalizedNext === oldSize) return;
    const remapped = remapPageForSizeChange({
      currentPage: state.page,
      oldPageSize: oldSize,
      newPageSize: normalizedNext,
      totalItems: currentPagination.totalItems,
    });
    state = { ...state, page: remapped };
    onUpdateDeckState?.(state);
    onPageChanged?.();
    if (typeof actions.onSetDeckPageSize === "function") {
      actions.onSetDeckPageSize(normalizedNext);
    } else {
      currentReaderState = { ...currentReaderState, deckPageSize: normalizedNext };
      syncView({ animateDirection: 0, scrollToTop: true });
    }
  }

  function syncDeckPaginationBars(pagination) {
    syncPaginationBars({
      doc,
      topHost: topPaginationHost,
      bottomHost: bottomPaginationHost,
      pagination,
      scope: "deck",
      unitLabel: "篇",
      pageSizeOptions: DECK_PAGE_SIZES,
      topAriaLabel: "文献速览墙顶部分页",
      bottomAriaLabel: "文献速览墙底部分页",
      onPageChange: (nextPage, { direction }) => goToPage(nextPage, { direction, scroll: true }),
      onPageSizeChange: handlePageSizeChange,
    });
  }

  function syncView({ animateDirection = null, scrollToTop = false } = {}) {
    const {
      matchedPapers,
      domainCounts,
      archetypeCounts,
      tierCounts,
      verdictCounts,
      bottleneckCounts,
      mechanismCounts,
    } = evaluateMatches(state);
    const sorted = sortDeckPapers(matchedPapers, metaByPaperId, state.sortBy);
    currentMatchedPaperIds = sorted.map((paper) => paper.paper_id);
    const filtered = hasActiveFilters(state);
    const advancedActiveCount =
      (state.bottlenecks || []).length + (state.mechanisms || []).length;

    countPillEl.textContent = filtered
      ? `命中 ${sorted.length} / ${allPapers.length} 篇`
      : `共 ${allPapers.length} 篇`;

    synthesizeFilteredBtn.textContent = `当前筛选横向对比（${currentMatchedPaperIds.length} 篇）`;
    if (currentMatchedPaperIds.length === 0) {
      synthesizeFilteredBtn.setAttribute("disabled", "");
    } else {
      synthesizeFilteredBtn.removeAttribute("disabled");
    }

    if (sortSelect.value !== state.sortBy) {
      sortSelect.value = state.sortBy;
    }

    const isAdvancedOpen = Boolean(state.advancedOpen);
    advancedToggleBtn.setAttribute("aria-expanded", isAdvancedOpen ? "true" : "false");
    advancedToggleBtn.className =
      isAdvancedOpen || advancedActiveCount > 0
        ? "btn deck-advanced-toggle is-active"
        : "btn deck-advanced-toggle";
    if (advancedActiveCount > 0) {
      advancedToggleBtn.replaceChildren(
        advancedToggleLabelEl,
        el(doc, "span", {
          className: "deck-advanced-badge",
          dataset: { role: "deck-advanced-count" },
          textContent: String(advancedActiveCount),
        })
      );
    } else {
      advancedToggleBtn.replaceChildren(advancedToggleLabelEl);
    }
    advancedDrawerEl.dataset.open = isAdvancedOpen ? "true" : "false";
    advancedDrawerEl.className = isAdvancedOpen
      ? "deck-advanced-drawer is-open"
      : "deck-advanced-drawer";
    if (isAdvancedOpen) {
      advancedDrawerEl.removeAttribute("hidden");
    } else {
      advancedDrawerEl.setAttribute("hidden", "");
    }

    for (const entry of quickFlagEntries) {
      const active = Boolean(state[entry.stateKey]);
      entry.btn.className = active ? "deck-quick-toggle is-active" : "deck-quick-toggle";
      entry.btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    domainFacetControl?.sync(state.domains, domainCounts);
    archetypeFacetControl?.sync(state.archetypes, archetypeCounts);
    tierFacetControl?.sync(state.tiers, tierCounts);
    verdictFacetControl?.sync(state.verdicts, verdictCounts);
    bottleneckFacetControl?.sync(state.bottlenecks, bottleneckCounts);
    mechanismFacetControl?.sync(state.mechanisms, mechanismCounts);

    if (filtered && sorted.length > 0) {
      toolbarResetBtn.removeAttribute("hidden");
    } else {
      toolbarResetBtn.setAttribute("hidden", "");
    }

    const pageSize = getCurrentPageSize();
    const pagination = computePagination(sorted, {
      page: state.page,
      pageSize,
    });
    if (pagination.currentPage !== state.page) {
      state = { ...state, page: pagination.currentPage };
      onUpdateDeckState?.(state);
      onPageChanged?.();
    }
    currentPagination = pagination;

    const nextMountedIds = new Set(pagination.pageItems.map((paper) => paper.paper_id));
    for (const prevPid of mountedPaperIds) {
      if (!nextMountedIds.has(prevPid)) {
        const prevEntry = cardEntryByPaperId.get(prevPid);
        if (prevEntry?.cardEl.classList.contains("is-kbd-focused")) {
          prevEntry.cardEl.classList.remove("is-kbd-focused");
          prevEntry.cardEl.removeAttribute("data-kbd-focused");
        }
      }
    }
    mountedPaperIds.clear();
    for (const pid of nextMountedIds) {
      mountedPaperIds.add(pid);
    }

    let gridChanged = false;
    let pageCardEls = [];

    if (pagination.pageItems.length > 0) {
      pageCardEls = pagination.pageItems.map((paper) => getOrBuildDeckCardEntry(paper).cardEl);
      initialCardEls = pageCardEls;
      const gridSignature = pagination.pageItems.map((paper) => paper.paper_id).join("|");
      if (gridSignature !== lastRenderedGridSignature) {
        lastRenderedGridSignature = gridSignature;
        gridChanged = true;
        gridEl.replaceChildren(...pageCardEls);
      }
      if (gridEl.parentNode !== resultsHost) {
        resultsHost.replaceChildren(gridEl);
      }
    } else if (allPapers.length === 0) {
      initialCardEls = [];
      lastRenderedGridSignature = null;
      resultsHost.replaceChildren(
        el(
          doc,
          "section",
          {
            className: "deck-empty",
            dataset: { role: "deck-empty" },
          },
          [
            el(doc, "p", {
              className: "deck-empty-text",
              textContent: "当前文献库暂无已收录论文。",
            }),
          ]
        )
      );
    } else {
      initialCardEls = [];
      lastRenderedGridSignature = null;
      const activeSummaryParts = summarizeActiveFilters(state, lookups);
      resultsHost.replaceChildren(
        el(
          doc,
          "section",
          {
            className: "deck-empty",
            dataset: { role: "deck-empty" },
          },
          [
            el(doc, "h3", {
              className: "deck-empty-title",
              textContent: "当前筛选条件下未命中任何论文",
            }),
            activeSummaryParts.length > 0
              ? el(doc, "p", {
                  className: "deck-empty-context",
                  dataset: { role: "deck-empty-context" },
                  textContent: `已启用筛选：${activeSummaryParts.join("；")}`,
                })
              : null,
            el(doc, "p", {
              className: "deck-empty-text",
              textContent: "可放宽部分跨维度条件，或一键重置全部筛选条件以恢复全量速览墙。",
            }),
            el(doc, "button", {
              type: "button",
              className: "btn btn-primary deck-empty-reset",
              dataset: { action: "reset-deck-filters" },
              textContent: "重置全部筛选",
              onClick: () => resetAllFilters(),
            }),
          ]
        )
      );
    }

    const paginationSignature = `${pagination.currentPage}:${pagination.totalPages}:${pagination.totalItems}:${pagination.pageSize}`;
    if (paginationSignature !== lastPaginationSignature) {
      lastPaginationSignature = paginationSignature;
      syncDeckPaginationBars(pagination);
    }

    if (scrollToTop) {
      scrollContainerToTop(topPaginationHost, { win: getHostWindow() });
    }
    if (animateDirection !== null && gridChanged && pageCardEls.length > 0) {
      const win = getHostWindow();
      if (pageTransitionHandle) {
        motionScope.cancel(pageTransitionHandle);
      }
      if (pageStaggerHandle) {
        motionScope.cancel(pageStaggerHandle);
      }
      pageTransitionHandle = motionScope.track(
        animatePageTransition(gridEl, {
          direction: animateDirection,
          win,
        })
      );
      pageStaggerHandle = motionScope.track(
        animateStagger(
          pageCardEls.slice(0, 8),
          {
            opacity: [0, 1],
            transform: ["translateY(6px)", "translateY(0px)"],
          },
          {
            duration: 200,
            stepMs: 24,
            maxStaggerItems: 8,
            win,
          }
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

  function resetAllFilters() {
    commitState(
      {
        query: "",
        domains: [],
        archetypes: [],
        tiers: [],
        verdicts: [],
        bottlenecks: [],
        mechanisms: [],
        unreadOnly: false,
        starredOnly: false,
        openSourceOnly: false,
        highValueOnly: false,
      },
      { syncSearchInput: true }
    );
  }

  function commitState(patch, { syncSearchInput = false } = {}) {
    const effectivePatch = { ...patch };
    if ("query" in effectivePatch) {
      searchDebouncer.cancel();
    } else if (searchDebouncer.isPending()) {
      searchDebouncer.flush((flushedQuery) => {
        if (flushedQuery !== state.query) {
          effectivePatch.query = flushedQuery;
        }
      });
    }
    const prevPage = state.page;
    const shouldResetPage =
      !("page" in effectivePatch) && PAGE_RESET_STATE_KEYS.some((key) => key in effectivePatch);
    state = {
      ...state,
      ...effectivePatch,
      ...(shouldResetPage ? { page: 1 } : {}),
    };
    onUpdateDeckState?.(state);
    if (shouldResetPage && prevPage !== state.page) {
      onPageChanged?.();
    }
    if (syncSearchInput && searchInput.value !== state.query) {
      searchInput.value = state.query;
    }
    syncView();
  }

  syncView();

  registerStateSync?.((nextState, { changeType = "bulk", paperId = "" } = {}) => {
    currentReaderState = nextState || {};
    const win = getHostWindow();

    if (changeType === "pageSize") {
      syncView({ animateDirection: 0, scrollToTop: true });
      return true;
    }

    if (paperId && cardEntryByPaperId.has(paperId)) {
      const entry = cardEntryByPaperId.get(paperId);
      syncCardTriageState(entry, currentReaderState);
      if (mountedPaperIds.has(paperId)) {
        triggerCardTriagePop(entry, changeType, { motionScope, win });
      }
    } else {
      for (const pid of mountedPaperIds) {
        const entry = cardEntryByPaperId.get(pid);
        if (entry) {
          syncCardTriageState(entry, currentReaderState);
        }
      }
    }

    syncView();
    return true;
  });

  registerMount?.(() => {
    if (initialCardEls.length > 0) {
      const win = getHostWindow();
      motionScope.track(
        animateStagger(
          initialCardEls.slice(0, 12),
          {
            opacity: [0, 1],
            transform: ["translateY(8px)", "translateY(0px)"],
          },
          {
            duration: 240,
            stepMs: 24,
            maxStaggerItems: 12,
            win,
          }
        )
      );
    }
  });

  return el(
    doc,
    "div",
    {
      className: "deck-view",
      dataset: { role: "deck-view" },
    },
    [header, filterBar, topPaginationHost, resultsHost, bottomPaginationHost]
  );
}
