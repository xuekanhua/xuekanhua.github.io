import { el } from "./dom.js";

const GREEK_AND_SYMBOLS = {
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\varepsilon": "ε",
  "\\zeta": "ζ",
  "\\eta": "η",
  "\\theta": "θ",
  "\\vartheta": "ϑ",
  "\\kappa": "κ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\nu": "ν",
  "\\xi": "ξ",
  "\\pi": "π",
  "\\rho": "ρ",
  "\\sigma": "σ",
  "\\tau": "τ",
  "\\phi": "φ",
  "\\varphi": "ϕ",
  "\\chi": "χ",
  "\\psi": "ψ",
  "\\omega": "ω",
  "\\Delta": "Δ",
  "\\Gamma": "Γ",
  "\\Lambda": "Λ",
  "\\Omega": "Ω",
  "\\Phi": "Φ",
  "\\Psi": "Ψ",
  "\\Sigma": "Σ",
  "\\Theta": "Θ",
  "\\in": "∈",
  "\\notin": "∉",
  "\\subset": "⊂",
  "\\subseteq": "⊆",
  "\\cup": "∪",
  "\\cap": "∩",
  "\\cdot": "⋅",
  "\\times": "×",
  "\\leq": "≤",
  "\\le": "≤",
  "\\geq": "≥",
  "\\ge": "≥",
  "\\neq": "≠",
  "\\ne": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\infty": "∞",
  "\\partial": "∂",
  "\\nabla": "∇",
  "\\mid": "|",
  "\\|": "‖",
  "||": "‖",
  "\\{": "{",
  "\\}": "}",
  "\\,": " ",
  "\\;": " ",
  "\\quad": "  ",
  "\\qquad": "    ",
  "\\rightarrow": "→",
  "\\leftarrow": "←",
  "\\leftrightarrow": "↔",
  "\\Rightarrow": "⇒",
  "\\to": "→",
  "\\pm": "±",
  "\\cdots": "…",
  "\\ldots": "…",
  "\\dots": "…",
  "\\%": "%",
  "\\$": "$",
  "\\_": "_",
};

const SORTED_GREEK_AND_SYMBOLS = Object.entries(GREEK_AND_SYMBOLS).sort(
  (a, b) => b[0].length - a[0].length
);

function humanizeLatexText(latex) {
  let out = String(latex || "").trim();
  out = out.replace(/\\(?:left|right|big|Big|bigg|Bigg)\b/g, "");
  out = out.replace(/\\mathbb\{I\}/g, "𝕀");
  out = out.replace(/\\mathbb\{R\}/g, "ℝ");
  out = out.replace(/\\mathbb\{E\}/g, "𝔼");
  out = out.replace(/\\(?:mathrm|text|operatorname|mathcal|mathbf)\{([^{}]*)\}/g, "$1");
  out = out.replace(/\\tilde\{([^{}]+)\}/g, "$1̃");
  out = out.replace(/\\hat\{([^{}]+)\}/g, "$1̂");
  out = out.replace(/\\bar\{([^{}]+)\}/g, "$1̄");
  out = out.replace(/\\arg\\min/g, "arg min");
  out = out.replace(/\\arg\\max/g, "arg max");
  out = out.replace(/\\min\b/g, "min");
  out = out.replace(/\\max\b/g, "max");
  out = out.replace(/\\log\b/g, "log");
  out = out.replace(/\\exp\b/g, "exp");
  out = out.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1) / ($2)");

  for (const [cmd, glyph] of SORTED_GREEK_AND_SYMBOLS) {
    out = out.split(cmd).join(glyph);
  }
  return out.replace(/\s+/g, " ").trim();
}

