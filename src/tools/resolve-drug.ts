/**
 * Drug identity resolution & cross-MCP lookup hub (`resolve_drug`)
 * Ranks exact single-ingredient / exact brand matches above combination products,
 * preserves product-to-identifier relationships, flags ambiguity, and extracts BLA numbers cleanly.
 */

import { z } from 'zod';
import { BaseTool, CancellationToken } from './base.js';
import { ToolExecutionResult } from '../types/index.js';
import { FdaApiClient, getSharedFdaClient } from '../api/client.js';
import { getOrangePurpleBookService } from '../services/orange-purple-book/index.js';
import { errorHandler } from '../errors/index.js';
import type { FdaResponse } from '../types/fda.js';
import { createDrugIdentity, formatResolvedDrug, type DrugIdentity } from './resolve-drug-format.js';
import {
  buildCandidates,
  ingredientProfiles,
  selectCandidates,
  type CandidateProduct
} from './resolve-drug-ranking.js';

export const ResolveDrugParamsSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'query is required')
    .max(200, 'query must be 200 characters or fewer')
    .describe('Drug brand name, generic name, active ingredient, NDA/ANDA/BLA number, UNII, or RxCUI to resolve'),
  include_orange_purple_book: z
    .boolean()
    .optional()
    .default(true)
    .describe('Include local Orange Book / Purple Book NDA/BLA identifiers when the local database is available')
});

export type ResolveDrugParams = z.infer<typeof ResolveDrugParamsSchema>;

/** Local database rows read per book. Rows beyond this do not contribute to the identity. */
const LOCAL_ROW_LIMIT = 20;

function collectCandidateValues(identity: DrugIdentity, candidates: CandidateProduct[]): void {
  for (const c of candidates) {
    if (c.application_number) identity.application_numbers.add(c.application_number);
    if (c.sponsor) identity.sponsors.add(c.sponsor);
    c.brand_names.forEach((v) => identity.brand_names.add(v));
    c.generic_names.forEach((v) => identity.generic_names.add(v));
    c.active_ingredients.forEach((v) => identity.active_ingredients.add(v));
    c.dosage_forms.forEach((v) => identity.dosage_forms.add(v));
    c.routes.forEach((v) => identity.routes.add(v));
    c.pharm_class_epc.forEach((v) => identity.pharm_class_epc.add(v));
    c.pharm_class_moa.forEach((v) => identity.pharm_class_moa.add(v));
    c.unii.forEach((v) => identity.unii.add(v));
    c.rxcui.forEach((v) => identity.rxcui.add(v));
    c.spl_set_ids.forEach((v) => identity.spl_set_ids.add(v));
    c.product_ndcs.forEach((v) => identity.product_ndcs.add(v));
  }
}

/**
 * Add Orange Book and Purple Book values to the identity and return their provenance.
 * Without an openFDA match, partial local matches are accepted too.
 */
async function collectLocalBookValues(
  identity: DrugIdentity,
  query: string,
  normalizedQuery: string,
  acceptPartialMatches: boolean
) {
  const provenance: {
    orange_book_brands: number;
    purple_book_rows: number;
    orange_book_rows_examined: number;
    purple_book_rows_examined: number;
    orange_book_total_matching?: number;
    purple_book_total_matching?: number;
    orangeBookDate?: string;
    purpleBookDate?: string;
  } = {
    orange_book_brands: 0,
    purple_book_rows: 0,
    orange_book_rows_examined: 0,
    purple_book_rows_examined: 0
  };

  try {
    const opb = getOrangePurpleBookService();
    await opb.ensureReady();
    const ob = opb.searchOrangeBook(query, false);
    const obRows = ob.brandProducts.slice(0, LOCAL_ROW_LIMIT);
    provenance.orange_book_brands = ob.brandProducts.length;
    provenance.orange_book_rows_examined = obRows.length;
    provenance.orange_book_total_matching = ob.totalMatching;
    for (const p of obRows) {
      const isExactOb =
        p.tradeName.toUpperCase() === normalizedQuery ||
        p.ingredient.toUpperCase() === normalizedQuery;
      if (isExactOb || acceptPartialMatches) {
        if (p.tradeName) identity.brand_names.add(p.tradeName);
        if (p.ingredient) identity.active_ingredients.add(p.ingredient);
        if (p.applNo) identity.application_numbers.add(`${p.applType === 'A' ? 'ANDA' : 'NDA'}${p.applNo}`);
        if (p.dosageForm) identity.dosage_forms.add(p.dosageForm);
        if (p.route) identity.routes.add(p.route);
      }
    }
    try {
      const pb = opb.searchPurpleBook(query);
      const pbRows = [...(pb.referenceProducts || []), ...pb.biosimilars].slice(0, LOCAL_ROW_LIMIT);
      provenance.purple_book_rows = pb.totalCount;
      provenance.purple_book_rows_examined = pbRows.length;
      provenance.purple_book_total_matching = pb.totalMatching;
      for (const b of pbRows) {
        const isExactPb =
          b.proprietaryName.toUpperCase() === normalizedQuery ||
          b.properName.toUpperCase() === normalizedQuery ||
          `BLA${b.blaNumber}` === normalizedQuery.replace(/\s+/g, '');
        if (isExactPb || acceptPartialMatches) {
          if (b.proprietaryName) identity.brand_names.add(b.proprietaryName);
          if (b.properName) identity.generic_names.add(b.properName);
          if (b.blaNumber) {
            identity.bla_numbers.add(b.blaNumber);
            identity.application_numbers.add(`BLA${b.blaNumber}`);
          }
        }
      }
    } catch {
      // Purple Book may be unavailable
    }
    const meta = opb.getMetadata();
    if (meta) {
      provenance.orangeBookDate = meta.orangeBookDate;
      provenance.purpleBookDate = meta.purpleBookDate;
    }
  } catch {
    // Local DB optional; OpenFDA results still returned
  }
  return provenance;
}

