/**
 * Response formatting for `resolve_drug`: display limits and the counts that disclose them.
 */

import type { CandidateProduct } from './resolve-drug-ranking.js';

/** Maximum entries returned in each list. Keep the table in README.md in step. */
export const RESOLVE_DRUG_LIST_LIMITS = {
  canonical: {
    brand_names: 20,
    generic_names: 20,
    active_ingredients: 20,
    sponsors: 15,
    dosage_forms: 15,
    routes: 15,
    pharm_class_epc: 10,
    pharm_class_moa: 10
  },
  identifiers: {
    application_numbers: 25,
    bla_numbers: 20,
    unii: 10,
    rxcui: 15,
    spl_set_ids: 10,
    product_ndcs: 20
  },
  other_matched_products: 10,
  other_matched_product_brand_names: 3,
  candidate_profiles: 5
} as const;

type CanonicalList = keyof typeof RESOLVE_DRUG_LIST_LIMITS.canonical;
type IdentifierList = keyof typeof RESOLVE_DRUG_LIST_LIMITS.identifiers;

/** Untrimmed distinct values collected for the resolved drug. */
export type DrugIdentity = Record<CanonicalList | IdentifierList, Set<string>>;

export interface ListCount {
  returned: number;
  available: number;
}

export function createDrugIdentity(): DrugIdentity {
  return {
    brand_names: new Set(),
    generic_names: new Set(),
    active_ingredients: new Set(),
    sponsors: new Set(),
    dosage_forms: new Set(),
    routes: new Set(),
    pharm_class_epc: new Set(),
    pharm_class_moa: new Set(),
    application_numbers: new Set(),
    bla_numbers: new Set(),
    unii: new Set(),
    rxcui: new Set(),
    spl_set_ids: new Set(),
    product_ndcs: new Set()
  };
}

function countList(available: number, limit: number): ListCount {
  return { returned: Math.min(available, limit), available };
}

function trimLists<K extends CanonicalList | IdentifierList>(identity: DrugIdentity, limits: Readonly<Record<K, number>>) {
  const lists = {} as Record<K, string[]>;
  const counts = {} as Record<K, ListCount>;
  for (const key of Object.keys(limits) as K[]) {
    lists[key] = Array.from(identity[key]).slice(0, limits[key]);
    counts[key] = countList(identity[key].size, limits[key]);
  }
  return { lists, counts };
}

export function formatResolvedDrug(
  query: string,
  identity: DrugIdentity,
  otherCandidates: CandidateProduct[],
  profiles: string[]
) {
  const limits = RESOLVE_DRUG_LIST_LIMITS;
  const canonical = trimLists(identity, limits.canonical);
  const identifiers = trimLists(identity, limits.identifiers);
  const ambiguous = profiles.length > 1;

  const primaryBrand = canonical.lists.brand_names[0] || null;
  const primaryIngredient = canonical.lists.active_ingredients[0] || canonical.lists.generic_names[0] || query;

  return {
    query,
    matched:
      identity.brand_names.size > 0 ||
      identity.generic_names.size > 0 ||
      identity.active_ingredients.size > 0 ||
      identity.application_numbers.size > 0,
    ambiguous,
    canonical: {
      primary_brand: primaryBrand,
      primary_ingredient: primaryIngredient,
      ...canonical.lists
    },
    identifiers: identifiers.lists,
    ...(otherCandidates.length > 0
      ? {
          other_matched_products: otherCandidates.slice(0, limits.other_matched_products).map((c) => ({
            application_number: c.application_number,
            brand_names: c.brand_names.slice(0, limits.other_matched_product_brand_names),
            brand_names_available: c.brand_names.length,
            active_ingredients: c.active_ingredients,
            sponsor: c.sponsor
          }))
        }
      : {}),
    cross_mcp_hints: ambiguous
      ? {
          note: 'Multiple distinct active-ingredient profiles matched; disambiguate before running cross-MCP queries.',
          candidate_profiles: profiles.slice(0, limits.candidate_profiles)
        }
      : {
          chembl_query: primaryIngredient,
          open_targets_query: primaryIngredient,
          clinicaltrials_intervention: primaryBrand ? `${primaryIngredient} OR ${primaryBrand}` : primaryIngredient,
          pubmed_query: primaryBrand
            ? `"${primaryIngredient}"[tiab] OR "${primaryBrand}"[tiab]`
            : `"${primaryIngredient}"[tiab]`
        },
    // Counts cover the source records examined (see provenance), not every record the sources hold.
    list_counts: {
      canonical: canonical.counts,
      identifiers: identifiers.counts,
      other_matched_products: countList(otherCandidates.length, limits.other_matched_products),
      ...(ambiguous ? { candidate_profiles: countList(profiles.length, limits.candidate_profiles) } : {})
    }
  };
}
