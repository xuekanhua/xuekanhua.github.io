import { el } from "../dom.js";
import { formatStars } from "../shared.js";

function groupPapersByDate(papers) {
  const groups = new Map();
  const sorted = [...papers].sort((a, b) => {
    const dateCmp = String(b.ingested_date || "").localeCompare(String(a.ingested_date || ""));
    if (dateCmp !== 0) return dateCmp;
    return (Number(b.source_issue_number) || 0) - (Number(a.source_issue_number) || 0);
  });

  for (const paper of sorted) {
    const dateKey = paper.ingested_date || "未知日期";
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

function renderGreeting(doc, papers, readSet) {
  const latestDate = papers.reduce(
    (max, p) => (String(p.ingested_date || "") > max ? String(p.ingested_date || "") : max),
    ""
  );
  const latestCount = papers.filter((p) => p.ingested_date === latestDate).length;
  const unreadCount = papers.filter((p) => !readSet.has(p.paper_id)).length;
  const lead =
    papers.length === 0
      ? "文献库还是空的。在 PaperRadar 仓库提交一个 [Read] Issue，就会出现在这里。"
      : unreadCount === 0
        ? `最新一期 ${latestDate} 收录 ${latestCount} 篇，全部读完了。`
        : `最新一期 ${latestDate} 收录 ${latestCount} 篇，还有 ${unreadCount} 篇未读。`;

  return el(doc, "header", { className: "daily-greeting" }, [
    el(doc, "h2", { className: "daily-greeting-title" }, [
      el(doc, "span", { className: "brand-mark", "aria-hidden": "true", textContent: "✻" }),
      `${greetingFor(new Date())}，今天读哪篇？`,
    ]),
    el(doc, "p", { className: "daily-greeting-lead", textContent: lead }),
  ]);
}

export function renderDailyFeedView({ doc, payload, readerState, actions }) {
  const domains = payload.domains || [];
  const domainNameById = new Map(domains.map((d) => [d.id, d.name]));

  const selectedSet = new Set(readerState.selectedDomains || []);
  const readSet = new Set(readerState.readPaperIds || []);
  const starSet = new Set(readerState.starredPaperIds || []);
  const basketSet = new Set(readerState.contrastBasketIds || []);

  const allPapers = payload.papers || [];
  const knownPaperIdSet = new Set(allPapers.map((p) => p.paper_id));
  const basketPaperIds = (readerState.contrastBasketIds || []).filter((id) =>
    knownPaperIdSet.has(id)
  );
  const filteredPapers =
    selectedSet.size === 0
      ? allPapers
      : allPapers.filter((paper) => (paper.domains || []).some((id) => selectedSet.has(id)));
  const filteredPaperIds = filteredPapers.map((paper) => paper.paper_id);

  const synthesisShortcuts = el(doc, "div", { className: "daily-synthesis-actions" }, [
    el(doc, "button", {
      type: "button",
      className: basketPaperIds.length > 0 ? "btn btn-active-basket" : "btn",
      disabled: basketPaperIds.length === 0 ? true : undefined,
      dataset: { action: "synthesize-basket-from-daily" },
      textContent: `对比篮横向拆表（${basketPaperIds.length} 篇）`,
      onClick: () => actions.onOpenSynthesis?.(basketPaperIds),
    }),
    el(doc, "button", {
      type: "button",
      className: "btn",
      disabled: filteredPaperIds.length === 0 ? true : undefined,
      dataset: { action: "synthesize-filtered-daily" },
      textContent: `当前筛选横向对比（${filteredPaperIds.length} 篇）`,
      onClick: () => actions.onOpenSynthesis?.(filteredPaperIds),
    }),
  ]);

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
      el(doc, "button", {
        type: "button",
        className: "domain-pill",
        "aria-pressed": selectedSet.size === 0 ? "true" : "false",
        dataset: { action: "clear-domains" },
        textContent: "全部领域",
        onClick: () => actions.onClearDomains(),
      }),
      ...domains.map((domain) =>
        el(doc, "button", {
          type: "button",
          className: "domain-pill",
          "aria-pressed": selectedSet.has(domain.id) ? "true" : "false",
          dataset: { action: "toggle-domain", domainId: domain.id },
          textContent: domain.name,
          onClick: () => actions.onToggleDomain(domain.id),
        })
      ),
      synthesisShortcuts,
    ]
  );

  const grouped = groupPapersByDate(filteredPapers);
  const stream = el(doc, "section", {
    className: "daily-stream",
    dataset: { role: "daily-feed" },
  });

  if (grouped.length === 0) {
    stream.appendChild(
      el(doc, "p", {
        className: "empty-feed-notice",
        dataset: { role: "empty-feed" },
        textContent:
          selectedSet.size > 0
            ? "所选研究领域下暂无匹配的收录文献，可点击“全部领域”重置筛选。"
            : "当前还没有收录文献。",
      })
    );
  } else {
    for (const [dateKey, papers] of grouped) {
      const dateRail = el(doc, "aside", { className: "daily-date-rail" }, [
        el(doc, "h2", { className: "daily-date-heading", textContent: dateKey }),
        el(doc, "p", { className: "daily-date-count", textContent: `本期 ${papers.length} 篇` }),
      ]);

      const cardsCol = el(doc, "div", { className: "daily-cards-column" });
      for (const paper of papers) {
        const isRead = readSet.has(paper.paper_id);
        const isStarred = starSet.has(paper.paper_id);
        const inBasket = basketSet.has(paper.paper_id);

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

        const triageActions = el(doc, "div", { className: "paper-actions" }, [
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
        ]);

        const card = el(
          doc,
          "article",
          {
            className: isRead ? "paper-sheet is-read" : "paper-sheet",
            dataset: { role: "paper-card", paperId: paper.paper_id },
          },
          [
            el(doc, "div", { className: "paper-sheet-top" }, [
              el(doc, "div", { className: "paper-domains" }, domainBadges),
              el(doc, "span", {
                className: "paper-stars",
                title: `精读推荐度 ${paper.recommendation_stars}/5`,
                textContent: formatStars(paper.recommendation_stars),
              }),
            ]),
            el(doc, "h3", { className: "paper-title-zh" }, [
              el(doc, "a", {
                className: "paper-title-link",
                href: `#/paper/${encodeURIComponent(paper.paper_id)}`,
                textContent: paper.title_zh,
                onClick: (evt) => {
                  evt.preventDefault();
                  actions.onOpenPaper?.(paper.paper_id);
                },
              }),
            ]),
            paper.title_en
              ? el(doc, "p", { className: "paper-title-en", textContent: paper.title_en })
              : null,
            el(doc, "div", { className: "paper-meta-strip" }, metaItems),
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
            el(doc, "footer", { className: "paper-sheet-footer" }, [
              el(doc, "div", { className: "paper-links" }, links),
              triageActions,
            ]),
          ]
        );

        cardsCol.appendChild(card);
      }

      stream.appendChild(
        el(
          doc,
          "div",
          {
            className: "daily-group",
            dataset: { role: "daily-group", date: dateKey },
          },
          [dateRail, cardsCol]
        )
      );
    }
  }

  return el(doc, "main", { className: "daily-view-root" }, [
    renderGreeting(doc, allPapers, readSet),
    filterTray,
    stream,
  ]);
}
