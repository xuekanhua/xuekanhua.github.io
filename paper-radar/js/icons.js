import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl(doc, tag, attrs = {}, children = []) {
  const node =
    typeof doc.createElementNS === "function"
      ? doc.createElementNS(SVG_NS, tag)
      : doc.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "className") {
      node.setAttribute("class", String(val));
    } else if (val === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

export function createBrandMarkSvg(doc, { size = 20, className = "brand-mark-svg" } = {}) {
  return svgEl(
    doc,
    "svg",
    {
      className,
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl(doc, "circle", {
        className: "brand-mark-orbit",
        cx: "12",
        cy: "12",
        r: "8.25",
        stroke: "currentColor",
        "stroke-width": "1.55",
        "stroke-linecap": "round",
        "stroke-dasharray": "42 12",
      }),
      svgEl(doc, "path", {
        className: "brand-mark-spark",
        d: "M12 4.6C12.55 8.8 15.2 11.45 19.4 12C15.2 12.55 12.55 15.2 12 19.4C11.45 15.2 8.8 12.55 4.6 12C8.8 11.45 11.45 8.8 12 4.6Z",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linejoin": "round",
        fill: "currentColor",
        "fill-opacity": "0.14",
      }),
      svgEl(doc, "circle", {
        className: "brand-mark-core",
        cx: "12",
        cy: "12",
        r: "1.8",
        fill: "currentColor",
      }),
    ]
  );
}

export function createBrandMark(
  doc,
  { size = 20, role = "brand-mark", className = "brand-mark" } = {}
) {
  return el(
    doc,
    "span",
    {
      className,
      "aria-hidden": "true",
      dataset: role ? { role } : undefined,
    },
    [createBrandMarkSvg(doc, { size })]
  );
}

export function createSidebarCollapseIcon(doc) {
  return svgEl(
    doc,
    "svg",
    {
      className: "sidebar-collapse-icon",
      viewBox: "0 0 20 20",
      width: "16",
      height: "16",
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl(doc, "rect", {
        x: "2.5",
        y: "3.5",
        width: "15",
        height: "13",
        rx: "2.5",
        stroke: "currentColor",
        "stroke-width": "1.5",
      }),
      svgEl(doc, "path", {
        d: "M7.5 3.75V16.25",
        stroke: "currentColor",
        "stroke-width": "1.5",
      }),
      svgEl(doc, "path", {
        className: "sidebar-collapse-chevron",
        d: "M12.75 8L10.5 10L12.75 12",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ]
  );
}
