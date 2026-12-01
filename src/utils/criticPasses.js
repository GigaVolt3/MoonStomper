import { TEXT_MODEL_CHAIN, PRIMARY_MODEL, fetchWithTimeout, selectBestKey, GROQ_URL, callGroqAPIWithChain, executeRequest, cleanResponse, estimateTokens, readJsonWithDeadline } from './modelRouter.js';
import { incrementDailyModelUsage } from '../database/memoryDb.js';

const TAGGED_PICK = /<pick>\s*([AB])\s*<\/pick>/i;

const CUE_PICK =
  /\b(?:candidate|option|reply|response|draft|pick|choose|select|prefer|winner|go with|going with|should be)\b[^A-Za-z0-9]{0,14}([AB])\b/i;

// Symmetric comparatives ("better", "preferred") name the winner in the
// SUBJECT: "B is better than A" picks B. A generic cue would read the object
// instead, so this explicit pattern must run before CUE_PICK.
const SUBJECT_PICK =
  /\b([AB])\b\s+(?:is|seems|looks|reads|feels)\s+(?:much\s+|slightly\s+|clearly\s+|far\s+|probably\s+)?(?:better|stronger|preferred|cleaner|more accurate)\b/i;

export function parseJudgePick(judgeOutput) {
  const output = String(judgeOutput ?? '');

  const tagged = output.match(TAGGED_PICK);
  if (tagged) return tagged[1].toUpperCase();

  const subject = output.match(SUBJECT_PICK);
  if (subject) return subject[1].toUpperCase();

  const cued = output.match(CUE_PICK);
  if (cued) return cued[1].toUpperCase();

  const letters = [...new Set((output.match(/\b([AB])\b/gi) ?? []).map((letter) => letter.toUpperCase()))];
  if (letters.length === 1) return letters[0];

  return 'A';
}

export function isCleanCritique(critique) {
  const normalised = String(critique ?? '')
    .replace(/<\/?critique>/gi, ' ')
    .replace(/[*_`"'<>\u2018\u2019\u201c\u201d]/g, ' ')
    .replace(/[^A-Za-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (!normalised) return true;

  return /^(?:OK|OKAY|FINE|CLEAN|GOOD|LOOKS GOOD|NO ISSUES?(?: FOUND)?|NO PROBLEMS?(?: FOUND)?|NOTHING TO FIX)$/.test(
    normalised
  );
}

export function extractCritique(judgeOutput) {
  const output = String(judgeOutput ?? '').trim();
  if (!output) return { text: 'OK', missing: true };

  const block = output.match(/<critique>([\s\S]*?)<\/critique>/i);
  if (block) {
    const text = block[1].trim();
    return { text: text || 'OK', missing: false };
  }

  const labelled = output.match(/\bcritique\s*:\s*([\s\S]+)$/i);
  if (labelled) {
    const text = labelled[1].trim();
    if (text) return { text, missing: false };
  }

  return { text: 'OK', missing: true };
}

export function getArchitectModel() {
  const preferred = ['openai/gpt-oss-120b', 'qwen/qwen3.6-27b'];
  for (const m of preferred) {
    if (TEXT_MODEL_CHAIN.includes(m)) return m;
  }
  return PRIMARY_MODEL;
}

export function getCriticModel() {
  const preferred = ['openai/gpt-oss-120b', 'qwen/qwen3.6-27b'];
  for (const m of preferred) {
    if (TEXT_MODEL_CHAIN.includes(m)) return m;
  }
  return PRIMARY_MODEL;
}

export function getAlternativeThinkerModel() {
  const preferred = ['qwen/qwen3.6-27b', 'openai/gpt-oss-20b', 'groq/compound'];
  for (const m of preferred) {
    if (TEXT_MODEL_CHAIN.includes(m)) return m;
  }
  return PRIMARY_MODEL;
}

export function getSpeedRunnerModel() {
  return PRIMARY_MODEL;
}

export async function runCriticPass(draft, userPrompt, context, apiKey) {
  try {
    const criticPrompt = `You are a critical reviewer. A Discord bot just generated a draft reply to a user message. Your job is to identify any issues.

User message: "${userPrompt.slice(0, 400)}"

Bot draft reply:
"${draft.slice(0, 800)}"

Brief context: ${context.slice(0, 200)}

List ONLY real problems (max 3 short bullet points). If the draft is good, write "OK".
Focus on: factual errors, wrong assumptions, missing crucial info, unsafe advice, unclear phrasing.
Do NOT rewrite the reply. Only critique.`;

    const modelToUse = getCriticModel();
    const response = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelToUse,
        messages: [{ role: 'user', content: criticPrompt }],
        temperature: 0.3,
        max_tokens: 150
      })
    });

    if (!response.ok) {


      console.warn(`⚠️ [Critic Pass] HTTP ${response.status} — skipping critique, keeping draft.`);
      return 'OK';
    }
    const data = await readJsonWithDeadline(response);
    try { incrementDailyModelUsage(modelToUse); } catch (usageErr) { console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${modelToUse}:`, usageErr.message); }
    const critique = cleanResponse(data.choices?.[0]?.message?.content?.trim() || 'OK');
    console.log(`🔍 [Critic Pass] Result via "${modelToUse}": "${critique.slice(0, 120)}"`);
    return critique;
  } catch (err) {
    console.error('⚠️ [Critic Pass Error]:', err.message);
    return 'OK';
  }
}

