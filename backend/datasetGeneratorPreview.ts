import { withCsvScanner } from './powerPrompterCsv';

// The path comes from a registered generator job. Blood checks file identity,
// size, mtime and the final newline before decoding any preview rows.
export async function readDatasetPreview(file: string, requestedPage: number, query: string) {
  const terms = query.slice(0, 200).trim().toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean);
  const pageSize = 100;
  const requested = Math.max(0, Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 0);
  let headers: string[] | undefined;
  let savedRows = 0;
  let total = 0;
  let selected: string[][] = [];
  let last: string[][] = [];

  // Retain at most the requested and final page. The latter is the fallback
  // when a refresh or query leaves fewer pages than the user requested.
  await withCsvScanner(async scanner => {
    for await (const batch of scanner.pages(file, 'preview')) {
      for (const row of batch.rows) {
        if (!headers) {
          headers = row;
          continue;
        }
        savedRows++;
        if (terms.length) {
          const text = row.join(' ').toLowerCase().replace(/_/g, ' ');
          if (!terms.every(term => text.includes(term))) continue;
        }
        if (total % pageSize === 0) {
          last = [];
          if (total / pageSize === requested) selected = last;
        }
        last.push(row);
        total++;
      }
    }
  });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages - 1, requested);
  return { headers: headers ?? [], rows: page === requested ? selected : last, page, pages, pageSize, total, savedRows };
}
