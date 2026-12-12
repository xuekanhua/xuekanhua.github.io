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