export async function runFinalizerPass(draft, critique, userPrompt, systemPrompt, history, apiKey, modelChain, category) {
  try {
    const isCleanDraft = isCleanCritique(critique);

    if (isCleanDraft) {
      console.log(`✅ [Finalizer Pass] Critic approved draft — returning draft unchanged.`);
      return { text: draft, modelUsed: PRIMARY_MODEL };
    }

    const finalizerSystemPrompt = `${systemPrompt}

--- FINALIZER PASS ---
You are rewriting an existing draft reply to fix identified issues. Keep the tone, character, and length similar. Only fix the problems listed.`;

    const finalizerMessages = [
      { role: 'system', content: finalizerSystemPrompt },
      ...history.map(msg => ({
        role: msg.role,
        content: msg.role === 'user'
          ? `${msg.displayName || msg.username}: ${msg.content}`
          : msg.content
      })),
      { role: 'user', content: userPrompt },
      {
        role: 'user',
        content: `Original draft: "${draft.slice(0, 600)}"

Critic notes:
${critique}

Rewrite the reply fixing ONLY the identified issues. Output ONLY the final reply text — no XML tags, no preamble.`
      }
    ];

    console.log(`✏️ [Finalizer Pass] Rewriting draft based on critique...`);
    const estTokens = estimateTokens(finalizerSystemPrompt) + estimateTokens(draft) + estimateTokens(critique);
    const { content, model: modelUsed } = await callGroqAPIWithChain(finalizerMessages, modelChain, estTokens, category);
    const finalText = cleanResponse(content);
    console.log(`✅ [Finalizer Pass] Rewrite complete via "${modelUsed}".`);
    return { text: finalText, modelUsed };
  } catch (err) {
    console.error('⚠️ [Finalizer Pass Error] Falling back to draft:', err.message);
    return { text: draft, modelUsed: PRIMARY_MODEL };
  }
}

