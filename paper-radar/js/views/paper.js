import { el } from "../dom.js";
import {
  animatePop,
  bindScrollProgress,
  createMotionScope,
  prefersReducedMotion,
} from "../motion.js";
import { renderInlineRichText, renderMathElement, renderMermaidDiagram } from "../renderers.js";
import {
  buildPublicationTierNameMap,
  createNeighborsDrawerControl,
  formatStars,
  getPaperTriageState,
  normalizeAllInnovations,
  normalizeTargetKey,
  renderPublicationTierGroup,
  syncPaperTriageButtons,
  verdictSealClass,
} from "../shared.js";

const RETURN_ORIGIN_META = Object.freeze({
  daily: Object.freeze({
    fullLabel: "返回晨读刊流",
    compactLabel: "返回晨读",
    missingTargetName: "晨读刊流",
  }),
  deck: Object.freeze({
    fullLabel: "返回文献速览墙",
    compactLabel: "返回速览墙",
    missingTargetName: "文献速览墙",
  }),
  innovations: Object.freeze({
    fullLabel: "返回原子创新点检索",
    compactLabel: "返回创新点",
    missingTargetName: "原子创新点检索",
  }),
  insights: Object.freeze({
    fullLabel: "返回规律洞察与对比",
    compactLabel: "返回洞察",
    missingTargetName: "规律洞察与对比",
  }),
});

function resolvePaperWindow(doc) {
  return doc?.defaultView || (typeof window !== "undefined" ? window : null);
}

