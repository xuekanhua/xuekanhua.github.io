import { el } from "../dom.js";
import { createBrandMarkSvg } from "../icons.js";
import {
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
  buildPublicationTierNameMap,
  formatStars,
  renderPublicationTierGroup,
  syncCardTriageControls,
  triggerCardTriagePop,
} from "../shared.js";

const VALID_STATUS_FILTERS = new Set(["all", "unread", "starred"]);

const STATUS_FILTER_OPTIONS = [
  { id: "all", label: "全部" },
  { id: "unread", label: "仅看未读" },
  { id: "starred", label: "已收藏" },
];

function normalizeStatusFilter(value) {
  return VALID_STATUS_FILTERS.has(value) ? value : "all";
}

function getPaperIssueDate(paper) {
  if (!paper) return "";
  if (paper.issue_date) return String(paper.issue_date).slice(0, 10);
  if (paper.ingested_date) return String(paper.ingested_date).slice(0, 10);
  if (paper.ingested_at) return String(paper.ingested_at).slice(0, 10);
  return "";
}

function getPaperRecommendation(paper) {
  const raw = paper?.recommendation_stars ?? paper?.recommendation ?? 0;
  return Number(raw) || 0;
}

function sortPapersCanonical(papers) {
  return [...(papers || [])].sort((a, b) => {
    const dateCmp = String(b.ingested_date || getPaperIssueDate(b) || "").localeCompare(
      String(a.ingested_date || getPaperIssueDate(a) || "")
    );
    if (dateCmp !== 0) return dateCmp;
    return (Number(b.source_issue_number) || 0) - (Number(a.source_issue_number) || 0);
  });
}

function getPaperDateGroupKey(paper) {
  return paper?.ingested_date || getPaperIssueDate(paper) || "未知日期";
}

function groupPapersByDate(papers) {
  const groups = new Map();

  for (const paper of papers || []) {
    const dateKey = getPaperDateGroupKey(paper);
    if (!groups.has(dateKey)) {
      groups.set(dateKey, []);
    }
    groups.get(dateKey).push(paper);
  }
  return Array.from(groups.entries());
}

function greetingFor(date) {
  const hour = date.getHours();
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 13) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function buildMechanismFirstPaperSet(papers, payload) {
  const result = new Set();
  for (const paper of papers || []) {
    if ((paper.atomic_innovations || []).some((inn) => inn?.substantive_delta_verdict === "mechanism-first")) {
      result.add(paper.paper_id);
    }
  }
  for (const inn of payload?.atomic_innovations || []) {
    if (inn?.substantive_delta_verdict === "mechanism-first" && inn.paper_id) {
      result.add(inn.paper_id);
    }
  }
  return result;
}

function collectHighlightPapers(papers, mechanismFirstSet, limit = 5) {
  return [...(papers || [])]
    .filter((paper) => getPaperRecommendation(paper) >= 4 || mechanismFirstSet.has(paper.paper_id))
    .sort((a, b) => {
      const aMech = mechanismFirstSet.has(a.paper_id) ? 1 : 0;
      const bMech = mechanismFirstSet.has(b.paper_id) ? 1 : 0;
      if (bMech !== aMech) return bMech - aMech;
      const starDiff = getPaperRecommendation(b) - getPaperRecommendation(a);
      if (starDiff !== 0) return starDiff;
      const dateCmp = getPaperIssueDate(b).localeCompare(getPaperIssueDate(a));
      if (dateCmp !== 0) return dateCmp;
      return (Number(b.source_issue_number) || 0) - (Number(a.source_issue_number) || 0);
    })
    .slice(0, limit);
}

