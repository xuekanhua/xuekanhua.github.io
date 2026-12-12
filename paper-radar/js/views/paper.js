import { el } from "../dom.js";
import { renderMathElement, renderMermaidDiagram } from "../renderers.js";
import {
  formatStars,
  normalizeAllInnovations,
  normalizeTargetKey,
  verdictSealClass,
} from "../shared.js";

export function renderPaperReportView({ doc, payload, paperId, readerState, actions }) {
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
          textContent: "该文献标识可能已被合并或尚未同步至当前密文包，请返回晨读刊流重新选择。",
        }),
        el(doc, "button", {
          type: "button",
          className: "btn btn-primary",
          dataset: { action: "back-to-daily" },
          textContent: "返回晨读刊流",
          onClick: () => actions.onBackToDaily(),
        }),
      ]
    );
  }

  const domainNameById = new Map((payload.domains || []).map((d) => [d.id, d.name]));
  const bottleneckNameById = new Map((payload.bottlenecks || []).map((b) => [b.id, b.name]));
  const mechanismNameById = new Map((payload.mechanisms || []).map((m) => [m.id, m.name]));
  const verdictNameById = new Map(
    (payload.substantive_delta_verdicts || []).map((v) => [v.id, v.name])
  );

  const isRead = (readerState.readPaperIds || []).includes(paper.paper_id);
  const isStarred = (readerState.starredPaperIds || []).includes(paper.paper_id);
  const inBasket = (readerState.contrastBasketIds || []).includes(paper.paper_id);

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

  // Top utility bar
  const topToolbarRight = [
    el(doc, "button", {
      type: "button",
      className: isRead ? "btn btn-active-read" : "btn",
      "aria-pressed": isRead ? "true" : "false",
      dataset: { action: "toggle-read", paperId: paper.paper_id },
      textContent: isRead ? "已读" : "标记已读",
      onClick: () => actions.onToggleRead(paper.paper_id),
    }),
    el(doc, "button", {
      type: "button",
      className: isStarred ? "btn btn-active-star" : "btn",
      "aria-pressed": isStarred ? "true" : "false",
      dataset: { action: "toggle-star", paperId: paper.paper_id },
      textContent: isStarred ? "已收藏" : "收藏",
      onClick: () => actions.onToggleStar(paper.paper_id),
    }),
    el(doc, "button", {
      type: "button",
      className: inBasket ? "btn btn-active-basket" : "btn",
      "aria-pressed": inBasket ? "true" : "false",
      dataset: { action: "toggle-basket", paperId: paper.paper_id },
      textContent: inBasket ? "已在对比篮" : "加入对比篮",
      onClick: () => actions.onToggleBasket(paper.paper_id),
    }),
  ];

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
      dataset: { action: "back-to-daily" },
      textContent: "返回晨读刊流",
      onClick: () => actions.onBackToDaily(),
    }),
    el(doc, "div", { className: "reader-utility-actions" }, topToolbarRight),
  ]);

  // Sticky left section coordinate & lineage index rail
  const tocItems = [
    ["#sec-snapshot", "1. 晨读快照卡"],
    ["#sec-lineage", "2. 痛点溯源与构思跳板"],
    ["#sec-innovations", `3. 原子创新点 (${(paper.atomic_innovations || []).length})`],
    ["#sec-method", "4. 方法主干与核心公式"],
    ["#sec-evidence", `5. 实验与消融证据 (${(paper.evidence_items || []).length})`],
    ["#sec-critique", "6. 审稿挑刺与永久批注"],
  ].map(([href, label]) =>
    el(doc, "li", { className: "reader-toc-item" }, [
      el(doc, "a", { className: "reader-toc-link", href, textContent: label }),
    ])
  );

  const railChildren = [
    el(doc, "p", { className: "reader-rail-heading", textContent: "构思脉络导览" }),
    el(doc, "ol", { className: "reader-toc-list" }, tocItems),
  ];

  const rail = el(doc, "aside", { className: "reader-rail" }, railChildren);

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
                return el(doc, "li", {
                  dataset: { role: "version-history-item" },
                  textContent: `${stamp}${transition}${rev.change_summary || ""}`,
                });
              })
            ),
          ]
        )
      : null;

  const section1 = el(
    doc,
    "section",
    {
      id: "sec-snapshot",
      className: "folio-section folio-hero",
      dataset: { reportSection: "snapshot" },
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
      el(doc, "h1", { className: "reader-title-zh", textContent: paper.title_zh }),
      paper.title_en
        ? el(doc, "p", { className: "reader-title-en", textContent: paper.title_en })
        : null,
      el(doc, "div", { className: "paper-meta-strip" }, metaItems),
      externalResourceLinks.length > 0
        ? el(doc, "div", { className: "reader-resource-row" }, externalResourceLinks)
        : null,
      el(doc, "div", { className: "triad-ledger" }, [
        el(doc, "p", { className: "triad-row triad-bottleneck" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【真痛点】" }),
          paper.true_bottleneck || "",
        ]),
        el(doc, "p", { className: "triad-row triad-breakthrough" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【破局眼】" }),
          paper.breakthrough_point || "",
        ]),
        el(doc, "p", { className: "triad-row triad-result" }, [
          el(doc, "span", { className: "triad-tag", textContent: "【硬结果】" }),
          paper.hard_result || "",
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
              el(doc, "button", {
                type: "button",
                className: "reverse-lineage-btn",
                dataset: {
                  role: "reverse-lineage-link",
                  paperId: peer.paper_id,
                  targetId: key,
                },
                textContent: `${peer.title_zh} (${peer.year || peer.ingested_date})`,
                onClick: () => actions.onOpenPaper(peer.paper_id),
              })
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
          target.challenged_assumption || "",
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
                paper.user_note,
              ])
            : null,
          paper.reading_focus_response
            ? el(doc, "p", { className: "reading-focus-answer" }, [
                el(doc, "strong", { textContent: "针对性拆解回应：" }),
                paper.reading_focus_response,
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
        ? el(doc, "p", { className: "folio-prose", textContent: paper.lineage_narrative })
        : null,
      readingFocusBox,
    ]
  );

  // Section 3: 原子创新点卡片组 (2-4 independent triad entries + expandable precomputed Top-5 similar innovations)
  const allLibraryInnovations = normalizeAllInnovations(payload);
  const neighborsByInnovationId = new Map(
    allLibraryInnovations.map((item) => [item.innovation_id, item.similar_innovations || []])
  );

  function renderPaperCardNeighborsDrawer(neighbors) {
    if (!Array.isArray(neighbors) || neighbors.length === 0) {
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
      const nVerdictLabel = verdictNameById.get(nVerdictId) || nVerdictId || "未标注判别";
      const focusHref = `#/innovations?focus=${encodeURIComponent(neighbor.innovation_id)}`;
      const paperHref = `#/paper/${encodeURIComponent(neighbor.paper_id)}`;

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
              el(doc, "a", {
                className: "btn",
                href: focusHref,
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

    let isNeighborsOpen = false;
    const drawerMountHost = el(doc, "div", { className: "paper-inn-neighbors-host" });
    const toggleNeighborsBtn = el(doc, "button", {
      type: "button",
      className: "btn",
      "aria-expanded": "false",
      dataset: {
        action: "toggle-paper-inn-neighbors",
        innovationId: resolvedId,
      },
      textContent: `查看 Top-5 相近原子创新点（${topNeighbors.length}）`,
      onClick: () => {
        isNeighborsOpen = !isNeighborsOpen;
        toggleNeighborsBtn.setAttribute("aria-expanded", isNeighborsOpen ? "true" : "false");
        toggleNeighborsBtn.className = isNeighborsOpen ? "btn btn-active-basket" : "btn";
        toggleNeighborsBtn.textContent = isNeighborsOpen
          ? `收起相近原子创新点（${topNeighbors.length}）`
          : `查看 Top-5 相近原子创新点（${topNeighbors.length}）`;
        if (isNeighborsOpen) {
          drawerMountHost.replaceChildren(renderPaperCardNeighborsDrawer(topNeighbors));
        } else {
          drawerMountHost.replaceChildren();
        }
      },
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
          el(doc, "h3", {
            className: "innovation-title",
            textContent: `3.${index + 1} ${inn.title || ""}`,
          }),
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
          el(doc, "strong", { textContent: "防换壳比对判据：" }),
          inn.verdict_rationale || "",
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
          el(doc, "span", { className: "symbol-meaning", textContent: `：${sym.meaning || ""}` }),
        ]
      )
    );

    return el(
      doc,
      "div",
      { className: "formula-block", dataset: { role: "core-formula" } },
      [
        el(doc, "h3", {
          className: "formula-heading",
          textContent: formula.name ? `核心公式 ${idx + 1}：${formula.name}` : `核心公式 ${idx + 1}`,
        }),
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
              backbone.feynman_intuition,
            ]
          )
        : null,
      ...formulaBlocks,
    ]
  );

  // Section 5: 关键实验与消融证据 (Mandatory original Table/Figure/Page provenance)
  const evidenceRows = (paper.evidence_items || []).map((item) =>
    el(doc, "li", { className: "evidence-row", dataset: { role: "evidence-item" } }, [
      el(doc, "p", { className: "evidence-claim", textContent: item.claim || "" }),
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
        items.map((line) => el(doc, "li", { textContent: line }))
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
              el(doc, "p", { className: "permanent-note-body", textContent: note.body || "" }),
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

  const folioMain = el(doc, "div", { className: "reader-folio-column" }, [
    section1,
    section2,
    section3,
    section4,
    section5,
    section6,
  ]);

  return el(
    doc,
    "main",
    {
      className: "paper-reader-root",
      dataset: { role: "paper-report-view", paperId: paper.paper_id },
    },
    [utilityBar, el(doc, "div", { className: "paper-reader-layout" }, [rail, folioMain])]
  );
}