function openFdaProvenance(response: FdaResponse | null) {
  if (!response) return { status: 'failed' };
  return {
    status: 'ok',
    total_matching: response.total_results,
    records_examined: (response.results || []).length,
    effective_query: response.effective_query
  };
}

export class ResolveDrugTool extends BaseTool<ResolveDrugParams> {
  private apiClient: FdaApiClient;

  constructor(apiClient?: FdaApiClient) {
    super(
      'resolve_drug',
      'Resolve a drug name or identifier into a canonical identity record (prioritizing exact single-ingredient/brand matches over combination products) with NDA/ANDA/BLA, UNII, RxCUI, SPL Set ID, NDC, and cross-MCP lookup hints for ChEMBL, Open Targets, ClinicalTrials.gov, and PubMed.',
      ResolveDrugParamsSchema
    );
    this.apiClient = apiClient ?? getSharedFdaClient();
  }

  protected async execute(
    params: ResolveDrugParams,
    requestId: string,
    cancellationToken?: CancellationToken
  ): Promise<ToolExecutionResult> {
    const startTime = Date.now();
    const query = params.query;
    const normalizedQuery = query.toUpperCase().replace(/\s+/g, ' ');

    try {
      if (cancellationToken?.isCancelled) {
        throw new Error(`Operation cancelled: ${cancellationToken.reason || 'No reason provided'}`);
      }

      const [drugsFdaRes, labelRes] = await Promise.allSettled([
        this.apiClient.search(
          { method: 'lookup_drug', search_type: 'general', search_term: query, limit: 10 },
          `${requestId}-drugsfda`,
          { signal: cancellationToken?.signal }
        ),
        this.apiClient.search(
          { method: 'lookup_drug', search_type: 'label', search_term: query, limit: 5 },
          `${requestId}-label`,
          { signal: cancellationToken?.signal }
        )
      ]);

      if (cancellationToken?.isCancelled) {
        throw new Error(`Operation cancelled: ${cancellationToken.reason || 'No reason provided'}`);
      }

      const drugsFda = drugsFdaRes.status === 'fulfilled' ? drugsFdaRes.value : null;
      const labels = labelRes.status === 'fulfilled' ? labelRes.value : null;

      // If all requested upstream OpenFDA endpoints failed, return an error instead of false success
      if (!drugsFda && !labels) {
        const firstReason =
          (drugsFdaRes.status === 'rejected' && drugsFdaRes.reason) ||
          (labelRes.status === 'rejected' && labelRes.reason);
        throw firstReason instanceof Error ? firstReason : new Error('All OpenFDA drug resolution requests failed');
      }

      const { primary, others } = selectCandidates(
        buildCandidates(drugsFda?.results || [], labels?.results || [], normalizedQuery)
      );
      const identity = createDrugIdentity();
      collectCandidateValues(identity, primary);

      const includeLocalBooks = params.include_orange_purple_book !== false;
      const localBooks = includeLocalBooks
        ? await collectLocalBookValues(identity, query, normalizedQuery, primary.length === 0)
        : { orange_book_brands: 0, purple_book_rows: 0 };

      if (cancellationToken?.isCancelled) {
        throw new Error(`Operation cancelled: ${cancellationToken.reason || 'No reason provided'}`);
      }

      // Derive BLA numbers from ALL collected application_numbers (not only Purple Book)
      for (const appNo of identity.application_numbers) {
        const match = /^BLA(\d+)$/i.exec(appNo.replace(/\s+/g, ''));
        if (match) {
          identity.bla_numbers.add(match[1]);
        }
      }

      const data = {
        ...formatResolvedDrug(query, identity, others, ingredientProfiles(primary)),
        provenance: {
          retrieved_at: new Date().toISOString(),
          sources: {
            drugsfda: openFdaProvenance(drugsFda),
            label: openFdaProvenance(labels),
            orange_purple_book: { included: includeLocalBooks, ...localBooks }
          }
        }
      };

      return {
        success: true,
        data,
        metadata: {
          executionTime: Date.now() - startTime,
          requestId
        }
      };
    } catch (error) {
      const fdaError = errorHandler.handleUnexpectedError(error, 'ResolveDrugTool.execute', requestId);
      const wasCancelled = cancellationToken?.isCancelled || fdaError.code === 'OPERATION_CANCELLED';
      return {
        success: false,
        error: { error: fdaError.message, code: wasCancelled ? 'OPERATION_CANCELLED' : fdaError.code, success: false },
        metadata: { executionTime: Date.now() - startTime, requestId, cancelled: wasCancelled }
      };
    }
  }
}
