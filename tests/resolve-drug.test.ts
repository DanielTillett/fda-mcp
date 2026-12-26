import test from 'node:test';
import assert from 'node:assert/strict';

import { getOrangePurpleBookService } from '../src/services/orange-purple-book/index.js';
import { ResolveDrugTool } from '../src/tools/resolve-drug.js';
import { RESOLVE_DRUG_LIST_LIMITS, createDrugIdentity, formatResolvedDrug } from '../src/tools/resolve-drug-format.js';
import { buildCandidates, ingredientProfiles, selectCandidates } from '../src/tools/resolve-drug-ranking.js';

const values = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

const record = (applicationNumber: string, brand: string, ingredients: string[]): any => ({
  application_number: applicationNumber,
  sponsor_name: 'SPONSOR',
  products: [{ brand_name: brand, active_ingredients: ingredients.map((name) => ({ name })) }]
});

function toolWith(drugsFda: any[], labels: any[], totals = { drugsfda: drugsFda.length, label: labels.length }) {
  return new ResolveDrugTool({
    search: async ({ search_type }: { search_type: string }) => {
      const isLabel = search_type === 'label';
      return {
        total_results: isLabel ? totals.label : totals.drugsfda,
        effective_query: 'fixture',
        results: isLabel ? labels : drugsFda
      };
    }
  } as any);
}

test('resolve_drug keeps every candidate tied on the best rank and flags different ingredients', async () => {
  const records = [
    record('NDA3', 'ALPHA', ['ONE', 'TWO']),
    record('NDA1', 'ALPHA', ['ONE']),
    record('NDA2', 'ALPHA', ['TWO'])
  ];
  const { primary, others } = selectCandidates(buildCandidates(records, [], 'ALPHA'));
  assert.deepEqual(primary.map((c) => c.application_number), ['NDA1', 'NDA2']);
  assert.deepEqual(others.map((c) => c.application_number), ['NDA3']);
  assert.deepEqual(ingredientProfiles(primary), ['ONE', 'TWO']);
  assert.deepEqual(selectCandidates([]), { primary: [], others: [] });

  const { data } = await (toolWith(records, []) as any).execute(
    { query: 'Alpha', include_orange_purple_book: false }, 'tie'
  );
  assert.equal(data.ambiguous, true);
  assert.deepEqual(data.identifiers.application_numbers, ['NDA1', 'NDA2']);
  assert.deepEqual(data.cross_mcp_hints.candidate_profiles, ['ONE', 'TWO']);
  assert.deepEqual(data.list_counts.candidate_profiles, { returned: 2, available: 2 });
});

test('resolve_drug counts lists at and one over every display limit', () => {
  const { canonical, identifiers } = RESOLVE_DRUG_LIST_LIMITS;
  const limits = { ...canonical, ...identifiers };
  for (const extra of [0, 1]) {
    const identity = createDrugIdentity();
    for (const [key, limit] of Object.entries(limits)) {
      values(key, limit + extra).forEach((v) => identity[key as keyof typeof limits].add(v));
    }
    const brands = values('B', RESOLVE_DRUG_LIST_LIMITS.other_matched_product_brand_names + extra);
    const others = values('NDA', RESOLVE_DRUG_LIST_LIMITS.other_matched_products + extra).map((applicationNumber) => ({
      ...buildCandidates([record(applicationNumber, 'B', ['ONE'])], [], 'X')[0],
      brand_names: brands
    }));
    const profiles = values('P', RESOLVE_DRUG_LIST_LIMITS.candidate_profiles + extra);
    const result: any = formatResolvedDrug('X', identity, others, profiles);

    for (const [group, groupLimits] of Object.entries({ canonical, identifiers })) {
      for (const [key, limit] of Object.entries(groupLimits)) {
        assert.equal(result[group][key].length, limit, key);
        assert.deepEqual(result.list_counts[group][key], { returned: limit, available: limit + extra }, key);
      }
    }
    assert.equal(result.other_matched_products.length, 10);
    assert.deepEqual(result.list_counts.other_matched_products, { returned: 10, available: 10 + extra });
    assert.equal(result.other_matched_products[0].brand_names.length, 3);
    assert.equal(result.other_matched_products[0].brand_names_available, 3 + extra);
    assert.equal(result.cross_mcp_hints.candidate_profiles.length, 5);
    assert.deepEqual(result.list_counts.candidate_profiles, { returned: 5, available: 5 + extra });
  }
});