function buildMathTokens(doc, rawLatex) {
  const readable = humanizeLatexText(rawLatex);
  const row = el(doc, "mrow");
  let idx = 0;

  const readGroup = (start) => {
    if (readable[start] === "{") {
      let depth = 0;
      let cursor = start;
      while (cursor < readable.length) {
        if (readable[cursor] === "{") depth += 1;
        else if (readable[cursor] === "}") {
          depth -= 1;
          if (depth === 0) {
            return { text: readable.slice(start + 1, cursor), next: cursor + 1 };
          }
        }
        cursor += 1;
      }
    }
    return { text: readable[start] || "", next: start + 1 };
  };

  while (idx < readable.length) {
    const ch = readable[idx];
    if (ch === " ") {
      idx += 1;
      continue;
    }

    // Read base token
    let baseText = ch;
    let nextIdx = idx + 1;
    if (ch === "{") {
      const grp = readGroup(idx);
      baseText = grp.text;
      nextIdx = grp.next;
    } else if (/[a-zA-Z0-9\u0370-\u03ff\u1d400-\u1d7ff]/.test(ch)) {
      while (nextIdx < readable.length && /[\u0300-\u036f]/.test(readable[nextIdx])) {
        baseText += readable[nextIdx];
        nextIdx += 1;
      }
    }

    const baseTag = /^[0-9]+$/.test(baseText)
      ? "mn"
      : /^[=+\-*/<>|‖()[\]{},]+$/.test(baseText)
        ? "mo"
        : "mi";
    let node = el(doc, baseTag, { textContent: baseText });

    // Attach optional subscript / superscript
    if (readable[nextIdx] === "_" || readable[nextIdx] === "^") {
      const op1 = readable[nextIdx];
      const arg1 = readGroup(nextIdx + 1);
      nextIdx = arg1.next;

      if ((op1 === "_" && readable[nextIdx] === "^") || (op1 === "^" && readable[nextIdx] === "_")) {
        const op2 = readable[nextIdx];
        const arg2 = readGroup(nextIdx + 1);
        nextIdx = arg2.next;
        const subText = op1 === "_" ? arg1.text : arg2.text;
        const supText = op1 === "^" ? arg1.text : arg2.text;
        node = el(doc, "msubsup", {}, [
          node,
          el(doc, "mtext", { textContent: subText }),
          el(doc, "mtext", { textContent: supText }),
        ]);
      } else if (op1 === "_") {
        node = el(doc, "msub", {}, [node, el(doc, "mtext", { textContent: arg1.text })]);
      } else {
        node = el(doc, "msup", {}, [node, el(doc, "mtext", { textContent: arg1.text })]);
      }
    }

    row.appendChild(node);
    idx = nextIdx;
  }

  return row;
}

export function renderMathElement(doc, latex, { displayMode = true } = {}) {
  const source = String(latex || "").trim();
  const wrapper = el(doc, displayMode ? "div" : "span", {
    className: displayMode ? "math-display" : "math-inline",
    dataset: { latex: source, mathMode: displayMode ? "display" : "inline" },
  });

  if (
    typeof globalThis.katex?.render === "function" &&
    (typeof HTMLElement === "undefined" || wrapper instanceof HTMLElement)
  ) {
    try {
      globalThis.katex.render(source, wrapper, {
        displayMode,
        throwOnError: false,
      });
      return wrapper;
    } catch {
      // Fall through cleanly to zero-dependency semantic MathML tree
    }
  }

  const mathEl = el(
    doc,
    "math",
    {
      display: displayMode ? "block" : "inline",
      "aria-label": source,
    },
    [buildMathTokens(doc, source)]
  );
  wrapper.appendChild(mathEl);
  return wrapper;
}