function buildPaperCardEntry({ doc, paper, domainNameById, publicationTierNameById, actions }) {
  const domainBadges = (paper.domains || []).map((domainId) =>
    el(doc, "span", {
      className: "domain-badge",
      dataset: { domainId },
      textContent: domainNameById.get(domainId) || domainId,
    })
  );

  const metaItems = [
    paper.authors_affiliation,
    paper.year ? String(paper.year) : "",
    paper.publication_status,
  ]
    .filter(Boolean)
    .map((text) => el(doc, "span", { className: "paper-meta-item", textContent: text }));

  const tierGroup = renderPublicationTierGroup(doc, paper, publicationTierNameById);
  const metaStripChildren = tierGroup ? [...metaItems, tierGroup] : metaItems;

  const links = [
    el(doc, "a", {
      className: "ext-link",
      href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
      dataset: { action: "open-paper", paperId: paper.paper_id },
      textContent: "阅读构思脉络",
      onClick: (evt) => {
        evt.preventDefault();
        actions.onOpenPaper?.(paper.paper_id);
      },
    }),
  ];
  if (paper.source_url) {
    links.push(
      el(doc, "a", {
        className: "ext-link",
        href: paper.source_url,
        target: "_blank",
        rel: "noopener noreferrer",
        textContent: "原文链接",
      })
    );
  }
  if (paper.code_url) {
    links.push(
      el(doc, "a", {
        className: "ext-link",
        href: paper.code_url,
        target: "_blank",
        rel: "noopener noreferrer",
        textContent: "开源代码",
      })
    );
  }

  const readBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    "aria-pressed": "false",
    dataset: { action: "toggle-read", paperId: paper.paper_id },
    textContent: "标记已读",
    onClick: () => actions.onToggleRead(paper.paper_id),
  });

  const starBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    "aria-pressed": "false",
    dataset: { action: "toggle-star", paperId: paper.paper_id },
    textContent: "收藏",
    onClick: () => actions.onToggleStar(paper.paper_id),
  });

  const basketBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    "aria-pressed": "false",
    dataset: { action: "toggle-basket", paperId: paper.paper_id },
    textContent: "加入对比篮",
    onClick: () => actions.onToggleBasket(paper.paper_id),
  });

  const triageActions = el(doc, "div", { className: "paper-actions" }, [
    readBtn,
    starBtn,
    basketBtn,
  ]);

  const readBadgeEl = el(doc, "span", {
    className: "paper-read-badge",
    "aria-hidden": "true",
    dataset: { role: "paper-read-badge", visible: "false" },
  });

  const cardEl = el(
    doc,
    "article",
    {
      className: "paper-sheet",
      dataset: {
        role: "paper-card",
        paperId: paper.paper_id,
        read: "false",
        starred: "false",
        inBasket: "false",
      },
    },
    [
      el(doc, "div", { className: "paper-sheet-top" }, [
        el(doc, "div", { className: "paper-domains" }, domainBadges),
        el(doc, "div", { className: "paper-top-indicators" }, [
          readBadgeEl,
          el(doc, "span", {
            className: "paper-stars",
            title: `精读推荐度 ${paper.recommendation_stars}/5`,
            textContent: formatStars(paper.recommendation_stars),
          }),
        ]),
      ]),
      el(doc, "h3", { className: "paper-title-zh" }, [
        el(
          doc,
          "a",
          {
            className: "paper-title-link",
            href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
            dataset: { action: "open-paper", paperId: paper.paper_id },
            onClick: (evt) => {
              if (evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
              evt.preventDefault();
              actions.onOpenPaper?.(paper.paper_id);
            },
          },
          renderInlineRichText(doc, paper.title_zh)
        ),
      ]),
      paper.title_en
        ? el(doc, "p", { className: "paper-title-en" }, renderInlineRichText(doc, paper.title_en))
        : null,
      el(doc, "div", { className: "paper-meta-strip" }, metaStripChildren),
      el(doc, "div", { className: "triad-ledger" }, [
        el(doc, "p", { className: "triad-row triad-bottleneck" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【真痛点】" }),
          ...renderInlineRichText(doc, paper.true_bottleneck || ""),
        ]),
        el(doc, "p", { className: "triad-row triad-breakthrough" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【破局眼】" }),
          ...renderInlineRichText(doc, paper.breakthrough_point || ""),
        ]),
        el(doc, "p", { className: "triad-row triad-result" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【硬结果】" }),
          ...renderInlineRichText(doc, paper.hard_result || ""),
        ]),
      ]),
      el(doc, "footer", { className: "paper-sheet-footer" }, [
        el(doc, "div", { className: "paper-links" }, links),
        triageActions,
      ]),
    ]
  );

  return { paper, cardEl, readBadgeEl, readBtn, starBtn, basketBtn };
}