test('resolve_drug separates records examined from upstream totals and reports failed sources', async () => {
  const label = { set_id: 'set', openfda: { brand_name: ['ALPHA'], product_ndc: values('ndc', 21) } };
  const tool = toolWith([record('NDA1', 'ALPHA', ['ONE'])], [label], { drugsfda: 40, label: 1 }) as any;
  const { data } = await tool.execute({ query: 'alpha', include_orange_purple_book: false }, 'scope');
  assert.deepEqual(data.provenance.sources.drugsfda,
    { status: 'ok', total_matching: 40, records_examined: 1, effective_query: 'fixture' });
  assert.deepEqual(data.provenance.sources.orange_purple_book,
    { included: false, orange_book_brands: 0, purple_book_rows: 0 });
  assert.equal(data.identifiers.product_ndcs.length, 20);
  assert.deepEqual(data.list_counts.identifiers.product_ndcs, { returned: 20, available: 21 });
  assert.equal('other_matched_products' in data, false);
  assert.deepEqual(data.list_counts.other_matched_products, { returned: 0, available: 0 });

  const partial = new ResolveDrugTool({
    search: async ({ search_type }: { search_type: string }) => {
      if (search_type === 'label') throw new Error('offline');
      return { total_results: 0, effective_query: 'fixture', results: [] };
    }
  } as any) as any;
  const missing = await partial.execute({ query: 'alpha', include_orange_purple_book: false }, 'partial');
  assert.equal(missing.data.matched, false);
  assert.deepEqual(missing.data.provenance.sources.label, { status: 'failed' });
});

test('resolve_drug discloses local book rows left unexamined', async (t) => {
  const service = getOrangePurpleBookService();
  const orangeRows = values('0', 21).map((applNo) => ({
    tradeName: 'ALPHA', ingredient: 'ONE', applNo, applType: 'N', dosageForm: 'TABLET', route: 'ORAL'
  }));
  t.mock.method(service, 'ensureReady', async () => undefined);
  t.mock.method(service, 'searchOrangeBook', () => ({
    brandProducts: orangeRows, genericProducts: [], totalCount: 21, totalMatching: 120
  }) as any);
  t.mock.method(service, 'searchPurpleBook', () => ({
    referenceProduct: null,
    referenceProducts: [{ proprietaryName: 'ALPHA', properName: 'alpha-mab', blaNumber: '125000' }],
    biosimilars: [], totalCount: 1, totalMatching: 1
  }) as any);
  t.mock.method(service, 'getMetadata', () => ({ orangeBookDate: 'ob', purpleBookDate: 'pb' }) as any);

  const { data } = await (toolWith([], []) as any).execute({ query: 'alpha' }, 'local');
  assert.deepEqual(data.provenance.sources.orange_purple_book, {
    included: true,
    orange_book_brands: 21,
    purple_book_rows: 1,
    orange_book_rows_examined: 20,
    purple_book_rows_examined: 1,
    orange_book_total_matching: 120,
    purple_book_total_matching: 1,
    orangeBookDate: 'ob',
    purpleBookDate: 'pb'
  });
  assert.deepEqual(data.list_counts.identifiers.application_numbers, { returned: 21, available: 21 });
  assert.deepEqual(data.identifiers.bla_numbers, ['125000']);
});

test('application ranking accepts optional spacing but never a partial suffix', () => {
  const records = [record('NDA 050467', 'EXAMPLE', ['ONE'])];
  for (const query of ['NDA050467', 'NDA 050467', '050467']) {
    assert.equal(buildCandidates(records, [], query)[0].rank, 0);
  }
  for (const query of ['467', '50467', 'ANDA050467']) {
    assert.equal(buildCandidates(records, [], query)[0].rank, 2);
  }
  assert.equal(buildCandidates([record('ANDA050467', 'EXAMPLE', ['ONE'])], [], 'NDA050467')[0].rank, 2);
});
