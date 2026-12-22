# AI eval harness (`npm run eval:ai`)

Offline, deterministic scoring for the parts of MoonStomper that turn a model's
answer into a decision. No provider calls, no API key, no token spend.

```bash
npm run eval:ai                # human-readable report, exits 1 if a floor drops
node eval/ai/run.mjs --json    # machine-readable, same numbers
node eval/ai/run.mjs --no-gate # report only, never fail
```

## What this measures — and what it does not

It measures **decision-layer fidelity**: given a model answer, does the code
produce the right decision? The provider is replaced by an in-process stub
(`lib/groq-stub.mjs`) that swaps `globalThis.fetch`, so the real, unmodified
modules run — `judgeMessageTrigger` and `runDebateMode`/`runFinalizerPass` —
but nothing leaves the machine. Every intercepted request is recorded, so a
case can also assert *which model* was asked.

It does **not** measure model quality. A stub cannot be smarter or dumber than
the text it is scripted to return, so nothing here says whether
`openai/gpt-oss-20b` is a good judge. Answering that needs recorded live
traffic, held as a separate exercise. Read every score below as "the code
handles the model's answer correctly", never "the bot is smart".

## Baseline, after PRJ-27 (2026-12-01)

| section | cases | correct | accuracy | precision | recall | f1 |
|---|---|---|---|---|---|---|
| judge / canonical | 20 | 20 | 100.0% | 100.0% | 100.0% | 100.0% |
| judge / adversarial | 10 | 10 | 100.0% | 100.0% | 100.0% | 100.0% |
| debate / pick | 10 | 10 | 100.0% | — | — | — |
| debate / critique kept | 10 | 10 | 100.0% | — | — | — |
| debate / missing flag | 10 | 10 | 100.0% | — | — | — |
| finalizer / rewrite | 10 | 10 | 100.0% | 100.0% | 100.0% | 100.0% |

## History: what the harness caught, and what changed

The first run (before the fixes) scored lower on purpose-built adversarial
cases. Those gaps are now closed; the table below is the record.

Re-measured on `main` (`3442039f`) on 2026-12-01 after production moved off the
release base: **all four defects reproduced identically**, so the fixes and the
floors carry over unchanged. The "before" column below is that main run.

| section | before | after |
|---|---|---|
| judge / canonical | 100.0% | 100.0% |
| judge / adversarial | 70.0% (P 57.1% / R 100%) | 100.0% |
| debate / pick | 80.0% | 100.0% |
| debate / critique kept | 100.0% | 100.0% |
| debate / missing flag | 40.0% (4/10) | 100.0% |
| finalizer / rewrite | 60.0% (P 33.3% / R 100%) | 100.0% |

**1. A denial read as a yes — `messageClassifier.js`.**
`result.includes('REPLY')` classified "Not reply", "I should not reply to
this" and "do not reply" as REPLY. Replaced by `parseJudgeVerdict()`: a REPLY
token wins only if a leading REPLY or a REPLY with no negation in the three
words before it; everything else fails closed. Cases `adv-02`, `adv-03`,
`adv-07`.

**2. Prose lost the debate pick — `criticPasses.js` (was 210-215).**
The old fallback needed `includes('B') && !includes('A')`, so "Candidate B is
better than A" defaulted to **A**. Replaced by `parseJudgePick()`: tag first,
then an explicit cue phrase ("candidate B", "choose B", "go with A"), then a
single standalone letter, then A. Cases `deb-04`, `deb-09`.

**3. Clean drafts were rewritten — `criticPasses.js` (was line 88).**
An exact `=== 'OK'` meant "ok.", "Okay", "No issues found." and a leaked
`<critique>OK</critique>` each paid for a rewrite call. Replaced by
`isCleanCritique()`, which normalises tags and punctuation and accepts the
common clean phrasings. Cases `fin-04`, `fin-08`, `fin-09`, `fin-10`.

