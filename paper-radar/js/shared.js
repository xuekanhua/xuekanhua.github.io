import { el } from "./dom.js";
import { animateElement, animateExit, animatePop } from "./motion.js";
import { renderInlineRichText } from "./renderers.js";

export const HIGH_DELTA_VERDICTS = ["mechanism-first", "cross-domain-transfer"];

export function formatStars(count) {
  const stars = Math.max(1, Math.min(5, Number(count) || 3));
  return "★".repeat(stars) + "☆".repeat(5 - stars);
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

export function renderSimilarNeighborsPanel({
  doc,
  neighbors,
  verdictNameById,
  renderPrimaryAction,
  onOpenPaper,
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
    const paperHref = `#/paper/${encodeURIComponent(neighbor.paper_id)}`;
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