const CJK_OR_FULLWIDTH_RE = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
const CURRENCY_PROSE_BODY_RE =
  /^\d+(?:,\d{3})*(?:\.\d+)?(?:\s+[A-Za-z]{2,}|[,;!?](?:\s+[A-Za-z]{2,}|$)|[([{]\s*$)/;

function stripLatexTextGroups(latex) {
  let out = latex;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\\(?:text|mathrm|operatorname|mathbf|mathit)\{[^{}]*\}/g, "");
  }
  return out;
}

function isValidInlineMathBody(body) {
  if (!body || /[\r\n`]/.test(body)) return false;
  const bare = stripLatexTextGroups(body);
  if (CJK_OR_FULLWIDTH_RE.test(bare)) return false;
  if (CURRENCY_PROSE_BODY_RE.test(bare)) return false;
  return true;
}

export function parseInlineRichText(text) {
  if (text === null || text === undefined) return [];
  const raw = String(text);
  if (!raw) return [];

  const tokens = [];
  let textBuf = "";
  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: "text", value: textBuf });
      textBuf = "";
    }
  };

  let idx = 0;
  while (idx < raw.length) {
    const ch = raw[idx];

    // 1. Inline code spans (`code` or ``code``) take precedence over $...$ and \$
    if (ch === "`") {
      let tickCount = 1;
      while (raw[idx + tickCount] === "`") {
        tickCount += 1;
      }

      if (tickCount === 1 || tickCount === 2) {
        let closeIdx = -1;
        let cursor = idx + tickCount;
        while (cursor < raw.length && raw[cursor] !== "\n" && raw[cursor] !== "\r") {
          if (raw[cursor] === "`") {
            let runLen = 1;
            while (raw[cursor + runLen] === "`") {
              runLen += 1;
            }
            if (runLen === tickCount) {
              closeIdx = cursor;
              break;
            }
            cursor += runLen;
            continue;
          }
          cursor += 1;
        }

        if (closeIdx > idx + tickCount) {
          let codeBody = raw.slice(idx + tickCount, closeIdx);
          if (tickCount === 2 && codeBody.startsWith(" ") && codeBody.endsWith(" ") && codeBody.trim()) {
            codeBody = codeBody.slice(1, -1);
          }
          if (codeBody.length > 0) {
            flushText();
            tokens.push({ type: "code", value: codeBody });
            idx = closeIdx + tickCount;
            continue;
          }
        }
      }

      textBuf += raw.slice(idx, idx + tickCount);
      idx += tickCount;
      continue;
    }

    // 2. Escaped dollar sign \$ renders as literal $
    if (ch === "\\" && raw[idx + 1] === "$") {
      textBuf += "$";
      idx += 2;
      continue;
    }

    // 3. Inline LaTeX math $...$ with strict currency and boundary guards
    if (ch === "$") {
      if (raw[idx + 1] === "$") {
        let dollarRun = 2;
        while (raw[idx + dollarRun] === "$") {
          dollarRun += 1;
        }
        textBuf += raw.slice(idx, idx + dollarRun);
        idx += dollarRun;
        continue;
      }

      if (idx + 1 < raw.length && !/\s/.test(raw[idx + 1])) {
        let closeIdx = -1;
        let cursor = idx + 1;
        while (cursor < raw.length && raw[cursor] !== "\n" && raw[cursor] !== "\r") {
          if (raw[cursor] === "\\" && cursor + 1 < raw.length) {
            cursor += 2;
            continue;
          }
          if (raw[cursor] === "$") {
            closeIdx = cursor;
            break;
          }
          cursor += 1;
        }

        if (
          closeIdx > idx + 1 &&
          !/\s/.test(raw[closeIdx - 1]) &&
          raw[closeIdx + 1] !== "$" &&
          !/[0-9]/.test(raw[closeIdx + 1] || "")
        ) {
          const mathBody = raw.slice(idx + 1, closeIdx);
          if (isValidInlineMathBody(mathBody)) {
            flushText();
            tokens.push({ type: "math", value: mathBody });
            idx = closeIdx + 1;
            continue;
          }
        }
      }

      textBuf += "$";
      idx += 1;
      continue;
    }

    textBuf += ch;
    idx += 1;
  }

  flushText();
  return tokens;
}

export function renderInlineRichText(doc, text) {
  const tokens = parseInlineRichText(text);
  const nodes = [];
  for (const token of tokens) {
    if (token.type === "text") {
      nodes.push(doc.createTextNode(token.value));
    } else if (token.type === "code") {
      nodes.push(el(doc, "code", { className: "inline-code", textContent: token.value }));
    } else if (token.type === "math") {
      nodes.push(renderMathElement(doc, token.value, { displayMode: false }));
    }
  }
  return nodes;
}

export function appendInlineRichText(doc, container, text) {
  for (const node of renderInlineRichText(doc, text)) {
    container.appendChild(node);
  }
  return container;
}

function parseNodeToken(rawToken, nodesMap) {
  const token = String(rawToken || "").trim();
  if (!token) return null;
  const match = token.match(/^([A-Za-z0-9_-]+)\s*(?:\[\"?([^\]]*?)\"?\]|\(\"?([^)]*?)\"?\)|\{\"?([^}]*?)\"?\})?$/);
  if (!match) {
    const fallbackId = token.replace(/[^A-Za-z0-9_-]+/g, "_") || "node";
    if (!nodesMap.has(fallbackId)) {
      nodesMap.set(fallbackId, { id: fallbackId, label: token });
    }
    return fallbackId;
  }
  const id = match[1];
  const rawLabel = (match[2] ?? match[3] ?? match[4] ?? "").replace(/^"|"$/g, "").trim();
  if (!nodesMap.has(id)) {
    nodesMap.set(id, { id, label: rawLabel || id });
  } else if (rawLabel) {
    nodesMap.get(id).label = rawLabel;
  }
  return id;
}

export function parseMermaidFlowchart(definition) {
  const lines = String(definition || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("%%"));

  let direction = "LR";
  const nodesMap = new Map();
  const edges = [];

  for (const line of lines) {
    const headerMatch = line.match(/^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\b/i);
    if (headerMatch) {
      direction = headerMatch[1].toUpperCase();
      continue;
    }
    if (/^(?:subgraph|end|style|classDef|class)\b/i.test(line)) {
      continue;
    }

    const edgeMatch = line.match(
      /^(.+?)\s*(?:-->|==>|-\.->)\s*(?:\|([^|]*)\|\s*)?(.+)$/
    );
    if (edgeMatch) {
      const fromId = parseNodeToken(edgeMatch[1], nodesMap);
      const edgeLabel = String(edgeMatch[2] || "").trim();
      const toId = parseNodeToken(edgeMatch[3], nodesMap);
      if (fromId && toId) {
        edges.push({ from: fromId, to: toId, label: edgeLabel });
      }
    } else {
      parseNodeToken(line, nodesMap);
    }
  }

  return {
    direction,
    nodes: Array.from(nodesMap.values()),
    edges,
  };
}

export function renderMermaidDiagram(doc, definition) {
  const rawSource = String(definition || "").trim();
  const container = el(doc, "figure", {
    className: "mermaid-frame",
    dataset: { role: "mermaid-diagram", mermaid: rawSource },
  });

  const parsed = parseMermaidFlowchart(rawSource);
  if (parsed.nodes.length === 0) {
    container.appendChild(el(doc, "pre", { className: "mermaid-raw", textContent: rawSource }));
    return container;
  }

  // Compute topological depth layers for clean schematic positioning
  const depthById = new Map(parsed.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < parsed.nodes.length; pass += 1) {
    for (const edge of parsed.edges) {
      const nextDepth = (depthById.get(edge.from) || 0) + 1;
      if (nextDepth > (depthById.get(edge.to) || 0)) {
        depthById.set(edge.to, Math.min(nextDepth, parsed.nodes.length));
      }
    }
  }

  const layers = new Map();
  for (const node of parsed.nodes) {
    const d = depthById.get(node.id) || 0;
    if (!layers.has(d)) layers.set(d, []);
    layers.get(d).push(node);
  }

  const isVertical = parsed.direction === "TD" || parsed.direction === "TB" || parsed.direction === "BT";
  const boxW = 176;
  const boxH = 52;
  const colGap = 68;
  const rowGap = 32;
  const padX = 24;
  const padY = 24;

  const sortedDepths = Array.from(layers.keys()).sort((a, b) => a - b);
  const maxPerLayer = Math.max(1, ...Array.from(layers.values()).map((arr) => arr.length));

  const coords = new Map();
  sortedDepths.forEach((depthKey, layerIdx) => {
    const group = layers.get(depthKey);
    group.forEach((node, slotIdx) => {
      if (isVertical) {
        const totalLayerW = group.length * boxW + (group.length - 1) * rowGap;
        const maxW = maxPerLayer * boxW + (maxPerLayer - 1) * rowGap;
        const offsetX = padX + (maxW - totalLayerW) / 2;
        coords.set(node.id, {
          x: offsetX + slotIdx * (boxW + rowGap),
          y: padY + layerIdx * (boxH + colGap),
        });
      } else {
        const totalLayerH = group.length * boxH + (group.length - 1) * rowGap;
        const maxH = maxPerLayer * boxH + (maxPerLayer - 1) * rowGap;
        const offsetY = padY + (maxH - totalLayerH) / 2;
        coords.set(node.id, {
          x: padX + layerIdx * (boxW + colGap),
          y: offsetY + slotIdx * (boxH + rowGap),
        });
      }
    });
  });

  const width = isVertical
    ? padX * 2 + maxPerLayer * boxW + Math.max(0, maxPerLayer - 1) * rowGap
    : padX * 2 + sortedDepths.length * boxW + Math.max(0, sortedDepths.length - 1) * colGap;
  const height = isVertical
    ? padY * 2 + sortedDepths.length * boxH + Math.max(0, sortedDepths.length - 1) * colGap
    : padY * 2 + maxPerLayer * boxH + Math.max(0, maxPerLayer - 1) * rowGap;

  const defs = el(doc, "defs", {}, [
    el(
      doc,
      "marker",
      {
        id: "radar-arrow",
        viewBox: "0 0 10 10",
        refX: "9",
        refY: "5",
        markerWidth: "6",
        markerHeight: "6",
        orient: "auto-start-reverse",
      },
      [el(doc, "path", { d: "M 0 1 L 10 5 L 0 9 z", className: "mermaid-arrow-head" })]
    ),
  ]);

  const edgeNodes = [];
  for (const edge of parsed.edges) {
    const src = coords.get(edge.from);
    const dst = coords.get(edge.to);
    if (!src || !dst) continue;
    const x1 = isVertical ? src.x + boxW / 2 : src.x + boxW;
    const y1 = isVertical ? src.y + boxH : src.y + boxH / 2;
    const x2 = isVertical ? dst.x + boxW / 2 : dst.x;
    const y2 = isVertical ? dst.y : dst.y + boxH / 2;
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const dPath = isVertical
      ? `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
      : `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

    edgeNodes.push(
      el(doc, "path", {
        d: dPath,
        fill: "none",
        className: "mermaid-edge-line",
        "marker-end": "url(#radar-arrow)",
      })
    );
    if (edge.label) {
      edgeNodes.push(
        el(doc, "text", {
          x: String(midX),
          y: String(midY - 6),
          "text-anchor": "middle",
          className: "mermaid-edge-label",
          textContent: edge.label,
        })
      );
    }
  }

  const boxNodes = parsed.nodes.map((node) => {
    const pt = coords.get(node.id) || { x: padX, y: padY };
    return el(
      doc,
      "g",
      {
        className: "mermaid-node",
        transform: `translate(${pt.x}, ${pt.y})`,
        dataset: { nodeId: node.id },
      },
      [
        el(doc, "rect", {
          width: String(boxW),
          height: String(boxH),
          rx: "2",
          ry: "2",
          className: "mermaid-node-rect",
        }),
        el(doc, "text", {
          x: String(boxW / 2),
          y: String(boxH / 2 + 5),
          "text-anchor": "middle",
          className: "mermaid-node-text",
          textContent: node.label,
        }),
      ]
    );
  });

  const svg = el(
    doc,
    "svg",
    {
      className: "mermaid-svg",
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "方法主干数据流结构图",
    },
    [defs, ...edgeNodes, ...boxNodes]
  );

  applyLegibleMermaidSvgSizing(svg, { width, height });
  container.appendChild(svg);
  upgradeMermaidContainer(doc, container, rawSource);

  return container;
}

function getMermaidThemeConfig(isDark) {
  if (isDark) {
    return {
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: {
        darkMode: true,
        background: "#2b2a27",
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Segoe UI", sans-serif',
        fontSize: "14px",
        primaryColor: "#353430",
        primaryBorderColor: "#c98669",
        primaryTextColor: "#f2f0e8",
        secondaryColor: "#302f2b",
        secondaryBorderColor: "#6d6a62",
        secondaryTextColor: "#f2f0e8",
        tertiaryColor: "#292825",
        tertiaryBorderColor: "#54514a",
        tertiaryTextColor: "#e6e2d8",
        mainBkg: "#353430",
        nodeBkg: "#353430",
        nodeBorder: "#c98669",
        nodeTextColor: "#f2f0e8",
        textColor: "#f2f0e8",
        lineColor: "#a5a196",
        arrowheadColor: "#a5a196",
        edgeLabelBackground: "#2b2a27",
        clusterBkg: "#262522",
        clusterBorder: "#54514a",
      },
      flowchart: {
        useMaxWidth: false,
        htmlLabels: true,
        curve: "basis",
      },
    };
  }

  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: {
      darkMode: false,
      background: "#ffffff",
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Segoe UI", sans-serif',
      fontSize: "14px",
      primaryColor: "#f3f1ea",
      primaryBorderColor: "#c96442",
      primaryTextColor: "#1f1e1d",
      secondaryColor: "#faf9f5",
      secondaryBorderColor: "#d3cfc4",
      secondaryTextColor: "#1f1e1d",
      tertiaryColor: "#f6e8e1",
      tertiaryBorderColor: "#c96442",
      tertiaryTextColor: "#1f1e1d",
      mainBkg: "#f3f1ea",
      nodeBkg: "#f3f1ea",
      nodeBorder: "#c96442",
      nodeTextColor: "#1f1e1d",
      textColor: "#1f1e1d",
      lineColor: "#74726a",
      arrowheadColor: "#74726a",
      edgeLabelBackground: "#ffffff",
      clusterBkg: "#faf9f5",
      clusterBorder: "#d3cfc4",
    },
    flowchart: {
      useMaxWidth: false,
      htmlLabels: true,
      curve: "basis",
    },
  };
}

function parseSvgViewBoxSize(svgEl, fallback = null) {
  const vb = svgEl?.getAttribute?.("viewBox");
  if (vb) {
    const parts = vb
      .trim()
      .split(/[\s,]+/)
      .map((val) => Number.parseFloat(val));
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
      if (parts[2] > 0 && parts[3] > 0) {
        return { width: parts[2], height: parts[3] };
      }
    }
  }
  if (fallback && fallback.width > 0 && fallback.height > 0) {
    return fallback;
  }
  return null;
}

function applyLegibleMermaidSvgSizing(svgEl, fallback = null) {
  if (!svgEl || !svgEl.style) return;
  const dims = parseSvgViewBoxSize(svgEl, fallback);
  if (!dims) return;

  const naturalWidth = Math.ceil(dims.width);
  const naturalHeight = Math.ceil(dims.height);
  const aspectRatio = naturalWidth / Math.max(1, naturalHeight);

  // Keep wide horizontal flowcharts at a comfortable scale so labels stay legible inside the scrollable frame
  if (aspectRatio >= 2.2 && naturalWidth > 680) {
    const minLegibleScale = naturalHeight < 180 ? 0.86 : 0.76;
    const minWidthPx = Math.round(Math.min(naturalWidth, Math.max(680, naturalWidth * minLegibleScale)));
    svgEl.style.width = "100%";
    svgEl.style.minWidth = `${minWidthPx}px`;
    svgEl.style.maxWidth = `${naturalWidth}px`;
    svgEl.style.height = "auto";
    return;
  }

  svgEl.style.width = "100%";
  svgEl.style.maxWidth = `${naturalWidth}px`;
  svgEl.style.height = "auto";
}

function upgradeMermaidContainer(doc, container, rawSource) {
  if (
    !container ||
    !rawSource ||
    typeof globalThis.mermaid?.render !== "function" ||
    typeof HTMLElement === "undefined" ||
    !(container instanceof HTMLElement)
  ) {
    return;
  }

  const isDark = doc?.documentElement?.getAttribute("data-theme") === "dark";
  if (typeof globalThis.mermaid.initialize === "function") {
    globalThis.mermaid.initialize(getMermaidThemeConfig(isDark));
  }

  const renderToken = String(Number(container.dataset?.mermaidRenderSeq || "0") + 1);
  if (container.dataset) {
    container.dataset.mermaidRenderSeq = renderToken;
    container.dataset.mermaidTheme = isDark ? "dark" : "light";
  }

  const renderId = `pr-mermaid-${Math.random().toString(36).slice(2, 9)}`;
  Promise.resolve(globalThis.mermaid.render(renderId, rawSource))
    .then((res) => {
      if (!res?.svg || !container.isConnected) return;
      if (container.dataset?.mermaidRenderSeq !== renderToken) return;
      container.innerHTML = res.svg;
      const renderedSvg = container.querySelector("svg");
      if (renderedSvg) {
        renderedSvg.classList?.add?.("mermaid-svg");
        applyLegibleMermaidSvgSizing(renderedSvg);
      }
    })
    .catch(() => {
      // Keep built-in schematic SVG intact when offline or unsupported syntax
    });
}

export function refreshMermaidDiagrams(doc, scope = doc) {
  if (!scope || typeof scope.querySelectorAll !== "function") return;
  const frames = Array.from(scope.querySelectorAll('[data-role="mermaid-diagram"]'));
  for (const frame of frames) {
    const rawSource = String(frame.dataset?.mermaid || "").trim();
    if (rawSource) {
      upgradeMermaidContainer(doc, frame, rawSource);
    }
  }
}