export async function runDebateMode(messages, keysPool, modelChain, estTokens, category) {
  console.log(`⚖️ [Debate Mode] Generating 2 candidate drafts in parallel...`);

  const keyA = selectBestKey(keysPool, 'debate-candidate-a');
  const keyB = selectBestKey(keysPool, 'debate-candidate-b', new Set([keyA.id]));

  const modelA = getArchitectModel();
  const modelB = getAlternativeThinkerModel();

  const [resultA, resultB] = await Promise.allSettled([
    executeRequest(messages, modelA, keyA.key, estTokens),
    executeRequest(messages, modelB, keyB.key, estTokens)
  ]);

  const candidateA = resultA.status === 'fulfilled' ? resultA.value : null;
  const candidateB = resultB.status === 'fulfilled' ? resultB.value : null;

  if (!candidateA && !candidateB) {
    throw new Error('[Debate Mode] Both candidates failed.');
  }

  if (!candidateA) {
    console.log('⚖️ [Debate Mode] Candidate A failed — using B.');
    return { content: candidateB.content, model: modelB, critique: 'OK', critiqueMissing: true, keyId: keyB.id, usedKeys: [keyA.id, keyB.id] };
  }

  if (!candidateB) {
    console.log('⚖️ [Debate Mode] Candidate B failed — using A.');
    return { content: candidateA.content, model: modelA, critique: 'OK', critiqueMissing: true, keyId: keyA.id, usedKeys: [keyA.id, keyB.id] };
  }

  let judgeKey = null;
  try {
    judgeKey = selectBestKey(keysPool, 'debate-judge', new Set([keyA.id, keyB.id]));
    const judgePrompt = `You are an AI judge and critic. Your job is to select the better reply to a user message, and provide a critique of the chosen reply to help improve it.

User message context (last message):
"${messages[messages.length - 1]?.content?.toString().slice(0, 400) || ''}"

Candidate A:
"${candidateA.content.slice(0, 800)}"

Candidate B:
"${candidateB.content.slice(0, 800)}"

First, evaluate both candidates. Choose the better one.
Second, critique the chosen candidate. Focus on: factual errors, wrong assumptions, missing crucial info, unsafe advice, or unclear phrasing. List at most 3 short bullet points of issues. If the chosen candidate is already good and needs no changes, write "OK".

Output format:
Your output MUST start with <pick> followed by either A or B, and </pick>.
Then, output <critique> followed by the bullet points of issues or "OK", and </critique>.
Example:
<pick>A</pick>
<critique>
- Point 1
- Point 2
</critique>`;

    const judgeModel = getCriticModel();
    const judgeResp = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${judgeKey.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: judgeModel,
        messages: [{ role: 'user', content: judgePrompt }],
        temperature: 0.1,
        max_tokens: 200
      })
    });

    if (judgeResp.ok) {
      const judgeData = await readJsonWithDeadline(judgeResp);
      try { incrementDailyModelUsage(judgeModel); } catch (usageErr) { console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${judgeModel}:`, usageErr.message); }
      const judgeOutput = judgeData.choices?.[0]?.message?.content?.trim() || '';
      console.log(`⚖️ [Debate Mode] Judge/Critic output via "${judgeModel}":\n${judgeOutput}`);

      const pick = parseJudgePick(judgeOutput);
      const { text: critique, missing: critiqueMissing } = extractCritique(judgeOutput);

      if (critiqueMissing) {
        console.warn(
          `⚠️ [Debate Mode] Judge reply carried no <critique> block (${judgeOutput.length} chars) — ` +
            `the finalizer would approve the draft UNREVIEWED. Treating the critique as missing.`
        );
      }

      if (pick === 'B') {
        console.log(`⚖️ [Debate Mode] Judge selected Candidate B (${modelB}) with critique: "${critique.slice(0, 100)}".`);
        return { content: candidateB.content, model: modelB, critique, critiqueMissing, keyId: keyB.id, usedKeys: [keyA.id, keyB.id, judgeKey.id] };
      } else {
        console.log(`⚖️ [Debate Mode] Judge selected Candidate A (${modelA}) with critique: "${critique.slice(0, 100)}".`);
        return { content: candidateA.content, model: modelA, critique, critiqueMissing, keyId: keyA.id, usedKeys: [keyA.id, keyB.id, judgeKey.id] };
      }
    }
  } catch (judgeErr) {
    console.warn('⚠️ [Debate Mode] Judge call failed — defaulting to Candidate A:', judgeErr.message);
  }

  console.log(`⚖️ [Debate Mode] Defaulted to Candidate A (${modelA}).`);
  const finishedKeys = [keyA.id, keyB.id];
  if (judgeKey) finishedKeys.push(judgeKey.id);
  return { content: candidateA.content, model: modelA, critique: 'OK', critiqueMissing: true, keyId: keyA.id, usedKeys: finishedKeys };
}
