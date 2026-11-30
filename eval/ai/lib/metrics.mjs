/**
 * Precision / recall / F1 for binary classification eval runs.
 *
 * Deliberately tiny and dependency-free so the numbers in a report can be
 * re-derived by hand from the case list.
 */

/** Fraction helper that never returns NaN: an empty denominator scores 1. */
function ratio(numerator, denominator) {
  if (denominator === 0) return 1;
  return numerator / denominator;
}

export function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Binary counts for one positive label.
 *
 * @param {Array<{expected: string, predicted: string}>} rows
 * @param {string} positive label counted as the "hit" class
 */
export function tally(rows, positive) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const row of rows) {
    const isPositive = row.expected === positive;
    const saidPositive = row.predicted === positive;
    if (isPositive && saidPositive) tp++;
    else if (!isPositive && saidPositive) fp++;
    else if (!isPositive && !saidPositive) tn++;
    else fn++;
  }
  return { tp, fp, tn, fn };
}

/**
 * Scored summary for one positive label, plus overall accuracy.
 */
export function scores(rows, positive) {
  const { tp, fp, tn, fn } = tally(rows, positive);
  const total = rows.length;
  const correct = tp + tn;
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    label: positive,
    total,
    correct,
    errors: total - correct,
    accuracy: ratio(correct, total),
    tp,
    fp,
    tn,
    fn,
    precision,
    recall,
    f1,
  };
}

/** Plain accuracy for non-binary scoring (e.g. pick A or B, exact match). */
export function accuracy(rows) {
  const correct = rows.filter((r) => r.expected === r.predicted).length;
  return {
    label: 'exact-match',
    total: rows.length,
    correct,
    errors: rows.length - correct,
    accuracy: ratio(correct, rows.length),
  };
}

/** Case ids that did not match, so a report can name the failures. */
export function failures(rows) {
  return rows
    .filter((r) => r.expected !== r.predicted)
    .map((r) => ({ id: r.id, expected: r.expected, predicted: r.predicted, note: r.note }));
}

export function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

/** Fixed-width table so the terminal report stays readable. */
export function table(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(String(h).length, ...rows.map((r) => String(r[i] ?? '').length))
  );
  const line = (cells) =>
    cells.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join('  ');
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}
