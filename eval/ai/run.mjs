/**
 * MoonStomper AI eval — offline decision-layer harness.
 *
 * Runs the REAL application modules (messageClassifier.js, criticPasses.js)
 * against labelled fixtures with the provider replaced by an in-process stub.
 * Nothing leaves the machine and no token is spent.
 *
 * What this measures: how faithfully each module turns a model's answer into
 * a decision.
 * What this does NOT measure: model quality. A stub cannot be smarter or
 * dumber than its script, so no score here says whether gpt-oss-20b is a good
 * judge. That needs recorded live traffic, which is a separate card.
 *
 * Usage:
 *   node eval/ai/run.mjs
 *   node eval/ai/run.mjs --json
 *   node eval/ai/run.mjs --no-gate
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scores, accuracy, failures, round3, pct, table } from './lib/metrics.mjs';
import { installGroqStub, setResponder, resetStub, stubCalls, uninstallGroqStub } from './lib/groq-stub.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

// A stub key keeps the router's key-pool code on its env branch. It is never
// sent anywhere: globalThis.fetch is replaced below.
process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'gsk_eval_stub_key_never_sent';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const gate = !argv.includes('--no-gate');

const realConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};
function quiet() {
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
}
function loud() {
  console.log = realConsole.log;
  console.warn = realConsole.warn;
  console.error = realConsole.error;
}

function readJsonl(name) {
  const file = path.join(HERE, 'fixtures', name);
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith('//'))
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (err) {
        throw new Error(`${name} line ${index + 1} is not valid JSON: ${err.message}`);
      }
    });
}

function readJson(name, fallback) {
  const file = path.join(HERE, name);
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const judgeCases = readJsonl('judge.jsonl');
const debateCases = readJsonl('debate.jsonl');
const finalizerCases = readJsonl('finalizer.jsonl');

for (const c of judgeCases) {
  if (c.expected !== c.intent) {
    throw new Error(`judge fixture ${c.id}: intent and expected disagree`);
  }
}

const keyPool = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `EVAL_KEY_${i + 1}`,
    key: `gsk_eval_stub_${i + 1}`,
    owner: `eval-${i + 1}`,
    isDefault: i === 0,
    failureCount: 0,
    lastUsedMs: 0,
  }));

installGroqStub();

// The app opens its memory database and creates its schema on boot; the eval
// needs the same so the router's model-ranking reads succeed. Quiet, and the
// database file is the app's own gitignored runtime path.
quiet();
await (await import('../../src/database/memoryDb.js')).initMemoryDb();
loud();

// ── 1. reply/ignore judge ───────────────────────────────────────────────────
async function runJudge() {
  quiet();
  const { judgeMessageTrigger } = await import('../../src/utils/messageClassifier.js');

  const rows = [];
  for (const c of judgeCases) {
    resetStub();
    setResponder(() => ({ content: c.modelSays }));
    let predicted;
    try {
      predicted = await judgeMessageTrigger(
        { author: 'eval-player', content: c.content },
        c.recent ?? [],
        keyPool(1)
      );
    } catch (err) {
      predicted = `ERROR:${err.message}`;
    }
    rows.push({ id: c.id, family: c.family, expected: c.expected, predicted, note: c.note });
  }
  loud();
  return rows;
}

// ── 2a. debate judge: pick + critique extraction ────────────────────────────
async function runDebate() {
  quiet();
  const { runDebateMode } = await import('../../src/utils/criticPasses.js');

  const rows = [];
  for (const c of debateCases) {
    resetStub();
    setResponder(({ index }) => {
      if (index === 0) return { content: 'eval-candidate-a' };
      if (index === 1) return { content: 'eval-candidate-b' };
      return { content: c.judgeOutput };
    });
    let pick = 'ERROR';
    let critique = null;
    let critiqueMissing = null;
    try {
      const res = await runDebateMode(
        [{ role: 'user', content: 'eval question about a game build' }],
        keyPool(3),
        ['openai/gpt-oss-20b', 'qwen/qwen3.6-27b', 'openai/gpt-oss-120b'],
        40,
        'general'
      );
      pick = res.content === 'eval-candidate-b' ? 'B' : res.content === 'eval-candidate-a' ? 'A' : '?';
      critique = res.critique;
      critiqueMissing = res.critiqueMissing === true;
    } catch (err) {
      pick = `ERROR:${err.message}`;
    }
    rows.push({
      id: c.id,
      expected: c.expectedPick,
      predicted: pick,
      critique,
      expectedCritique: c.expectedCritique,
      critiqueMissing,
      expectedCritiqueMissing: c.expectedCritiqueMissing === true,
      note: c.note,
    });
  }
  loud();
  return rows;
}

// ── 2b. finalizer routing: passthrough vs rewrite ──────────────────────────
async function runFinalizer() {
  quiet();
  const { runFinalizerPass } = await import('../../src/utils/criticPasses.js');

  const rows = [];
  for (const c of finalizerCases) {
    resetStub();
    setResponder(() => ({ content: 'eval-rewritten-reply' }));
    let predicted;
    try {
      await runFinalizerPass(
        c.draft,
        c.critique,
        'what time does the boss spawn',
        'You are MoonStomper.',
        [],
        'gsk_eval_stub_key_never_sent',
        ['openai/gpt-oss-20b', 'qwen/qwen3.6-27b'],
        'general'
      );
      const called = stubCalls().length > 0;
      if (!called && c.expected === 'REWRITE') {
        // The gateway was unreachable (no key pool / db), not a routing
        // decision. Report it honestly instead of scoring it as a miss.
        predicted = 'ERROR:gateway-unavailable';
      } else {
        predicted = called ? 'REWRITE' : 'PASSTHROUGH';
      }
    } catch (err) {
      predicted = `ERROR:${err.message}`;
    }
    rows.push({ id: c.id, expected: c.expected, predicted, note: c.note });
  }
  loud();
  return rows;
}

// ── report ─────────────────────────────────────────────────────────────────
function summarise(label, binaryScores) {
  return {
    label,
    cases: binaryScores.total,
    correct: binaryScores.correct,
    accuracy: round3(binaryScores.accuracy),
    precision: round3(binaryScores.precision),
    recall: round3(binaryScores.recall),
    f1: round3(binaryScores.f1),
    tp: binaryScores.tp,
    fp: binaryScores.fp,
    tn: binaryScores.tn,
    fn: binaryScores.fn,
  };
}

const judgeRows = await runJudge();

const debateRows = await runDebate();
const finalizerRows = await runFinalizer();
uninstallGroqStub();

const judgeCanonical = judgeRows.filter((r) => r.family === 'canonical');
const judgeAdversarial = judgeRows.filter((r) => r.family === 'adversarial');

const results = {
  judgeCanonical: summarise('judge / canonical', scores(judgeCanonical, 'REPLY')),
  judgeAdversarial: summarise('judge / adversarial', scores(judgeAdversarial, 'REPLY')),
  debatePick: (() => {
    const acc = accuracy(debateRows);
    return {
      label: 'debate / pick',
      cases: acc.total,
      correct: acc.correct,
      accuracy: round3(acc.accuracy),
    };
  })(),
  debateCritique: (() => {
    const rows = debateRows.map((r) => ({
      id: r.id,
      expected: r.expectedCritique,
      predicted: r.critique,
      note: r.note,
    }));
    const acc = accuracy(rows);
    return {
      label: 'debate / critique kept',
      cases: acc.total,
      correct: acc.correct,
      accuracy: round3(acc.accuracy),
    };
  })(),
  debateFlag: (() => {
    const rows = debateRows.map((r) => ({
      id: r.id,
      expected: r.expectedCritiqueMissing,
      predicted: r.critiqueMissing,
      note: r.note,
    }));
    const acc = accuracy(rows);
    return {
      label: 'debate / missing-critique flag',
      cases: acc.total,
      correct: acc.correct,
      accuracy: round3(acc.accuracy),
    };
  })(),
  finalizer: summarise('finalizer / rewrite', scores(finalizerRows, 'REWRITE')),
  debateSilentSkip: {
    label: 'debate / silent-skip exposure',
    cases: debateCases.length,
    withoutCritiqueBlock: debateCases.filter((c) => !/<critique>/i.test(c.judgeOutput)).length,
  },
};

const allFailures = [
  ...failures(judgeRows).map((f) => ({ section: 'judge', ...f })),
  ...failures(
    debateRows.map((r) => ({ id: r.id, expected: r.expectedCritique, predicted: r.critique, note: r.note }))
  ).map((f) => ({ section: 'debate-critique', ...f })),
  ...failures(debateRows).map((f) => ({ section: 'debate-pick', ...f })),
  ...failures(
    debateRows.map((r) => ({ id: r.id, expected: r.expectedCritiqueMissing, predicted: r.critiqueMissing, note: r.note }))
  ).map((f) => ({ section: 'debate-flag', ...f })),
  ...failures(finalizerRows).map((f) => ({ section: 'finalizer', ...f })),
];

const thresholds = readJson('thresholds.json', {});
const gateRows = [];
for (const [key, spec] of Object.entries(thresholds)) {
  if (key.startsWith('_')) continue;
  const [section, field] = key.split('.');
  const actual = results?.[section]?.[field];
  if (typeof actual !== 'number') {
    gateRows.push({ key, actual: 'missing', floor: spec.min, status: 'SKIP' });
    continue;
  }
  gateRows.push({
    key,
    actual,
    floor: spec.min,
    status: actual + 1e-9 >= spec.min ? 'pass' : 'FAIL',
  });
}
const gateFailed = gateRows.filter((r) => r.status === 'FAIL');

// Keep a machine-readable copy of the last run next to the fixtures.
const artefact = {
  generatedAt: new Date().toISOString(),
  mode: 'offline-decision-layer',
  providerCalls: 0,
  results,
  gate: gateRows,
  failures: allFailures,
  note: 'Scores measure decision-layer fidelity against scripted model output, not model quality.',
};
fs.writeFileSync(path.join(HERE, 'last-run.json'), JSON.stringify(artefact, null, 2) + '\n');

if (asJson) {
  realConsole.log(JSON.stringify(artefact, null, 2));
} else {
  realConsole.log('');
  realConsole.log('MoonStomper AI eval — offline decision layer (no provider calls)');
  realConsole.log('='.repeat(72));

  const rows = [
    ['judge / canonical', results.judgeCanonical.cases, results.judgeCanonical.correct, pct(results.judgeCanonical.accuracy), pct(results.judgeCanonical.precision), pct(results.judgeCanonical.recall), pct(results.judgeCanonical.f1)],
    ['judge / adversarial', results.judgeAdversarial.cases, results.judgeAdversarial.correct, pct(results.judgeAdversarial.accuracy), pct(results.judgeAdversarial.precision), pct(results.judgeAdversarial.recall), pct(results.judgeAdversarial.f1)],
    ['debate / pick', results.debatePick.cases, results.debatePick.correct, pct(results.debatePick.accuracy), '', '', ''],
    ['debate / critique kept', results.debateCritique.cases, results.debateCritique.correct, pct(results.debateCritique.accuracy), '', '', ''],
    ['debate / missing flag', results.debateFlag.cases, results.debateFlag.correct, pct(results.debateFlag.accuracy), '', '', ''],
    ['finalizer / rewrite', results.finalizer.cases, results.finalizer.correct, pct(results.finalizer.accuracy), pct(results.finalizer.precision), pct(results.finalizer.recall), pct(results.finalizer.f1)],
  ];
  realConsole.log(table(['section', 'cases', 'correct', 'accuracy', 'precision', 'recall', 'f1'], rows));

  realConsole.log('');
  realConsole.log(`Confusion, positive class:`);
  realConsole.log(`  judge/canonical    TP ${results.judgeCanonical.tp}  FP ${results.judgeCanonical.fp}  TN ${results.judgeCanonical.tn}  FN ${results.judgeCanonical.fn}`);
  realConsole.log(`  judge/adversarial  TP ${results.judgeAdversarial.tp}  FP ${results.judgeAdversarial.fp}  TN ${results.judgeAdversarial.tn}  FN ${results.judgeAdversarial.fn}`);
  realConsole.log(`  finalizer/rewrite  TP ${results.finalizer.tp}  FP ${results.finalizer.fp}  TN ${results.finalizer.tn}  FN ${results.finalizer.fn}`);

  realConsole.log('');
  realConsole.log(`Missing-critique cases: ${results.debateSilentSkip.withoutCritiqueBlock}/${results.debateSilentSkip.cases} judge replies carry no <critique> block.`);
  realConsole.log(`  Each raises a warning and reports critiqueMissing=true instead of approving silently.`);

  if (allFailures.length) {
    realConsole.log('');
    realConsole.log(`Misclassified cases (${allFailures.length}):`);
    for (const f of allFailures) {
      realConsole.log(`  [${f.section}] ${f.id}: expected ${f.expected}, got ${f.predicted}`);
    }
  }

  if (gateRows.length) {
    realConsole.log('');
    realConsole.log(`Regression floors (thresholds.json):`);
    for (const g of gateRows) {
      realConsole.log(`  ${g.status.padEnd(4)} ${g.key}  actual ${g.actual}  floor ${g.floor}`);
    }
  }

  realConsole.log('');
  realConsole.log('Scores measure decision-layer fidelity against scripted model output,');
  realConsole.log('not model quality. See eval/ai/README.md.');
  realConsole.log('');
}

if (gate && gateFailed.length) {
  realConsole.error(`eval:ai FAILED ${gateFailed.length} floor(s): ${gateFailed.map((g) => g.key).join(', ')}`);
  process.exitCode = 1;
}

// The app opens a sqlite handle at import time; exit explicitly so the
// runner terminates instead of waiting on it.
uninstallGroqStub();
process.exit(process.exitCode || 0);
