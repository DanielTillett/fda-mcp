/**
 * Candidate building, ranking and selection for `resolve_drug`.
 * Nothing here trims a list: display limits belong to resolve-drug-format.ts.
 */

import type { FdaDrugRecord, FdaOpenData } from '../types/fda.js';

export interface CandidateProduct {
  rank: number; // 0 = exact single-ingredient or exact brand/app match; 1 = exact brand/ingredient combo; 2 = partial
  source: 'drugsfda' | 'label';
  application_number: string | null;
  sponsor: string | null;
  brand_names: string[];
  generic_names: string[];
  active_ingredients: string[];
  dosage_forms: string[];
  routes: string[];
  pharm_class_epc: string[];
  pharm_class_moa: string[];
  unii: string[];
  rxcui: string[];
  spl_set_ids: string[];
  product_ndcs: string[];
}

type UnrankedCandidate = Omit<CandidateProduct, 'rank'>;

export interface CandidateSelection {
  primary: CandidateProduct[];
  others: CandidateProduct[];
}

function uniqueStrings(values?: unknown[]): string[] {
  if (!Array.isArray(values)) return [];
  const out = new Set<string>();
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      out.add(v.trim());
    }
  }
  return Array.from(out);
}

function scoreCandidate(cand: UnrankedCandidate, normalizedQuery: string): number {
  const appNorm = (cand.application_number || '').toUpperCase().replace(/\s+/g, '');
  const queryNumber = normalizedQuery.replace(/\s+/g, '');
  // A bare number must match the complete numeric part, including leading zeros.
  const numericPart = appNorm.match(/^(?:ANDA|NDA|BLA)(\d+)$/)?.[1];
  if (appNorm && (appNorm === queryNumber || numericPart === queryNumber)) {
    return 0;
  }
  const exactBrand = cand.brand_names.some((b) => b.toUpperCase() === normalizedQuery);
  const exactIngredient = cand.active_ingredients.some((i) => i.toUpperCase() === normalizedQuery);
  const exactGeneric = cand.generic_names.some((g) => g.toUpperCase() === normalizedQuery);
  const isSingleIngredient = cand.active_ingredients.length <= 1;

  if (exactBrand && isSingleIngredient) return 0;
  if ((exactIngredient || exactGeneric) && isSingleIngredient) return 0;
  if (exactBrand || exactIngredient || exactGeneric) return 1;
  return 2;
}

/** Fields that every candidate takes from the record's openfda block. */
function openFdaFields(openfda: FdaOpenData) {
  return {
    brand_names: uniqueStrings(openfda.brand_name),
    generic_names: uniqueStrings(openfda.generic_name),
    active_ingredients: uniqueStrings(openfda.substance_name),
    dosage_forms: [] as string[],
    routes: uniqueStrings(openfda.route),
    pharm_class_epc: uniqueStrings(openfda.pharm_class_epc),
    pharm_class_moa: uniqueStrings(openfda.pharm_class_moa),
    unii: uniqueStrings(openfda.unii),
    rxcui: uniqueStrings(openfda.rxcui),
    spl_set_ids: uniqueStrings(openfda.spl_set_id),
    product_ndcs: uniqueStrings(openfda.product_ndc)
  };
}

function drugsFdaCandidates(rec: FdaDrugRecord): UnrankedCandidate[] {
  const openfda = rec.openfda || {};
  const products = Array.isArray(rec.products) ? rec.products : [];
  const recordCandidate: UnrankedCandidate = {
    source: 'drugsfda',
    application_number: rec.application_number ? String(rec.application_number).trim() : null,
    sponsor: rec.sponsor_name ? String(rec.sponsor_name).trim() : (uniqueStrings(openfda.manufacturer_name)[0] ?? null),
    ...openFdaFields(openfda)
  };
  if (products.length === 0) return [recordCandidate];

  // Rank each individual product separately so an application containing both A and A+B
  // does not conflate A+B into the single-ingredient canonical identity.
  return products.map((p) => {
    const ingredients = uniqueStrings(
      Array.isArray(p.active_ingredients) ? p.active_ingredients.map((i) => i?.name) : []
    );
    return {
      ...recordCandidate,
      brand_names: p.brand_name ? [String(p.brand_name).trim()] : recordCandidate.brand_names,
      active_ingredients: ingredients.length > 0 ? ingredients : recordCandidate.active_ingredients,
      dosage_forms: p.dosage_form ? [String(p.dosage_form).trim()] : [],
      routes: p.route ? [String(p.route).trim()] : recordCandidate.routes
    };
  });
}

function labelCandidate(rec: FdaDrugRecord): UnrankedCandidate {
  const openfda = rec.openfda || {};
  const fields = openFdaFields(openfda);
  const setIds = new Set<string>(fields.spl_set_ids);
  if (rec.set_id) setIds.add(String(rec.set_id).trim());
  return {
    source: 'label',
    application_number: uniqueStrings(openfda.application_number)[0] ?? null,
    sponsor: uniqueStrings(openfda.manufacturer_name)[0] ?? null,
    ...fields,
    spl_set_ids: Array.from(setIds)
  };
}

export function buildCandidates(
  drugsFdaRecords: FdaDrugRecord[],
  labelRecords: FdaDrugRecord[],
  normalizedQuery: string
): CandidateProduct[] {
  return [...drugsFdaRecords.flatMap(drugsFdaCandidates), ...labelRecords.map(labelCandidate)].map((cand) => ({
    ...cand,
    rank: scoreCandidate(cand, normalizedQuery)
  }));
}

/**
 * Every candidate that ties on the best rank is primary; the rest are secondary.
 * Within a rank, fewer ingredients come first and equal candidates keep their source order.
 */
export function selectCandidates(candidates: CandidateProduct[]): CandidateSelection {
  const ordered = [...candidates].sort(
    (a, b) => a.rank - b.rank || a.active_ingredients.length - b.active_ingredients.length
  );
  const bestRank = ordered[0]?.rank;
  return {
    primary: ordered.filter((c) => c.rank === bestRank),
    others: ordered.filter((c) => c.rank !== bestRank)
  };
}

/** Distinct active-ingredient sets among the given candidates. More than one means the query is ambiguous. */
export function ingredientProfiles(candidates: CandidateProduct[]): string[] {
  const profiles = candidates
    .map((c) => c.active_ingredients.map((i) => i.toUpperCase()).sort().join(' + '))
    .filter(Boolean);
  return Array.from(new Set(profiles));
}
