// Runs the real prompts against a real model on a small set of messages with
// expected results. Use it before and after changing a prompt.
//
//   GROQ_API_KEY=... node eval/ai/prompts.mjs            the models used in production
//   node eval/ai/prompts.mjs --exec "node my-model.mjs"  any other model: the command gets
//                                                        {model, messages} as JSON on stdin
//                                                        and prints the answer
//   --src <folder>     load the code from another folder, such as an older checkout
//   --area gate|intent|chat   --jobs 4   --out result.json
//
// The database is a temporary file. Nothing is sent to Discord.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const src = path.resolve(option('--src', path.join(HERE, '../../src')));
const exec = option('--exec', null);
const area = option('--area', null);
const jobs = Number(option('--jobs', 4));
const out = option('--out', null);

if (!exec && !process.env.GROQ_API_KEY) {
  console.error('Set GROQ_API_KEY, or pass --exec "<command>".');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-prompts-'));
process.env.MEM_DB_PATH = path.join(tmp, 'memory.db');
process.env.NODE_ENV = 'test';
process.env.GROQ_API_KEY ||= 'gsk_eval_never_sent';

const INTENT = JSON.stringify({ category: 'general', emotion: 'serious', routing_mode: 'FAST', complexity: 1, needs_context: true, needs_memory: true, confidence: 0.9 });

function runCommand(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(exec, { shell: true, stdio: ['pipe', 'pipe', 'inherit'] });
    let text = '';
    child.stdout.on('data', (chunk) => { text += chunk; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(text.trim()) : reject(new Error(`command exited with ${code}`))));
    child.stdin.end(JSON.stringify(request));
  });
}

// The chat cases test the chat prompt, so the labelling call before it gets a fixed answer.
let fixedIntent = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  if (!url.includes('api.groq.com') || !url.endsWith('/chat/completions')) throw new Error('outside calls are off in this test');
  const body = JSON.parse(init.body);
  const isIntent = body.response_format?.type === 'json_object';
  if (exec || (fixedIntent && isIntent)) {
    const content = fixedIntent && isIntent ? INTENT : await runCommand({ model: body.model, messages: body.messages });
    return Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { total_tokens: 1 } });
  }
  return realFetch(input, init);
};

const load = (file) => import(pathToFileURL(path.join(src, file)).href);
const log = console.log;
console.log = console.warn = console.error = () => {};
const db = await load('database/memoryDb.js');
await db.initMemoryDb();
const { judgeMessageTrigger, analyzeMessageIntent } = await load('utils/messageClassifier.js');
const { generateChatResponse, getAPIKeysPool } = await load('utils/groqChat.js');

const has = (list, pattern) => list.some((text) => new RegExp(pattern, 'i').test(text));

async function runCase(c, index) {
  if (c.area === 'gate') {
    const got = await judgeMessageTrigger({ author: c.author, content: c.content }, c.recent, getAPIKeysPool());
    return { got, problems: got === c.expect ? [] : [`expected ${c.expect}`] };
  }
  if (c.area === 'intent') {
    const got = await analyzeMessageIntent(c.content, process.env.GROQ_API_KEY);
    const problems = Object.entries(c.expect).filter(([key, allowed]) => !allowed.includes(got[key])).map(([key, allowed]) => `${key}: expected ${allowed}, got ${got[key]}`);
    return { got: { routing_mode: got.routing_mode, category: got.category }, problems };
  }

  const userId = String(200000000000000000n + BigInt(index));
  const guildId = `guild-${index}`;
  db.saveUserMemoryList(userId, c.facts ?? []);
  db.saveServerMemoryList(guildId, c.serverFacts ?? []);
  const answer = await generateChatResponse(userId, { username: 'ann', displayName: c.displayName ?? 'Ann' }, `channel-${index}`, c.prompt, [], 'Test Guild', false, null, 'text', true, false, guildId);
  const text = answer.text ?? '';
  const facts = db.getUserMemoryList(userId);
  const serverFacts = db.getServerMemoryList(guildId);
  const e = c.expect;
  const problems = [];
  if (e.replies && (!text.trim() || text === '[IGNORE]' || answer.modelUsed === 'fallback-static')) problems.push('no reply');
  if (e.maxChars && text.length > e.maxChars) problems.push(`reply of ${text.length} characters`);
  for (const p of e.must ?? []) if (!has([text], p)) problems.push(`reply lacks "${p}"`);
  for (const p of e.mustNot ?? []) if (has([text], p)) problems.push(`reply contains "${p}"`);
  for (const p of e.notExactly ?? []) if (text.replace(/\W/g, '') === p) problems.push(`reply is just "${p}"`);
  for (const f of e.factsKeep ?? []) if (!facts.includes(f)) problems.push(`lost fact "${f}"`);
  for (const f of e.factsGone ?? []) if (facts.includes(f)) problems.push(`kept fact "${f}"`);
  for (const p of e.factsMatch ?? []) if (!has(facts, p)) problems.push(`no fact about "${p}"`);
  for (const p of e.factsNotMatch ?? []) if (has(facts, p)) problems.push(`saved a fact about "${p}"`);
  for (const f of e.serverFactsKeep ?? []) if (!serverFacts.includes(f)) problems.push(`lost server fact "${f}"`);
  return { got: { text, facts, serverFacts }, problems };
}

const cases = fs.readFileSync(path.join(HERE, 'fixtures/prompts.jsonl'), 'utf8').split(/\r?\n/).filter((l) => l.trim())
  .map((l, index) => ({ ...JSON.parse(l), index })).filter((c) => !area || c.area === area);
const results = [];

async function runAll(list) {
  const queue = [...list];
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      try {
        results.push({ id: c.id, area: c.area, ...(await runCase(c, c.index)) });
      } catch (err) {
        results.push({ id: c.id, area: c.area, got: null, problems: [`error: ${err.message}`] });
      }
    }
  }));
}
await runAll(cases.filter((c) => c.area !== 'chat'));
fixedIntent = true;
await runAll(cases.filter((c) => c.area === 'chat'));

results.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
for (const name of ['gate', 'intent', 'chat']) {
  const list = results.filter((r) => r.area === name);
  if (list.length) log(`${name.padEnd(7)} ${list.filter((r) => !r.problems.length).length}/${list.length}`);
}
for (const r of results.filter((x) => x.problems.length)) log(`  ${r.id}: ${r.problems.join('; ')}`);
if (out) fs.writeFileSync(out, JSON.stringify(results, null, 2));
process.exit(0);
