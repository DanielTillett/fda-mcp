export interface CountBucket {
  term: string;
  count: number;
}

export function countBuckets(results: unknown[] = []): CountBucket[] {
  return results.map(row => {
    if (!row || typeof row !== 'object' || !('term' in row) || typeof row.term !== 'string'
      || !('count' in row) || typeof row.count !== 'number') {
      throw new Error('Invalid openFDA count bucket');
    }
    return { term: row.term, count: row.count };
  });
}