export function renderDailyFeedView({
  doc,
  payload,
  readerState,
  dailyStatusFilter = "all",
  onChangeDailyStatusFilter = null,
  dailyPage = 1,
  onChangeDailyPage = null,
  justUnlocked = false,
  actions,
  registerStateSync = null,
  registerCleanup = null,
  registerMount = null,
  registerPaginationHandler = null,
  onPageChanged = null,
}) {
  const domains = payload.domains || [];
  const domainNameById = new Map(domains.map((d) => [d.id, d.name]));
  const publicationTierNameById = buildPublicationTierNameMap(payload);

  const allPapers = sortPapersCanonical(payload.papers || []);
  const knownPaperIdSet = new Set(allPapers.map((p) => p.paper_id));
  const mechanismFirstSet = buildMechanismFirstPaperSet(allPapers, payload);
  const highlightPapers = collectHighlightPapers(allPapers, mechanismFirstSet, 5);

  const latestDate = allPapers.reduce((max, p) => {
    const dateStr = getPaperIssueDate(p);
    return dateStr > max ? dateStr : max;
  }, "");
  const latestCount = latestDate
    ? allPapers.filter((p) => getPaperIssueDate(p) === latestDate).length
    : 0;

  let currentReaderState = readerState || {};
  let currentStatusFilter = normalizeStatusFilter(dailyStatusFilter);
  const initialPageParsed = Number.parseInt(String(dailyPage ?? 1), 10);
  let currentPage = Number.isFinite(initialPageParsed) && initialPageParsed >= 1 ? initialPageParsed : 1;
  let currentPagination = computePagination([], {
    page: currentPage,
    pageSize: normalizePageSize(
      currentReaderState.listPageSize,
      LIST_PAGE_SIZES,
      DEFAULT_LIST_PAGE_SIZE
    ),
  });
  let lastStreamSignature = null;
  let lastPaginationSignature = null;
  let pageTransitionHandle = null;
  let highlightedCardEl = null;
  let jumpHighlightTimer = null;
  const mountedPaperIds = new Set();
  const motionScope = createMotionScope();

  function getHostWindow() {
    return doc?.defaultView || (typeof window !== "undefined" ? window : null);
  }

  function clearJumpHighlight() {
    if (jumpHighlightTimer) {
      clearTimeout(jumpHighlightTimer);
      jumpHighlightTimer = null;
    }
    if (highlightedCardEl) {
      highlightedCardEl.classList.remove("is-jump-highlighted");
      highlightedCardEl.removeAttribute("data-jump-highlighted");
      highlightedCardEl = null;
    }
  }

  function highlightCard(cardEl) {
    clearJumpHighlight();
    if (!cardEl) return;
    highlightedCardEl = cardEl;
    cardEl.classList.add("is-jump-highlighted");
    cardEl.dataset.jumpHighlighted = "true";
    jumpHighlightTimer = setTimeout(() => {
      jumpHighlightTimer = null;
      if (highlightedCardEl === cardEl) {
        clearJumpHighlight();
      }
    }, 2200);
    jumpHighlightTimer?.unref?.();
  }

  registerCleanup?.(() => {
    clearJumpHighlight();
    if (pageTransitionHandle) {
      motionScope.cancel(pageTransitionHandle);
      pageTransitionHandle = null;
    }
    motionScope.cancelAll();
  });

  // Lazily build and cache card entries on demand so initial mount constructs ONLY current page's cards
  const cardEntryByPaperId = new Map();
  function getOrBuildCardEntry(paper) {
    let entry = cardEntryByPaperId.get(paper.paper_id);
    if (!entry) {
      entry = buildPaperCardEntry({ doc, paper, domainNameById, publicationTierNameById, actions });
      cardEntryByPaperId.set(paper.paper_id, entry);
    }
    syncCardEntry(entry);
    return entry;
  }

  // Morning Brief elements
  const issueBadgeEl = el(doc, "span", {
    className: "brief-issue-badge",
    dataset: { role: "brief-issue-date", date: latestDate || "" },
    textContent: latestDate ? `最新一期 ${latestDate}` : "暂无期次",
  });

  const leadEl = el(doc, "p", { className: "daily-greeting-lead" });

  const progressTextEl = el(doc, "span", {
    className: "brief-progress-text",
    dataset: { role: "brief-progress-text" },
  });

  const progressFillEl = el(doc, "div", {
    className: "brief-progress-fill",
    dataset: { role: "brief-progress-fill", progress: "0" },
  });

  const progressTrackEl = el(
    doc,
    "div",
    {
      className: "brief-progress-track",
      role: "progressbar",
      "aria-label": "晨读刊阅读进度",
      "aria-valuemin": "0",
      "aria-valuemax": String(allPapers.length),
      "aria-valuenow": "0",
    },
    [progressFillEl]
  );

  const jumpChipByPaperId = new Map();
  const highlightNodes =
    highlightPapers.length > 0
      ? [
          el(
            doc,
            "div",
            {
              className: "brief-highlights",
              dataset: { role: "brief-highlights" },
            },
            [
              el(doc, "span", { className: "brief-highlights-label", textContent: "重点速览" }),
              el(
                doc,
                "div",
                { className: "brief-jump-list" },
                highlightPapers.map((paper) => {
                  const isMechFirst = mechanismFirstSet.has(paper.paper_id);
                  const stars = getPaperRecommendation(paper);
                  const chip = el(
                    doc,
                    "button",
                    {
                      type: "button",
                      className: "brief-jump-chip",
                      dataset: {
                        role: "brief-jump-chip",
                        paperId: paper.paper_id,
                        highlightKind: isMechFirst ? "mechanism-first" : "high-recommendation",
                        read: "false",
                      },
                      onClick: () => handleJumpChipClick(paper.paper_id),
                    },
                    [
                      el(doc, "span", {
                        className: isMechFirst
                          ? "brief-jump-tag brief-jump-tag-forest"
                          : "brief-jump-tag brief-jump-tag-amber",
                        textContent: isMechFirst ? "机制首创" : `★${stars}`,
                      }),
                      el(
                        doc,
                        "span",
                        { className: "brief-jump-title" },
                        renderInlineRichText(doc, paper.title_zh || paper.title_en || paper.paper_id)
                      ),
                    ]
                  );
                  jumpChipByPaperId.set(paper.paper_id, chip);
                  return chip;
                })
              ),
            ]
          ),
        ]
      : [];

  // Status filter segmented bar
  const statusButtons = new Map();
  const statusCountEls = new Map();
  const statusFilterBar = el(
    doc,
    "div",
    {
      className: "daily-status-filter",
      role: "group",
      "aria-label": "阅读状态筛选",
      dataset: { role: "daily-status-filter" },
    },
    STATUS_FILTER_OPTIONS.map((opt) => {
      const countEl = el(doc, "span", {
        className: "status-segment-count",
        dataset: { role: "status-count", status: opt.id },
        textContent: "0",
      });
      statusCountEls.set(opt.id, countEl);
      const btn = el(
        doc,
        "button",
        {
          type: "button",
          className: "status-segment-btn",
          "aria-pressed": "false",
          dataset: { action: "filter-status", status: opt.id },
          onClick: () => {
            if (currentStatusFilter === opt.id) return;
            currentStatusFilter = opt.id;
            currentPage = 1;
            onChangeDailyStatusFilter?.(opt.id);
            onChangeDailyPage?.(1);
            onPageChanged?.();
            syncStatusFilterUi();
            syncSynthesisButtons();
            reconcileStream();
          },
        },
        [el(doc, "span", { className: "status-segment-label", textContent: opt.label }), countEl]
      );
      statusButtons.set(opt.id, btn);
      return btn;
    })
  );

  const morningBriefEl = el(
    doc,
    "header",
    {
      className: "daily-morning-brief",
      dataset: { role: "morning-brief" },
    },
    [
      el(doc, "div", { className: "brief-top-row" }, [
        el(doc, "div", { className: "brief-heading-group" }, [
          el(doc, "div", { className: "brief-eyebrow" }, [issueBadgeEl]),
          el(doc, "h2", { className: "daily-greeting-title" }, [
            el(doc, "span", { className: "brand-mark", "aria-hidden": "true" }, [
              createBrandMarkSvg(doc, { size: 24 }),
            ]),
            `${greetingFor(new Date())}，今天读哪篇？`,
          ]),
          leadEl,
        ]),
        el(doc, "div", { className: "brief-progress-card" }, [
          el(doc, "div", { className: "brief-progress-meta" }, [
            el(doc, "span", { className: "brief-progress-label", textContent: "阅读进度" }),
            progressTextEl,
          ]),
          progressTrackEl,
        ]),
      ]),
      ...highlightNodes,
      el(doc, "div", { className: "brief-controls-row" }, [statusFilterBar]),
    ]
  );

  // Domain filter tray + live synthesis shortcuts
  const basketSynthesisBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "synthesize-basket-from-daily", liveBasketBound: "true" },
    onClick: () => actions.onOpenSynthesis?.(getValidBasketIds()),
  });

  const filteredSynthesisBtn = el(doc, "button", {
    type: "button",
    className: "btn",
    dataset: { action: "synthesize-filtered-daily" },
    onClick: () => actions.onOpenSynthesis?.(getVisiblePapers().map((p) => p.paper_id)),
  });

  const synthesisShortcuts = el(doc, "div", { className: "daily-synthesis-actions" }, [
    basketSynthesisBtn,
    filteredSynthesisBtn,
  ]);

  const clearDomainsBtn = el(doc, "button", {
    type: "button",
    className: "domain-pill",
    "aria-pressed": "true",
    dataset: { action: "clear-domains" },
    textContent: "全部领域",
    onClick: () => actions.onClearDomains(),
  });

  const domainPillById = new Map();
  const domainButtons = domains.map((domain) => {
    const btn = el(doc, "button", {
      type: "button",
      className: "domain-pill",
      "aria-pressed": "false",
      dataset: { action: "toggle-domain", domainId: domain.id },
      textContent: domain.name,
      onClick: () => actions.onToggleDomain(domain.id),
    });
    domainPillById.set(domain.id, btn);
    return btn;
  });

  const filterTray = el(
    doc,
    "nav",
    {
      className: "domain-filter-tray",
      "aria-label": "研究领域多选筛选",
      dataset: { role: "domain-filter" },
    },
    [
      el(doc, "span", { className: "filter-label", textContent: "研究领域" }),
      clearDomainsBtn,
      ...domainButtons,
      synthesisShortcuts,
    ]
  );

  const topPaginationHost = el(doc, "div", {
    className: "daily-pagination-host daily-pagination-top",
    dataset: { role: "daily-pagination-top" },
  });

  const stream = el(doc, "section", {
    className: "daily-stream",
    dataset: { role: "daily-feed" },
  });

  const bottomPaginationHost = el(doc, "div", {
    className: "daily-pagination-host daily-pagination-bottom",
    dataset: { role: "daily-pagination-bottom" },
  });

  function getCurrentPageSize() {
    return normalizePageSize(
      currentReaderState.listPageSize,
      LIST_PAGE_SIZES,
      DEFAULT_LIST_PAGE_SIZE
    );
  }

  function getSets() {
    return {
      selectedDomains: new Set(currentReaderState.selectedDomains || []),
      readSet: new Set(currentReaderState.readPaperIds || []),
      starSet: new Set(currentReaderState.starredPaperIds || []),
      basketSet: new Set(currentReaderState.contrastBasketIds || []),
    };
  }

  function getValidBasketIds() {
    return (currentReaderState.contrastBasketIds || []).filter((id) => knownPaperIdSet.has(id));
  }

  function getDomainFilteredPapers() {
    const { selectedDomains } = getSets();
    if (selectedDomains.size === 0) return allPapers;
    return allPapers.filter((paper) => (paper.domains || []).some((id) => selectedDomains.has(id)));
  }

  function getVisiblePapers() {
    const { readSet, starSet } = getSets();
    const domainPapers = getDomainFilteredPapers();
    if (currentStatusFilter === "unread") {
      return domainPapers.filter((paper) => !readSet.has(paper.paper_id));
    }
    if (currentStatusFilter === "starred") {
      return domainPapers.filter((paper) => starSet.has(paper.paper_id));
    }
    return domainPapers;
  }

  function syncCardEntry(entry) {
    syncCardTriageControls(entry, currentReaderState, { markBasketClass: true });
  }

  function syncMorningBriefProgress() {
    const { readSet } = getSets();
    const totalCount = allPapers.length;
    const readCount = allPapers.filter((p) => readSet.has(p.paper_id)).length;
    const unreadCount = Math.max(0, totalCount - readCount);
    const ratio = totalCount > 0 ? readCount / totalCount : 0;
    const pct = Math.round(ratio * 100);

    leadEl.textContent =
      totalCount === 0
        ? "文献库还是空的。在 PaperRadar 仓库提交一个 [Read] Issue，就会出现在这里。"
        : unreadCount === 0
          ? `最新一期 ${latestDate} 收录 ${latestCount} 篇，全部读完了。`
          : `最新一期 ${latestDate} 收录 ${latestCount} 篇，还有 ${unreadCount} 篇未读。`;

    progressTextEl.textContent = `已读 ${readCount} / ${totalCount}（${pct}%）`;
    progressTrackEl.setAttribute("aria-valuemax", String(totalCount));
    progressTrackEl.setAttribute("aria-valuenow", String(readCount));
    progressFillEl.dataset.progress = String(pct);
    progressFillEl.style.setProperty("--brief-progress", String(ratio));
    progressFillEl.style.transform = `scaleX(${ratio})`;

    for (const [paperId, chip] of jumpChipByPaperId.entries()) {
      const isRead = readSet.has(paperId);
      chip.classList.toggle("is-read", isRead);
      chip.dataset.read = String(isRead);
    }
  }

  function syncStatusFilterUi() {
    const { readSet, starSet } = getSets();
    const domainPapers = getDomainFilteredPapers();
    const counts = {
      all: domainPapers.length,
      unread: domainPapers.filter((p) => !readSet.has(p.paper_id)).length,
      starred: domainPapers.filter((p) => starSet.has(p.paper_id)).length,
    };

    for (const opt of STATUS_FILTER_OPTIONS) {
      const btn = statusButtons.get(opt.id);
      const countEl = statusCountEls.get(opt.id);
      const active = currentStatusFilter === opt.id;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
      countEl.textContent = String(counts[opt.id]);
    }
  }

  function syncDomainPillsUi() {
    const { selectedDomains } = getSets();
    clearDomainsBtn.setAttribute("aria-pressed", selectedDomains.size === 0 ? "true" : "false");
    for (const [domainId, btn] of domainPillById.entries()) {
      btn.setAttribute("aria-pressed", selectedDomains.has(domainId) ? "true" : "false");
    }
  }

  function syncSynthesisButtons() {
    const basketIds = getValidBasketIds();
    basketSynthesisBtn.className = basketIds.length > 0 ? "btn btn-active-basket" : "btn";
    basketSynthesisBtn.textContent = `对比篮横向拆表（${basketIds.length} 篇）`;
    if (basketIds.length === 0) {
      basketSynthesisBtn.setAttribute("disabled", "");
    } else {
      basketSynthesisBtn.removeAttribute("disabled");
    }

    const visibleCount = getVisiblePapers().length;
    filteredSynthesisBtn.textContent = `当前筛选横向对比（${visibleCount} 篇）`;
    if (visibleCount === 0) {
      filteredSynthesisBtn.setAttribute("disabled", "");
    } else {
      filteredSynthesisBtn.removeAttribute("disabled");
    }
  }

  function buildEmptyNotice() {
    const { selectedDomains } = getSets();
    const hasDomainFilter = selectedDomains.size > 0;
    const hasStatusFilter = currentStatusFilter !== "all";

    let message = "当前还没有收录文献。";
    if (allPapers.length > 0) {
      if (hasDomainFilter && hasStatusFilter) {
        message =
          currentStatusFilter === "unread"
            ? "当前研究领域下已没有未读文献，可重置筛选查看全部收录。"
            : "当前研究领域下暂无已收藏文献，可重置筛选或收藏感兴趣的论文。";
      } else if (currentStatusFilter === "unread") {
        message = "太棒了，当前没有未读文献，可切换到“全部”回顾已读论文。";
      } else if (currentStatusFilter === "starred") {
        message = "还没有收藏的文献，点击卡片底部的“收藏”按钮即可加入这里。";
      } else if (hasDomainFilter) {
        message = "所选研究领域下暂无匹配的收录文献，可点击“全部领域”重置筛选。";
      }
    }

    const children = [el(doc, "p", { className: "empty-feed-message", textContent: message })];
    if (hasDomainFilter || hasStatusFilter) {
      children.push(
        el(doc, "div", { className: "empty-feed-actions" }, [
          el(doc, "button", {
            type: "button",
            className: "btn",
            dataset: { action: "reset-daily-filters" },
            textContent: "重置全部筛选",
            onClick: () => {
              currentStatusFilter = "all";
              currentPage = 1;
              onChangeDailyStatusFilter?.("all");
              onChangeDailyPage?.(1);
              onPageChanged?.();
              if (getSets().selectedDomains.size > 0) {
                actions.onClearDomains();
              } else {
                syncStatusFilterUi();
                syncSynthesisButtons();
                reconcileStream();
              }
            },
          }),
        ])
      );
    }

    return el(
      doc,
      "div",
      {
        className: "empty-feed-notice",
        dataset: { role: "empty-feed" },
      },
      children
    );
  }

  function goToPage(nextPage, { direction = 0, scroll = true } = {}) {
    const totalPages = currentPagination?.totalPages || 1;
    const clamped = Math.max(1, Math.min(totalPages, Number.parseInt(String(nextPage ?? 1), 10) || 1));
    if (clamped === currentPage) return false;
    const resolvedDirection = direction !== 0 ? direction : clamped > currentPage ? 1 : -1;
    currentPage = clamped;
    onChangeDailyPage?.(currentPage);
    onPageChanged?.();
    reconcileStream({ animateDirection: resolvedDirection, scrollToTop: scroll });
    return true;
  }

  function handlePageSizeChange(nextSize) {
    const normalizedNext = normalizePageSize(nextSize, LIST_PAGE_SIZES, DEFAULT_LIST_PAGE_SIZE);
    const oldSize = getCurrentPageSize();
    if (normalizedNext === oldSize) return;
    const remapped = remapPageForSizeChange({
      currentPage,
      oldPageSize: oldSize,
      newPageSize: normalizedNext,
      totalItems: currentPagination.totalItems,
    });
    currentPage = remapped;
    onChangeDailyPage?.(currentPage);
    onPageChanged?.();
    if (typeof actions.onSetListPageSize === "function") {
      actions.onSetListPageSize(normalizedNext);
    } else {
      currentReaderState = { ...currentReaderState, listPageSize: normalizedNext };
      reconcileStream({ animateDirection: 0, scrollToTop: true });
    }
  }

  function handleJumpChipClick(paperId) {
    const visiblePapers = getVisiblePapers();
    const targetPage = findPageForItemId(visiblePapers, paperId, {
      pageSize: getCurrentPageSize(),
    });
    if (targetPage > 0 && targetPage !== currentPage) {
      const direction = targetPage > currentPage ? 1 : -1;
      goToPage(targetPage, { direction, scroll: false });
      const entry = cardEntryByPaperId.get(paperId);
      if (entry?.cardEl) {
        highlightCard(entry.cardEl);
        try {
          entry.cardEl.scrollIntoView?.({
            behavior: prefersReducedMotion(getHostWindow()) ? "auto" : "smooth",
            block: "center",
          });
        } catch {
          // Ignore scroll errors in headless environments
        }
      }
      return;
    }
    actions.onOpenPaper?.(paperId);
  }

  function syncDailyPaginationBars(pagination) {
    syncPaginationBars({
      doc,
      topHost: topPaginationHost,
      bottomHost: bottomPaginationHost,
      pagination,
      scope: "daily",
      unitLabel: "篇",
      pageSizeOptions: LIST_PAGE_SIZES,
      topAriaLabel: "晨读刊流顶部分页",
      bottomAriaLabel: "晨读刊流底部分页",
      onPageChange: (nextPage, { direction }) => goToPage(nextPage, { direction, scroll: true }),
      onPageSizeChange: handlePageSizeChange,
    });
  }

  function reconcileStream({ animateDirection = null, scrollToTop = false } = {}) {
    const visiblePapers = getVisiblePapers();
    const pageSize = getCurrentPageSize();
    const pagination = computePagination(visiblePapers, {
      page: currentPage,
      pageSize,
    });

    if (pagination.currentPage !== currentPage) {
      currentPage = pagination.currentPage;
      onChangeDailyPage?.(currentPage);
      onPageChanged?.();
    }
    currentPagination = pagination;

    let continuedDateKey = "";
    if (pagination.startIndex > 0 && pagination.pageItems.length > 0) {
      const prevDateKey = getPaperDateGroupKey(visiblePapers[pagination.startIndex - 1]);
      const firstDateKey = getPaperDateGroupKey(pagination.pageItems[0]);
      if (prevDateKey && prevDateKey === firstDateKey) {
        continuedDateKey = firstDateKey;
      }
    }

    const totalCountByDateKey = new Map();
    for (const paper of visiblePapers) {
      const dateKey = getPaperDateGroupKey(paper);
      totalCountByDateKey.set(dateKey, (totalCountByDateKey.get(dateKey) || 0) + 1);
    }

    const grouped = groupPapersByDate(pagination.pageItems);
    const streamSignature =
      grouped.length === 0
        ? `empty:${currentStatusFilter}:${Array.from(getSets().selectedDomains).sort().join(",")}`
        : `cont:${continuedDateKey}|${grouped
            .map(
              ([dateKey, list]) =>
                `${dateKey}:${totalCountByDateKey.get(dateKey) || list.length}:${list
                  .map((p) => p.paper_id)
                  .join(",")}`
            )
            .join("|")}`;
    const paginationSignature = `${pagination.currentPage}:${pagination.totalPages}:${pagination.totalItems}:${pagination.pageSize}`;

    const streamChanged = streamSignature !== lastStreamSignature;
    if (streamChanged) {
      lastStreamSignature = streamSignature;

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

      if (grouped.length === 0) {
        stream.replaceChildren(buildEmptyNotice());
      } else {
        const groupNodes = grouped.map(([dateKey, papers], groupIndex) => {
          const isContinued = groupIndex === 0 && continuedDateKey === dateKey;
          const totalForDate = totalCountByDateKey.get(dateKey) || papers.length;
          const countText =
            papers.length < totalForDate
              ? `本页 ${papers.length} / 共 ${totalForDate} 篇`
              : `本期 ${papers.length} 篇`;

          const railChildren = [
            el(doc, "h2", { className: "daily-date-heading", textContent: dateKey }),
            isContinued
              ? el(doc, "span", {
                  className: "daily-date-continued-badge",
                  "aria-label": "接续上一页同一收录日期",
                  dataset: { role: "date-continued-badge" },
                  textContent: "续",
                })
              : null,
            el(doc, "p", { className: "daily-date-count", textContent: countText }),
          ];

          const dateRail = el(doc, "aside", { className: "daily-date-rail" }, railChildren);
          const cardsCol = el(
            doc,
            "div",
            { className: "daily-cards-column" },
            papers.map((paper) => getOrBuildCardEntry(paper).cardEl)
          );
          return el(
            doc,
            "div",
            {
              className: "daily-group",
              dataset: { role: "daily-group", date: dateKey },
            },
            [dateRail, cardsCol]
          );
        });

        stream.replaceChildren(...groupNodes);
      }
    }

    if (paginationSignature !== lastPaginationSignature) {
      lastPaginationSignature = paginationSignature;
      syncDailyPaginationBars(pagination);
    }

    if (scrollToTop) {
      scrollContainerToTop(topPaginationHost, { win: getHostWindow() });
    }
    if (animateDirection !== null && streamChanged) {
      if (pageTransitionHandle) {
        motionScope.cancel(pageTransitionHandle);
      }
      pageTransitionHandle = motionScope.track(
        animatePageTransition(stream, {
          direction: animateDirection,
          win: getHostWindow(),
        })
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

  // Initial sync (builds ONLY the current page's cards lazily inside reconcileStream)
  syncMorningBriefProgress();
  syncDomainPillsUi();
  syncStatusFilterUi();
  syncSynthesisButtons();
  reconcileStream();

  // In-place state synchronization hook registered with stable shell
  registerStateSync?.((nextState, { changeType = "bulk", paperId = "" } = {}) => {
    currentReaderState = nextState || {};

    if (changeType === "domain") {
      currentPage = 1;
      onChangeDailyPage?.(1);
      onPageChanged?.();
      syncDomainPillsUi();
      syncStatusFilterUi();
      syncSynthesisButtons();
      reconcileStream();
      return true;
    }

    if (changeType === "pageSize") {
      reconcileStream({ animateDirection: 0, scrollToTop: true });
      return true;
    }

    if (paperId && cardEntryByPaperId.has(paperId)) {
      const entry = cardEntryByPaperId.get(paperId);
      syncCardEntry(entry);
      if (mountedPaperIds.has(paperId)) {
        triggerCardTriagePop(entry, changeType, { motionScope });
      }
    } else {
      for (const pid of mountedPaperIds) {
        const entry = cardEntryByPaperId.get(pid);
        if (entry) syncCardEntry(entry);
      }
      syncDomainPillsUi();
    }

    if (changeType === "read" || changeType === "bulk") {
      syncMorningBriefProgress();
    }
    syncStatusFilterUi();
    syncSynthesisButtons();
    reconcileStream();
    return true;
  });

  if (justUnlocked) {
    const runUnlockReveal = () => {
      const visibleCards = (currentPagination.pageItems || [])
        .slice(0, 6)
        .map((paper) => cardEntryByPaperId.get(paper.paper_id)?.cardEl)
        .filter(Boolean);
      motionScope.track(
        animateStagger(
          [morningBriefEl, ...visibleCards],
          { opacity: [0, 1], transform: ["translateY(10px)", "translateY(0px)"] },
          { stepMs: 36, maxStaggerItems: 7, duration: 260 }
        )
      );
    };
    if (typeof registerMount === "function") {
      registerMount(runUnlockReveal);
    } else {
      runUnlockReveal();
    }
  }

  return el(doc, "main", { className: "daily-view-root" }, [
    morningBriefEl,
    filterTray,
    topPaginationHost,
    stream,
    bottomPaginationHost,
  ]);
}