**4. A missing critique was invisible — `criticPasses.js` (was 217-220).**
A judge reply with no `<critique>` block silently became `'OK'`, which the
finalizer reads as "approved" — so a malformed judge reply shipped the draft
unreviewed with no log line. `extractCritique()` now reports
`{ text, missing }`, `runDebateMode` warns on every run and returns
`critiqueMissing`, and the eval asserts that flag per case.

## Layout

```
eval/ai/
  run.mjs               entry point, computes and prints the report
  thresholds.json       regression floors; a drop exits 1
  last-run.json         machine-readable output of the most recent run
  lib/metrics.mjs       precision / recall / F1 / confusion, dependency-free
  lib/groq-stub.mjs     fetch replacement; records every request, blocks egress
  fixtures/judge.jsonl      reply-vs-ignore cases
  fixtures/debate.jsonl     debate judge pick + critique extraction
  fixtures/finalizer.jsonl  passthrough vs rewrite routing
```

## Adding a case

Append one JSON object per line to the relevant fixture file.

**`judge.jsonl`** — `family` is `canonical` (the model answers exactly) or
`adversarial` (the model answers naturally). `intent` and `expected` must agree;
the runner throws if they do not.

```json
{"id":"adv-11","family":"adversarial","intent":"IGNORE","content":"gg wp","recent":[],"modelSays":"Nope, not for me.","expected":"IGNORE","note":"casual decline"}
```

**`debate.jsonl`** — `expectedPick` is `A` or `B`; `expectedCritique` is the
exact string the code should hand the finalizer (`OK` when the judge said the
draft was clean); `expectedCritiqueMissing` is whether the reply carried a
`<critique>` block.

**`finalizer.jsonl`** — `expected` is `PASSTHROUGH` (no model call) or
`REWRITE` (one call).

Then run `npm run eval:ai`. If the new case legitimately scores lower, the
floor in `thresholds.json` is what changes — never the case.

## Thresholds

`thresholds.json` holds **regression floors**, now all `1.0` after PRJ-27.
Every one is achievable today, so any drop is a regression rather than an
accepted gap. A new case that exposes a real weakness will fail the gate —
that is the point; fix the code or lower the floor deliberately and say so.

## Notes

- **Side effect:** importing the app modules opens the memory database, so the
  first run creates `src/database/memory.db` — the app's own runtime path,
  already gitignored. The runner calls `initMemoryDb()` because the router's
  model-ranking read fails on an empty schema.
- The runner exits explicitly; the app holds an open sqlite handle that would
  otherwise keep the process alive.
- There is no live mode. If you want one later, it must be a separate script
  with its own explicit opt-in, so this harness can never spend money.

## Prompt test with a real model (`eval/ai/prompts.mjs`)

`run.mjs` above never calls a model. `prompts.mjs` does: it sends 26 messages
from `fixtures/prompts.jsonl` through the real gate, intent and chat code and
checks the decision, the reply and what was saved to memory. Run it before and
after changing a prompt, and keep the change only if the scores are no worse.

```bash
GROQ_API_KEY=... node eval/ai/prompts.mjs                 # the production models
node eval/ai/prompts.mjs --exec "node my-model.mjs"       # any other model
node eval/ai/prompts.mjs --src ../older-checkout/src      # older prompts
```

Results of the 2026-12-22 prompt rewrite, two runs each with identical scores.
No Groq key was available, so a different model (Muse Ember 1.1, low effort)
stood in for the production ones. Read them as a comparison of the prompts, not
as a measure of the live bot.

| section | cases | before | after |
|---|---|---|---|
| gate (REPLY or IGNORE) | 10 | 9 | 10 |
| intent and routing | 6 | 6 | 6 |
| chat reply and memory | 10 | 9 | 10 |

The chat case that failed before is a data bug: asked to forget one fact, the
bot deleted another, because the prompt numbered facts by relevance and the
memory code counted them in stored order.