export function renderPaperReportView({
  doc,
  payload,
  paperId,
  readerState,
  returnOrigin = "daily",
  actions,
  registerCleanup = null,
  registerStateSync = null,
}) {
  const normalizedReturnOrigin = Object.prototype.hasOwnProperty.call(
    RETURN_ORIGIN_META,
    returnOrigin
  )
    ? returnOrigin
    : "daily";
  const returnMeta = RETURN_ORIGIN_META[normalizedReturnOrigin];
  const backFullLabel = returnMeta.fullLabel;
  const backCompactLabel = returnMeta.compactLabel;
  const handleBack = () => {
    if (typeof actions?.onBackFromPaper === "function") {
      actions.onBackFromPaper();
    } else {
      actions?.onBackToDaily?.();
    }
  };

  const allPapers = payload.papers || [];
  const paper = allPapers.find((item) => item.paper_id === paperId);

  if (!paper) {
    return el(
      doc,
      "main",
      { className: "paper-report-missing", dataset: { role: "paper-not-found" } },
      [
        el(doc, "h2", { className: "missing-heading", textContent: "未找到该文献的构思脉络报告" }),
        el(doc, "p", {
          className: "missing-copy",
          textContent: `该文献标识可能已被合并或尚未同步至当前密文包，请返回${returnMeta.missingTargetName}重新选择。`,
        }),
        el(doc, "button", {
          type: "button",
          className: "btn btn-primary",
          dataset: { action: "back-to-daily", returnOrigin: normalizedReturnOrigin },
          textContent: backFullLabel,
          onClick: () => handleBack(),
        }),
      ]
    );
  }

  const domainNameById = new Map((payload.domains || []).map((d) => [d.id, d.name]));
  const publicationTierNameById = buildPublicationTierNameMap(payload);
  const bottleneckNameById = new Map((payload.bottlenecks || []).map((b) => [b.id, b.name]));
  const mechanismNameById = new Map((payload.mechanisms || []).map((m) => [m.id, m.name]));
  const verdictNameById = new Map(
    (payload.substantive_delta_verdicts || []).map((v) => [v.id, v.name])
  );

  const initialTriage = getPaperTriageState(readerState, paper.paper_id);

  // Build reverse lineage index: targetKey -> other library papers attacking the same Prior Target
  const peersByTargetKey = new Map();
  for (const target of paper.prior_targets || []) {
    const key = normalizeTargetKey(target);
    if (!key) continue;
    const peers = allPapers.filter(
      (candidate) =>
        candidate.paper_id !== paper.paper_id &&
        (candidate.prior_targets || []).some((candTarget) => normalizeTargetKey(candTarget) === key)
    );
    peersByTargetKey.set(key, peers);
  }

  const win = resolvePaperWindow(doc);
  const motionScope = createMotionScope();

  // Top reading progress hairline (GPU scaleX)
  const progressBar = el(doc, "div", {
    className: "reader-progress-bar",
    dataset: { role: "reading-progress-bar", progress: "0" },
  });
  progressBar.style.transform = "scaleX(0)";

  const progressTrack = el(
    doc,
    "div",
    {
      className: "reader-progress-track",
      "aria-hidden": "true",
      dataset: { role: "reading-progress" },
    },
    [progressBar]
  );

  function buildTriageButtons({ compact = false } = {}) {
    const readBtn = el(doc, "button", {
      type: "button",
      className: "btn",
      dataset: { action: "toggle-read", paperId: paper.paper_id },
      onClick: () => actions.onToggleRead(paper.paper_id),
    });
    const starBtn = el(doc, "button", {
      type: "button",
      className: "btn",
      dataset: { action: "toggle-star", paperId: paper.paper_id },
      onClick: () => actions.onToggleStar(paper.paper_id),
    });
    const basketBtn = el(doc, "button", {
      type: "button",
      className: "btn",
      dataset: { action: "toggle-basket", paperId: paper.paper_id },
      onClick: () => actions.onToggleBasket(paper.paper_id),
    });
    const group = { readBtn, starBtn, basketBtn, compact };
    syncPaperTriageButtons(group, initialTriage, { compact });
    return group;
  }

  const mainTriage = buildTriageButtons({ compact: false });
  const stickyTriage = buildTriageButtons({ compact: true });
  const triageGroups = [mainTriage, stickyTriage];

  function syncTriageButtons(nextReaderState, changeType = "bulk") {
    const nextTriage = getPaperTriageState(nextReaderState, paper.paper_id);

    for (const group of triageGroups) {
      syncPaperTriageButtons(group, nextTriage, { compact: group.compact });

      if (changeType === "read") {
        motionScope.track(animatePop(group.readBtn, { scale: 1.08, win }));
      } else if (changeType === "star") {
        motionScope.track(animatePop(group.starBtn, { scale: 1.08, win }));
      } else if (changeType === "basket") {
        motionScope.track(animatePop(group.basketBtn, { scale: 1.08, win }));
      }
    }
  }

  registerStateSync?.((nextState, meta = {}) => {
    const targetId = meta.paperId || paper.paper_id;
    if (targetId && targetId !== paper.paper_id && meta.changeType !== "bulk") {
      return true;
    }
    syncTriageButtons(nextState, meta.changeType || "bulk");
    return true;
  });

  // Top utility bar
  const topToolbarRight = [mainTriage.readBtn, mainTriage.starBtn, mainTriage.basketBtn];

  if (paper.source_issue_url) {
    topToolbarRight.push(
      el(doc, "a", {
        className: "btn btn-primary",
        href: paper.source_issue_url,
        target: "_blank",
        rel: "noopener noreferrer",
        dataset: { role: "write-note-link" },
        textContent: "前往收录工单写批注",
      })
    );
  }

  const utilityBar = el(doc, "nav", { className: "reader-utility-bar", "aria-label": "单篇报告操作栏" }, [
    el(doc, "button", {
      type: "button",
      className: "btn",
      dataset: { action: "back-to-daily", returnOrigin: normalizedReturnOrigin },
      textContent: backFullLabel,
      onClick: () => handleBack(),
    }),
    el(doc, "div", { className: "reader-utility-actions" }, topToolbarRight),
  ]);

  // Sticky contextual header bar (appears once main paper hero scrolls out of viewport)
  const stickyPaperBar = el(
    doc,
    "div",
    {
      className: "sticky-paper-bar",
      "aria-label": "吸顶精读上下文顶栏",
      "aria-hidden": "true",
      dataset: { role: "sticky-paper-bar", visible: "false", paperId: paper.paper_id },
    },
    [
      el(doc, "div", { className: "sticky-paper-bar-left" }, [
        el(doc, "button", {
          type: "button",
          className: "btn sticky-back-btn",
          dataset: { action: "back-to-daily", returnOrigin: normalizedReturnOrigin },
          textContent: backCompactLabel,
          onClick: () => handleBack(),
        }),
        el(
          doc,
          "span",
          {
            className: "sticky-paper-title",
            title: paper.title_zh || "",
            dataset: { role: "sticky-paper-title" },
          },
          renderInlineRichText(doc, paper.title_zh || paper.title_en || paper.paper_id)
        ),
      ]),
      el(doc, "div", { className: "sticky-paper-bar-actions" }, [
        stickyTriage.readBtn,
        stickyTriage.starBtn,
        stickyTriage.basketBtn,
      ]),
    ]
  );

  const stickyBarAnchor = el(doc, "div", { className: "sticky-paper-bar-anchor" }, [stickyPaperBar]);

  // Sticky right section coordinate & lineage index rail
  const tocSpecs = [
    { id: "snapshot", href: "#sec-snapshot", label: "1. 晨读快照卡" },
    { id: "lineage", href: "#sec-lineage", label: "2. 痛点溯源与构思跳板" },
    {
      id: "innovations",
      href: "#sec-innovations",
      label: `3. 原子创新点 (${(paper.atomic_innovations || []).length})`,
    },
    { id: "method", href: "#sec-method", label: "4. 方法主干与核心公式" },
    {
      id: "evidence",
      href: "#sec-evidence",
      label: `5. 实验与消融证据 (${(paper.evidence_items || []).length})`,
    },
    { id: "critique", href: "#sec-critique", label: "6. 审稿挑刺与永久批注" },
  ];

  const sectionElementById = new Map();
  const tocLinkBySectionId = new Map();
  let activeSectionId = "snapshot";

  function setActiveSection(nextSectionId) {
    if (!nextSectionId || !tocLinkBySectionId.has(nextSectionId)) return;
    activeSectionId = nextSectionId;
    rail.dataset.activeSection = nextSectionId;
    for (const [secId, linkEl] of tocLinkBySectionId.entries()) {
      const isActive = secId === nextSectionId;
      linkEl.classList.toggle("is-active", isActive);
      if (isActive) {
        linkEl.setAttribute("aria-current", "location");
      } else {
        linkEl.removeAttribute("aria-current");
      }
    }
  }

  const tocItems = tocSpecs.map(({ id, href, label }) => {
    const isInitialActive = id === activeSectionId;
    const linkEl = el(
      doc,
      "a",
      {
        className: isInitialActive ? "reader-toc-link is-active" : "reader-toc-link",
        href,
        "aria-current": isInitialActive ? "location" : undefined,
        dataset: { role: "toc-link", targetSection: id },
        onClick: (evt) => {
          evt.preventDefault();
          setActiveSection(id);
          const targetSection = sectionElementById.get(id);
          targetSection?.scrollIntoView?.({
            behavior: prefersReducedMotion(win) ? "auto" : "smooth",
            block: "start",
          });
        },
      },
      [
        el(doc, "span", { className: "reader-toc-dot", "aria-hidden": "true" }),
        el(doc, "span", { className: "reader-toc-label", textContent: label }),
      ]
    );
    tocLinkBySectionId.set(id, linkEl);
    return el(doc, "li", { className: "reader-toc-item" }, [linkEl]);
  });

  const railChildren = [
    el(doc, "p", { className: "reader-rail-heading", textContent: "构思脉络导览" }),
    el(doc, "ol", { className: "reader-toc-list" }, tocItems),
  ];

  const rail = el(
    doc,
    "aside",
    {
      className: "reader-rail",
      dataset: { role: "paper-toc-rail", activeSection: activeSectionId },
    },
    railChildren
  );

  // Section 1: 晨读快照卡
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
    paper.ingested_date ? `收录于 ${paper.ingested_date}` : "",
  ]
    .filter(Boolean)
    .map((text) => el(doc, "span", { className: "paper-meta-item", textContent: text }));

  const tierGroup = renderPublicationTierGroup(doc, paper, publicationTierNameById);
  const metaStripChildren = tierGroup ? [...metaItems, tierGroup] : metaItems;

  const externalResourceLinks = [];
  if (paper.source_url) {
    externalResourceLinks.push(
      el(doc, "a", {
        className: "ext-link",
        href: paper.source_url,
        target: "_blank",
        rel: "noopener noreferrer",
        textContent: "阅读原文预印本",
      })
    );
  }
  if (paper.code_url) {
    externalResourceLinks.push(
      el(doc, "a", {
        className: "ext-link",
        href: paper.code_url,
        target: "_blank",
        rel: "noopener noreferrer",
        textContent: "访问开源代码仓",
      })
    );
  }

  const versionHistory = Array.isArray(paper.version_history) ? paper.version_history : [];
  const versionHistoryBlock =
    versionHistory.length > 0
      ? el(
          doc,
          "div",
          { className: "reading-focus-ledger version-history-ledger", dataset: { role: "version-history" } },
          [
            el(doc, "h3", {
              className: "critique-subheading",
              textContent: "版本演进与就地增量刷新记录",
            }),
            el(
              doc,
              "ul",
              { className: "critique-list" },
              versionHistory.map((rev) => {
                const stamp = rev.refreshed_date ? `[${rev.refreshed_date}] ` : "";
                const transition =
                  rev.previous_version &&
                  rev.current_version &&
                  rev.previous_version !== rev.current_version
                    ? `(${rev.previous_version} -> ${rev.current_version}) `
                    : "";
                return el(
                  doc,
                  "li",
                  {
                    dataset: { role: "version-history-item" },
                  },
                  [`${stamp}${transition}`, ...renderInlineRichText(doc, rev.change_summary || "")]
                );
              })
            ),
          ]
        )
      : null;

  const heroHeader = el(
    doc,
    "header",
    {
      className: "reader-hero-head",
      dataset: { role: "paper-hero" },
    },
    [
      el(doc, "div", { className: "paper-sheet-top" }, [
        el(doc, "div", { className: "paper-domains" }, domainBadges),
        el(doc, "span", {
          className: "paper-stars",
          title: `精读推荐度 ${paper.recommendation_stars}/5`,
          textContent: `${formatStars(paper.recommendation_stars)} ${paper.recommendation_stars}/5`,
        }),
      ]),
      el(doc, "h1", { className: "reader-title-zh" }, renderInlineRichText(doc, paper.title_zh)),
      paper.title_en
        ? el(doc, "p", { className: "reader-title-en" }, renderInlineRichText(doc, paper.title_en))
        : null,
    ]
  );

  const section1 = el(
    doc,
    "section",
    {
      id: "sec-snapshot",
      className: "folio-section folio-hero",
      dataset: { reportSection: "snapshot" },
    },
    [
      heroHeader,
      el(doc, "div", { className: "paper-meta-strip" }, metaStripChildren),
      externalResourceLinks.length > 0
        ? el(doc, "div", { className: "reader-resource-row" }, externalResourceLinks)
        : null,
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
      versionHistoryBlock,
    ]
  );

  // Section 2: 痛点溯源与构思跳板 (Prior-Target Attack & Reverse Lineage Ledger + Narrative + Reading Focus Q&A)
  const priorTargetRows = (paper.prior_targets || []).map((target) => {
    const key = normalizeTargetKey(target);
    const peers = peersByTargetKey.get(key) || [];

    const peerBlock =
      peers.length > 0
        ? el(doc, "div", { className: "reverse-lineage-strip" }, [
            el(doc, "span", {
              className: "reverse-lineage-label",
              textContent: "同靶子库内反向演进串联：",
            }),
            ...peers.map((peer) =>
              el(
                doc,
                "button",
                {
                  type: "button",
                  className: "reverse-lineage-btn",
                  dataset: {
                    role: "reverse-lineage-link",
                    paperId: peer.paper_id,
                    targetId: key,
                  },
                  onClick: () => actions.onOpenPaper(peer.paper_id),
                },
                [...renderInlineRichText(doc, peer.title_zh), ` (${peer.year || peer.ingested_date})`]
              )
            ),
          ])
        : el(doc, "p", {
            className: "reverse-lineage-empty",
            textContent: "当前已读库内暂只有本文针对该前驱基线发起改进。",
          });

    return el(
      doc,
      "article",
      {
        className: "prior-target-entry",
        dataset: { role: "prior-target", targetId: key },
      },
      [
        el(doc, "div", { className: "prior-target-header" }, [
          el(doc, "strong", { className: "prior-target-name", textContent: target.name }),
          target.year_or_venue
            ? el(doc, "span", {
                className: "prior-target-venue",
                textContent: target.year_or_venue,
              })
            : null,
        ]),
        el(doc, "p", { className: "prior-target-assumption" }, [
          el(doc, "span", { className: "inline-field-lead", textContent: "被挑战的核心旧假设：" }),
          ...renderInlineRichText(doc, target.challenged_assumption || ""),
        ]),
        peerBlock,
      ]
    );
  });

  const readingFocusBox =
    paper.user_note || paper.reading_focus_response
      ? el(doc, "div", { className: "reading-focus-ledger", dataset: { role: "reading-focus" } }, [
          paper.user_note
            ? el(doc, "p", { className: "reading-focus-question" }, [
                el(doc, "strong", { textContent: "投喂阅读关注备注：" }),
                ...renderInlineRichText(doc, paper.user_note),
              ])
            : null,
          paper.reading_focus_response
            ? el(doc, "p", { className: "reading-focus-answer" }, [
                el(doc, "strong", { textContent: "针对性拆解回应：" }),
                ...renderInlineRichText(doc, paper.reading_focus_response),
              ])
            : null,
        ])
      : null;

  const section2 = el(
    doc,
    "section",
    {
      id: "sec-lineage",
      className: "folio-section",
      dataset: { reportSection: "lineage" },
    },
    [
      el(doc, "h2", { className: "folio-section-heading", textContent: "2. 痛点溯源与构思跳板" }),
      priorTargetRows.length > 0
        ? el(doc, "div", { className: "prior-target-ledger" }, priorTargetRows)
        : null,
      paper.lineage_narrative
        ? el(doc, "p", { className: "folio-prose" }, renderInlineRichText(doc, paper.lineage_narrative))
        : null,
      readingFocusBox,
    ]
  );

  // Section 3: 原子创新点卡片组 (2-4 independent triad entries + expandable precomputed Top-5 similar innovations)
  const allLibraryInnovations = normalizeAllInnovations(payload);
  const neighborsByInnovationId = new Map(
    allLibraryInnovations.map((item) => [item.innovation_id, item.similar_innovations || []])
  );

  const innovationSheets = (paper.atomic_innovations || []).map((inn, index) => {
    const resolvedId = inn.innovation_id || `${paper.paper_id}#inn-${index + 1}`;
    const verdictId = inn.substantive_delta_verdict || "";
    const verdictLabel = verdictNameById.get(verdictId) || verdictId || "未标注判别";
    const rawNeighbors =
      neighborsByInnovationId.get(resolvedId) || inn.similar_innovations || [];
    const topNeighbors = rawNeighbors.slice(0, 5);

    const bottleneckChips = (inn.bottleneck_tags || []).map((tid) =>
      el(doc, "span", {
        className: "axis-chip axis-chip-bottleneck",
        dataset: { bottleneckId: tid },
        textContent: `痛点：${bottleneckNameById.get(tid) || tid}`,
      })
    );
    const mechanismChips = (inn.mechanism_tags || []).map((tid) =>
      el(doc, "span", {
        className: "axis-chip axis-chip-mechanism",
        dataset: { mechanismId: tid },
        textContent: `机制：${mechanismNameById.get(tid) || tid}`,
      })
    );

    const { toggleBtn: toggleNeighborsBtn, drawerHost: drawerMountHost } =
      createNeighborsDrawerControl({
        doc,
        win,
        motionScope,
        innovationId: resolvedId,
        neighbors: topNeighbors,
        verdictNameById,
        actionName: "toggle-paper-inn-neighbors",
        hostClassName: "paper-inn-neighbors-host",
        renderPrimaryAction: (neighbor) =>
          el(doc, "a", {
            className: "btn",
            href: `#/innovations?focus=${encodeURIComponent(neighbor.innovation_id)}`,
            dataset: {
              action: "focus-neighbor-innovation",
              targetInnovationId: neighbor.innovation_id,
            },
            textContent: "在创新点检索台聚焦",
            onClick: (evt) => {
              evt.preventDefault();
              actions.onFocusInnovation?.(neighbor.innovation_id);
            },
          }),
        onOpenPaper: (pid) => actions.onOpenPaper?.(pid),
      });

    return el(
      doc,
      "article",
      {
        className: "innovation-sheet",
        dataset: {
          role: "innovation-card",
          innovationId: resolvedId,
          verdict: verdictId,
        },
      },
      [
        el(doc, "header", { className: "innovation-header" }, [
          el(doc, "h3", { className: "innovation-title" }, [
            `3.${index + 1} `,
            ...renderInlineRichText(doc, inn.title || ""),
          ]),
          el(doc, "span", {
            className: verdictSealClass(verdictId),
            dataset: { role: "verdict-seal" },
            textContent: verdictLabel,
          }),
        ]),
        el(doc, "div", { className: "axis-chip-row" }, [...bottleneckChips, ...mechanismChips]),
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
          el(doc, "strong", { textContent: "防换壳比对判据：" }),
          ...renderInlineRichText(doc, inn.verdict_rationale || ""),
        ]),
        inn.code_anchor
          ? el(doc, "p", { className: "innovation-code-anchor", dataset: { role: "code-anchor" } }, [
              el(doc, "span", { className: "code-anchor-label", textContent: "源码定位锚点：" }),
              el(doc, "code", { textContent: inn.code_anchor }),
            ])
          : null,
        el(doc, "footer", { className: "workbench-innovation-footer" }, [toggleNeighborsBtn]),
        drawerMountHost,
      ]
    );
  });

  const section3 = el(
    doc,
    "section",
    {
      id: "sec-innovations",
      className: "folio-section",
      dataset: { reportSection: "innovations" },
    },
    [
      el(doc, "h2", { className: "folio-section-heading", textContent: "3. 原子创新点拆解" }),
      el(doc, "div", { className: "innovation-stack" }, innovationSheets),
    ]
  );

  // Section 4: 方法主干与核心公式 (Strictly: Mermaid diagram FIRST -> Feynman intuition SECOND -> Core formulas & plain symbol meanings THIRD)
  const backbone = paper.method_backbone || {};
  const formulaBlocks = (backbone.core_formulas || []).map((formula, idx) => {
    const symbolItems = (formula.symbol_explanations || []).map((sym) =>
      el(
        doc,
        "li",
        { className: "symbol-item", dataset: { role: "symbol-explanation" } },
        [
          renderMathElement(doc, sym.symbol || "", { displayMode: false }),
          el(doc, "span", { className: "symbol-meaning" }, [
            "：",
            ...renderInlineRichText(doc, sym.meaning || ""),
          ]),
        ]
      )
    );

    return el(
      doc,
      "div",
      { className: "formula-block", dataset: { role: "core-formula" } },
      [
        el(
          doc,
          "h3",
          { className: "formula-heading" },
          formula.name
            ? [`核心公式 ${idx + 1}：`, ...renderInlineRichText(doc, formula.name)]
            : [`核心公式 ${idx + 1}`]
        ),
        renderMathElement(doc, formula.latex || "", { displayMode: true }),
        el(doc, "ul", { className: "symbol-list" }, symbolItems),
      ]
    );
  });

  const section4 = el(
    doc,
    "section",
    {
      id: "sec-method",
      className: "folio-section",
      dataset: { reportSection: "method" },
    },
    [
      el(doc, "h2", { className: "folio-section-heading", textContent: "4. 方法主干与核心公式" }),
      backbone.mermaid_diagram ? renderMermaidDiagram(doc, backbone.mermaid_diagram) : null,
      backbone.feynman_intuition
        ? el(
            doc,
            "blockquote",
            { className: "feynman-callout", dataset: { role: "feynman-intuition" } },
            [
              el(doc, "strong", { className: "feynman-lead", textContent: "费曼直觉拆解：" }),
              ...renderInlineRichText(doc, backbone.feynman_intuition),
            ]
          )
        : null,
      ...formulaBlocks,
    ]
  );

  // Section 5: 关键实验与消融证据 (Mandatory original Table/Figure/Page provenance)
  const evidenceRows = (paper.evidence_items || []).map((item) =>
    el(doc, "li", { className: "evidence-row", dataset: { role: "evidence-item" } }, [
      el(doc, "p", { className: "evidence-claim" }, renderInlineRichText(doc, item.claim || "")),
      el(doc, "span", {
        className: "provenance-tag",
        dataset: { role: "evidence-provenance" },
        textContent: item.provenance || "",
      }),
    ])
  );

  const section5 = el(
    doc,
    "section",
    {
      id: "sec-evidence",
      className: "folio-section",
      dataset: { reportSection: "evidence" },
    },
    [
      el(doc, "h2", { className: "folio-section-heading", textContent: "5. 关键实验与消融证据" }),
      el(doc, "ul", { className: "evidence-list" }, evidenceRows),
    ]
  );

  // Section 6: 审稿挑刺与可借用灵感 + 永久灵感批注
  const critique = paper.critique_and_transfer || {};
  const renderCritiqueGroup = (heading, items) => {
    if (!Array.isArray(items) || items.length === 0) return null;
    return el(doc, "div", { className: "critique-group" }, [
      el(doc, "h3", { className: "critique-subheading", textContent: heading }),
      el(
        doc,
        "ul",
        { className: "critique-list" },
        items.map((line) => el(doc, "li", {}, renderInlineRichText(doc, line)))
      ),
    ]);
  };

  const permanentNotes = paper.permanent_notes || [];
  const permanentNotesList =
    permanentNotes.length > 0
      ? el(
          doc,
          "ul",
          { className: "permanent-notes-list" },
          permanentNotes.map((note) =>
            el(doc, "li", { className: "permanent-note-item", dataset: { role: "permanent-note" } }, [
              note.created_at
                ? el(doc, "time", {
                    className: "permanent-note-time",
                    textContent: String(note.created_at).slice(0, 16).replace("T", " "),
                  })
                : null,
              el(
                doc,
                "p",
                { className: "permanent-note-body" },
                renderInlineRichText(doc, note.body || "")
              ),
            ])
          )
        )
      : el(doc, "p", {
          className: "permanent-notes-empty",
          textContent: "尚未回流个人灵感批注。点击上方“前往收录工单写批注”在原工单评论区记录想法后，下次同步将永久沉淀于此。",
        });

  const section6 = el(
    doc,
    "section",
    {
      id: "sec-critique",
      className: "folio-section",
      dataset: { reportSection: "critique" },
    },
    [
      el(doc, "h2", { className: "folio-section-heading", textContent: "6. 审稿挑刺与可借用灵感" }),
      renderCritiqueGroup("未明说的隐含假设", critique.hidden_assumptions),
      renderCritiqueGroup("未验证失效边界", critique.untested_boundaries),
      renderCritiqueGroup("跨任务可借用迁移灵感", critique.transfer_inspirations),
      el(doc, "div", { className: "permanent-notes-desk" }, [
        el(doc, "div", { className: "permanent-notes-header" }, [
          el(doc, "h3", { className: "critique-subheading", textContent: "永久灵感批注" }),
          paper.source_issue_url
            ? el(doc, "a", {
                className: "ext-link",
                href: paper.source_issue_url,
                target: "_blank",
                rel: "noopener noreferrer",
                textContent: `在原收录工单 #${paper.source_issue_number} 追加评论`,
              })
            : null,
        ]),
        permanentNotesList,
      ]),
    ]
  );

  const orderedSections = [section1, section2, section3, section4, section5, section6];
  for (const sec of orderedSections) {
    const secId = sec.dataset?.reportSection;
    if (secId) {
      sectionElementById.set(secId, sec);
    }
  }

  const folioMain = el(
    doc,
    "article",
    {
      className: "reader-folio-column",
      dataset: { role: "paper-article", paperId: paper.paper_id },
    },
    orderedSections
  );

  let stickyVisible = false;
  function setStickyVisible(nextVisible) {
    const resolved = Boolean(nextVisible);
    if (resolved === stickyVisible) return;
    stickyVisible = resolved;
    stickyPaperBar.dataset.visible = resolved ? "true" : "false";
    stickyPaperBar.setAttribute("aria-hidden", resolved ? "false" : "true");
    stickyPaperBar.classList.toggle("is-visible", resolved);
  }

  const scrollProgressHandle = motionScope.track(bindScrollProgress(progressBar, { win, doc }));

  const IntersectionObserverCtor =
    (typeof win?.IntersectionObserver === "function" ? win.IntersectionObserver : null) ||
    (typeof globalThis.IntersectionObserver === "function" ? globalThis.IntersectionObserver : null);

  const observers = [];
  let heroObservedByIO = false;
  let sectionsObservedByIO = false;

  if (IntersectionObserverCtor) {
    try {
      const heroObserver = new IntersectionObserverCtor(
        (entries) => {
          for (const entry of entries || []) {
            if (entry?.target !== heroHeader) continue;
            if (entry.isIntersecting) {
              setStickyVisible(false);
            } else {
              const top = entry.boundingClientRect?.top;
              if (typeof top === "number" && top > 0) {
                setStickyVisible(false);
              } else {
                setStickyVisible(true);
              }
            }
          }
        },
        { threshold: 0 }
      );
      heroObserver.observe(heroHeader);
      observers.push(heroObserver);
      heroObservedByIO = true;
    } catch {
      heroObservedByIO = false;
    }

    try {
      const visibleSections = new Map();
      let seenSeq = 0;

      const sectionObserver = new IntersectionObserverCtor(
        (entries) => {
          for (const entry of entries || []) {
            const secId = entry?.target?.dataset?.reportSection;
            if (!secId) continue;
            if (entry.isIntersecting) {
              seenSeq += 1;
              const hasRect = typeof entry.boundingClientRect?.top === "number";
              visibleSections.set(secId, {
                secId,
                ratio: typeof entry.intersectionRatio === "number" ? entry.intersectionRatio : 1,
                top: hasRect ? entry.boundingClientRect.top : 0,
                hasRect,
                seq: seenSeq,
              });
            } else {
              visibleSections.delete(secId);
            }
          }

          if (visibleSections.size === 0) return;

          const ranked = Array.from(visibleSections.values()).sort((a, b) => {
            if (Math.abs(b.ratio - a.ratio) > 0.05) {
              return b.ratio - a.ratio;
            }
            if (a.hasRect && b.hasRect && a.top !== b.top) {
              return Math.abs(a.top - 80) - Math.abs(b.top - 80);
            }
            return b.seq - a.seq;
          });
          if (ranked[0]) {
            setActiveSection(ranked[0].secId);
          }
        },
        {
          rootMargin: "-15% 0px -60% 0px",
          threshold: [0, 0.15, 0.4, 0.75],
        }
      );

      for (const sec of orderedSections) {
        sectionObserver.observe(sec);
      }
      observers.push(sectionObserver);
      sectionsObservedByIO = true;
    } catch {
      sectionsObservedByIO = false;
    }
  }

  function evaluateStickyFromScroll() {
    if (heroObservedByIO) return;
    if (typeof heroHeader.getBoundingClientRect === "function") {
      const rect = heroHeader.getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.bottom !== 0 || rect.top !== 0)) {
        setStickyVisible(rect.bottom <= 12);
        return;
      }
    }
    const scrollTop =
      (typeof win?.scrollY === "number" ? win.scrollY : null) ??
      (typeof doc?.documentElement?.scrollTop === "number" ? doc.documentElement.scrollTop : 0);
    setStickyVisible(scrollTop > 140);
  }

  function evaluateActiveSectionFromScroll() {
    if (sectionsObservedByIO) return;
    let hasGeometry = false;
    let candidateId = null;

    for (const sec of orderedSections) {
      if (typeof sec.getBoundingClientRect !== "function") continue;
      const rect = sec.getBoundingClientRect();
      if (!rect) continue;
      if (rect.height > 0 || rect.top !== 0 || rect.bottom !== 0) {
        hasGeometry = true;
      }
      if (rect.top <= 140) {
        candidateId = sec.dataset?.reportSection || candidateId;
      }
    }

    if (hasGeometry && candidateId) {
      setActiveSection(candidateId);
    }
  }

  const onScrollFallback = () => {
    evaluateStickyFromScroll();
    evaluateActiveSectionFromScroll();
  };

  const needsScrollFallback = !heroObservedByIO || !sectionsObservedByIO;
  const scrollTarget =
    needsScrollFallback
      ? win && typeof win.addEventListener === "function"
        ? win
        : typeof doc?.addEventListener === "function"
          ? doc
          : null
      : null;

  if (scrollTarget) {
    scrollTarget.addEventListener("scroll", onScrollFallback, { passive: true });
    scrollTarget.addEventListener("resize", onScrollFallback, { passive: true });
  }

  registerCleanup?.(() => {
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        // Ignore observer disconnect errors during teardown
      }
    }
    observers.length = 0;
    if (scrollTarget && typeof scrollTarget.removeEventListener === "function") {
      scrollTarget.removeEventListener("scroll", onScrollFallback);
      scrollTarget.removeEventListener("resize", onScrollFallback);
    }
    scrollProgressHandle.cancel();
    motionScope.cancelAll();
  });

  return el(
    doc,
    "main",
    {
      className: "paper-reader-root",
      dataset: { role: "paper-report-view", paperId: paper.paper_id },
    },
    [
      progressTrack,
      utilityBar,
      stickyBarAnchor,
      el(doc, "div", { className: "paper-reader-layout" }, [rail, folioMain]),
    ]
  );
}
