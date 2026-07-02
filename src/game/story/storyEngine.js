import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { 
  getStoryNode, 
  createStoryNode, 
  getChildNodes, 
  getPlayerStory, 
  createPlayerStory, 
  updatePlayerStory,
  getPlayer
} from '../database/db.js';
import { generateCloudflareImage } from '../../utils/cloudflareAI.js';
import { getAPIKeysPool } from '../../utils/groqChat.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

function safeParseHistory(val) {
  try {
    return JSON.parse(val || '[]');
  } catch {
    return [];
  }
}

/**
 * Jaro-Winkler Syntactic String Similarity Algorithm
 */
function getJaroWinklerSimilarity(s1, s2) {
  s1 = (s1 || '').toLowerCase().trim();
  s2 = (s2 || '').toLowerCase().trim();
  if (s1 === s2) return 1.0;
  if (!s1 || !s2) return 0.0;

  const len1 = s1.length;
  const len2 = s2.length;
  const matchWindow = Math.floor(Math.max(len1, len2) / 2) - 1;

  const matches1 = new Array(len1).fill(false);
  const matches2 = new Array(len2).fill(false);

  let m = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, len2);
    for (let j = start; j < end; j++) {
      if (!matches2[j] && s1[i] === s2[j]) {
        matches1[i] = true;
        matches2[j] = true;
        m++;
        break;
      }
    }
  }

  if (m === 0) return 0.0;

  let t = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (matches1[i]) {
      while (!matches2[k]) k++;
      if (s1[i] !== s2[k]) t++;
      k++;
    }
  }
  t = t / 2;

  const jaro = (m / len1 + m / len2 + (m - t) / m) / 3;

  const p = 0.1;
  let l = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] === s2[i]) l++;
    else break;
  }

  return jaro + l * p * (1 - jaro);
}

/**
 * Select a key from the pool round-robin/randomly
 */
function selectKeyForStory() {
  const pool = getAPIKeysPool();
  if (pool.length === 0) {
    throw new Error("No Groq API Keys available in the pool. Configure GROQ_API_KEY in .env");
  }
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx];
}

/**
 * Helper to call Groq Chat Completion API
 */
async function callGroqAPI(messages, responseFormat = null, retries = 2) {
  let attempt = 0;
  let lastError;
  
  while (attempt <= retries) {
    const keyObj = selectKeyForStory();
    const apiKey = keyObj.key;

    const body = {
      model: 'llama-3.1-8b-instant',
      messages,
      temperature: 0.2 + (attempt * 0.1), // slightly increase temp on retries
      max_tokens: 800
    };

    if (responseFormat) {
      body.response_format = responseFormat;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000); // 12s timeout

    try {
      const response = await fetch(GROQ_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Groq API returned HTTP ${response.status}: ${errorText}`);
      }

      const data = await response.json();
      return data.choices[0].message.content;
    } catch (e) {
      clearTimeout(timeoutId);
      lastError = e;
      attempt++;
      if (attempt <= retries) {
        console.warn(`[Groq API] Attempt ${attempt} failed, retrying... (${e.message})`);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }
  throw lastError;
}

/**
 * Ensures the default canonical nodes are initialized in the story tree
 */
export async function initCanonicalStoryline() {
  let isStandalone = false;
  let gClient;
  try {
    const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
    if (isStandaloneTursoMode()) {
      isStandalone = true;
      gClient = getGameClient();
    }
  } catch (e) {}

  const checkAndCreateNode = async (nodeId, defaultNode) => {
    let exists = false;
    if (isStandalone && gClient) {
      try {
        const res = await gClient.execute({
          sql: 'SELECT COUNT(*) as count FROM story_nodes WHERE node_id = ?',
          args: [nodeId]
        });
        exists = res.rows[0] && (res.rows[0].count > 0 || res.rows[0].cnt > 0);
      } catch (err) {
        console.error(`Error checking node ${nodeId} existence on Turso:`, err.message);
      }
    } else {
      exists = !!getStoryNode(nodeId);
    }

    if (!exists) {
      createStoryNode(defaultNode);
      console.log(`✅ Initialized canonical story node: ${nodeId}`);
    }
  };

  // 1. Root Node (Depth 0)
  await checkAndCreateNode('root', {
    node_id: 'root',
    parent_id: null,
    action_taken: 'start',
    story_text: 'You open your eyes. The rustling leaves of Qinghe Forest filter the sunlight. A traveler lies wounded, gasping for breath. A bloodied pouch sits next to him.',
    image_url: '/generated_art/default_wuxia.png',
    choices: JSON.stringify([
      { label: '🤝 Tend to his wounds', value: 'tend_wounds' },
      { label: '💰 Steal his blooded pouch', value: 'steal_pouch' }
    ]),
    is_canonical: 1,
    depth: 0
  });

  // 2. Kaifeng Gates Node (Depth 1)
  await checkAndCreateNode('kaifeng_gates', {
    node_id: 'kaifeng_gates',
    parent_id: 'root',
    action_taken: 'travel_kaifeng',
    story_text: 'You arrive at the colossal walls of Kaifeng. The guards look tense. "State your business, cultivator! The city is under lockdown due to corrupted Qi leaks in the outskirts."',
    image_url: '/generated_art/default_wuxia.png',
    choices: JSON.stringify([
      { label: '📜 Present the Guard Token', value: 'present_token' },
      { label: '🪙 Pay the entry tax (100 Coins)', value: 'pay_tax' }
    ]),
    is_canonical: 1,
    depth: 1
  });

  // 3. Kaifeng Outskirts Rituals Node (Depth 2)
  await checkAndCreateNode('kaifeng_rituals', {
    node_id: 'kaifeng_rituals',
    parent_id: 'kaifeng_gates',
    action_taken: 'investigate_rituals',
    story_text: 'Investigating the leaks, you confront the Coffin Keeper Lord. He channels corrupted Qi into a massive ritual seal: "Worm of the earth, you are too late!"',
    image_url: '/generated_art/default_wuxia.png',
    choices: JSON.stringify([
      { label: '⚔️ Strike down the Coffin Lord!', value: 'fight_coffin_lord' },
      { label: '☯️ Use Qi Meridian Attunement', value: 'meridian_seal' }
    ]),
    is_canonical: 1,
    depth: 2
  });

  // 4. Kaifeng Town Square Node (Depth 3)
  await checkAndCreateNode('kaifeng_square', {
    node_id: 'kaifeng_square',
    parent_id: 'kaifeng_rituals',
    action_taken: 'enter_square',
    story_text: 'You enter Kaifeng Town Square, the bustling heart of the region. Merchants call out, cultivators trade secrets, and notices on the board offer new adventures. The corrupted seal is broken, and your name is whispered in respect.',
    image_url: '/generated_art/default_wuxia.png',
    choices: JSON.stringify([
      { label: '🌅 Restart Cultivation Journey', value: 'restart_journey' }
    ]),
    is_canonical: 1,
    depth: 3
  });
}

/**
 * Determines whether a custom action can be directly routed to an existing node,
 * mapped to an existing node while adjusting the narration text, or must spawn a new branch.
 */
export async function determineActionRouting(currentNodeId, actionText) {
  let children;
  let isStandalone = false;
  let gClient;
  try {
    const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
    if (isStandaloneTursoMode()) {
      isStandalone = true;
      gClient = getGameClient();
    }
  } catch (e) {}

  if (isStandalone && gClient) {
    try {
      const res = await gClient.execute({
        sql: 'SELECT * FROM story_nodes WHERE parent_id = ?',
        args: [currentNodeId]
      });
      children = res.rows;
    } catch (err) {
      console.error("Error fetching child nodes from Turso:", err.message);
      children = [];
    }
  } else {
    children = getChildNodes(currentNodeId);
  }

  if (children.length === 0) {
    return { decision: 'NEW_BRANCH' };
  }

  const normalizedAction = actionText.toLowerCase().trim();

  // 1. Syntactic Jaro-Winkler check (fast path)
  for (const child of children) {
    const similarity = getJaroWinklerSimilarity(normalizedAction, child.action_taken);
    if (similarity >= 0.85) {
      console.log(`🧭 [Action Router] Syntactic JW match! Similarity = ${similarity.toFixed(2)} | Action: "${child.action_taken}"`);
      return { decision: 'DIRECT_REDIRECT', matchedNode: child };
    }
  }

  // 2. Semantic LLM classification using Groq
  try {
    const options = children.map((c, idx) => `[Option ${idx}]: "${c.action_taken}"`).join('\n');
    const systemPrompt = `You are a player choice router for a branching Wuxia RPG.
The player has entered a custom action, and we want to see if it matches or is similar to any of the existing choice branches generated from this node:
${options}

Player's Custom Action: "${actionText}"

Analyze whether the custom action matches one of the options. Respond with one of three decisions:
- DIRECT_REDIRECT: The custom action is a direct synonym or semantically identical without adding any new details, actions, or tools (e.g. "help the guy" or "heal him" is a direct redirect to "🤝 Tend to his wounds").
  - Respond with the index of the matching option.
- REUSE_IMAGE_ADJUST_TEXT: The custom action shares the general intent of one of the options but introduces specific details, sub-steps, tools, or locations (e.g. "take the traveler home to check his wounds" or "clean his wounds with river water" has the general intent of "🤝 Tend to his wounds", but adds details like "home" or "river water"). Choose this so the engine can rewrite the narrative text to include these details while reusing the graphics and choices.
  - Respond with the index of the matching option.
- NEW_BRANCH: The custom action is completely different or introduces a new plot direction that cannot be mapped to any existing option.
  - Respond with index -1.

Respond ONLY with a JSON object in this format:
{
  "decision": "DIRECT_REDIRECT" | "REUSE_IMAGE_ADJUST_TEXT" | "NEW_BRANCH",
  "matchedIndex": -1
}`;

    const content = await callGroqAPI(
      [{ role: 'system', content: systemPrompt }],
      { type: 'json_object' }
    );

    const parsed = JSON.parse(content.trim());
    const decision = parsed.decision || 'NEW_BRANCH';
    const matchedIdx = typeof parsed.matchedIndex === 'number' ? parsed.matchedIndex : -1;

    if (matchedIdx >= 0 && matchedIdx < children.length) {
      const matchedNode = children[matchedIdx];
      console.log(`🧭 [Action Router] Semantic LLM decision: ${decision} | Option ${matchedIdx}: "${matchedNode.action_taken}"`);
      return { decision, matchedNode };
    }
  } catch (err) {
    console.warn("⚠️ [Action Router Error] Fallback to new branch:", err.message);
  }

  return { decision: 'NEW_BRANCH' };
}

/**
 * Checks if daily generation limits are exceeded in the cooldowns table
 */
function isDailyLimitExceeded(userId, dbInstance) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const key = `story_gen:${todayStr}`;
  
  const row = dbInstance.prepare('SELECT ends_at FROM cooldowns WHERE user_id = ? AND command_name = ?').get(userId, key);
  const currentCount = row ? row.ends_at : 0;
  
  return currentCount >= 20;
}

/**
 * Increments daily generation limits in the cooldowns table
 */
function incrementDailyLimit(userId, dbInstance) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const key = `story_gen:${todayStr}`;
  
  const row = dbInstance.prepare('SELECT ends_at FROM cooldowns WHERE user_id = ? AND command_name = ?').get(userId, key);
  const currentCount = row ? row.ends_at : 0;
  
  dbInstance.prepare(`
    INSERT INTO cooldowns (user_id, command_name, ends_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, command_name) DO UPDATE SET ends_at = excluded.ends_at
  `).run(userId, key, currentCount + 1);
}

// Background Story Pre-Generation Queue
const preGenQueue = [];
let activeWorkersCount = 0;
const MAX_CONCURRENT_WORKERS = 3;
const MAX_QUEUE_SIZE = 100;

/**
 * Adds a new choice path to the background pre-generation queue.
 */
function enqueuePreGenTask(task) {
  if (preGenQueue.length >= MAX_QUEUE_SIZE) {
    console.warn(`⚠️ [Story Pre-Gen Queue] Queue full (${MAX_QUEUE_SIZE}), rejecting task: "${task.actionText}"`);
    return;
  }
  const isDuplicate = preGenQueue.some(
    t => t.parentNodeId === task.parentNodeId && t.actionText === task.actionText
  );
  if (isDuplicate) return;

  preGenQueue.push(task);
  console.log(`📥 [Story Pre-Gen Queue] Enqueued choice: "${task.actionText}" (Parent: ${task.parentNodeId}). Queue size: ${preGenQueue.length}`);
  
  triggerPreGenWorkers();
}

/**
 * Triggers pre-generation workers up to the concurrency limit.
 */
function triggerPreGenWorkers() {
  while (activeWorkersCount < MAX_CONCURRENT_WORKERS && preGenQueue.length > 0) {
    activeWorkersCount++;
    const task = preGenQueue.shift();
    runPreGenTask(task).finally(() => {
      activeWorkersCount--;
      triggerPreGenWorkers();
    });
  }
}

/**
 * Processes a single pre-generation task.
 */
async function runPreGenTask(task) {
  const { parentNodeId, actionText, nextDepth } = task;

  try {
    const childNodeId = crypto.createHash('sha256').update(parentNodeId + actionText).digest('hex').slice(0, 16);
    
    let isStandalone = false;
    let gClient;
    try {
      const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
      if (isStandaloneTursoMode()) {
        isStandalone = true;
        gClient = getGameClient();
      }
    } catch (e) {}

    let existingNode;
    if (isStandalone && gClient) {
      try {
        const res = await gClient.execute({
          sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
          args: [childNodeId]
        });
        existingNode = res.rows[0];
      } catch (err) {
        console.error("Error reading child node from Turso in pre-gen worker:", err.message);
      }
    } else {
      existingNode = getStoryNode(childNodeId);
    }

    if (existingNode) {
      console.log(`ℹ️ [Story Pre-Gen Worker] Node ${childNodeId} already exists in DB. Skipping.`);
      return;
    }

    console.log(`⚙️ [Story Pre-Gen Worker] Generating node for choice: "${actionText}" (Parent: ${parentNodeId}, Depth: ${nextDepth})...`);
    
    let parentNode;
    if (isStandalone && gClient) {
      try {
        const res = await gClient.execute({
          sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
          args: [parentNodeId]
        });
        parentNode = res.rows[0];
      } catch (err) {
        console.error("Error reading parent node from Turso in pre-gen worker:", err.message);
      }
    } else {
      parentNode = getStoryNode(parentNodeId);
    }

    if (!parentNode) {
      console.warn(`⚠️ [Story Pre-Gen Worker] Parent node ${parentNodeId} not found. Skipping.`);
      return;
    }

    const isConvergenceNode = nextDepth >= 3;

    const systemPrompt = `You are a creative Wuxia RPG story engine.
Your task is to generate the next narrative segment based on the current scene and the player's action.

Current Scene:
"${parentNode.story_text}"

Player's Action:
"${actionText}"

Create the next story segment. It must follow these constraints:
1. Write in a rich, descriptive Wuxia/Jianghu style.
2. Keep the story text under 200 words.
3. Define 2-3 logical choice options for the player. Each option must have a clear "label" (text with an emoji prefix) and a unique "value" (simple slug, e.g. "fight_assassin").
4. Provide a detailed, high-quality, vivid image generation prompt (image_prompt) for Stable Diffusion. It must describe a clear and crisp scene. 
   To ensure absolute visual quality and character consistency:
   - Style: 'Beautiful Wuxia digital anime illustration, vibrant colors, clean fine lines, sharp focus, detailed scenery, masterpiece, 8k resolution.'
   - Protagonist consistency: If the main character (the player, a cultivator) is visible or mentioned in the action, always represent them as: 'a young Chinese cultivator, long black hair in a high ponytail, wearing clean white and light-blue flowing traditional robes, holding a steel sword'.
   - Avoid blurry scenery: The prompt must specify high-clarity settings, e.g., 'bright daylight, sunrays filtering through leaves, clear starry sky, glowing ambient light, highly detailed elements, sharp focus' rather than dark, foggy, or blurry scenes.
   - Do NOT include any negative terms, camera labels, or instructions in the image_prompt itself; just describe the scene positively.
${
  isConvergenceNode
    ? `5. IMPORTANT CONVERGENCE RULE: The story must resolve this branch and lead the player back to the Kaifeng Town Square. Do not create complex choices. Create exactly one choice button: "🏡 Enter Kaifeng Town Square" with value "enter_kaifeng_square".`
    : ''
}

Respond ONLY with a JSON object in this format:
{
  "story_text": "...",
  "image_prompt": "...",
  "choices": [
    { "label": "...", "value": "..." }
  ]
}`;

    const content = await callGroqAPI(
      [{ role: 'system', content: systemPrompt }],
      { type: 'json_object' }
    );

    let parsed;
    try {
      parsed = JSON.parse(content.trim());
    } catch (err) {
      console.error(`❌ [Story Pre-Gen Worker] JSON parse error for AI response:`, err.message);
      return;
    }

    const imagePrompt = parsed.image_prompt || `Wuxia scenery illustration: ${actionText}`;
    let imageUrl = await generateCloudflareImage(imagePrompt, childNodeId);

    const finalChoices = isConvergenceNode 
      ? [{ label: "🏡 Enter Kaifeng Town Square", value: "enter_kaifeng_square" }]
      : (parsed.choices || []);

    const newNode = {
      node_id: childNodeId,
      parent_id: parentNodeId,
      action_taken: actionText,
      story_text: parsed.story_text,
      image_url: imageUrl || '/generated_art/default_wuxia.png',
      choices: JSON.stringify(finalChoices),
      is_canonical: 0,
      convergence_node_id: isConvergenceNode ? 'kaifeng_square' : null,
      depth: nextDepth,
      created_at: Date.now()
    };

    createStoryNode(newNode);
    console.log(`✅ [Story Pre-Gen Worker] Successfully pre-generated and cached node: ${childNodeId}`);

  } catch (err) {
    console.error(`❌ [Story Pre-Gen Worker] Generation failed for "${actionText}":`, err.message);
  }
}

/**
 * Triggers asynchronous pre-generation of all options listed in the given node.
 */
export async function preGenerateChoicesForNode(node) {
  if (!node || !node.choices) return;
  
  let choices = [];
  try {
    choices = JSON.parse(node.choices);
  } catch (err) {
    console.error(`❌ [Story Pre-Gen] Failed to parse choices for node ${node.node_id}:`, err.message);
    return;
  }

  const nodeId = node.node_id;
  const depth = node.depth || 0;

  if (depth >= 3) {
    console.log(`ℹ️ [Story Pre-Gen] Node ${nodeId} at depth ${depth} is a convergence point. Skipping pre-generation.`);
    return;
  }

  console.log(`🔍 [Story Pre-Gen] Queueing choices for node ${nodeId} (depth ${depth})...`);

  let isStandalone = false;
  let gClient;
  try {
    const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
    if (isStandaloneTursoMode()) {
      isStandalone = true;
      gClient = getGameClient();
    }
  } catch (e) {}

  for (const choice of choices) {
    const childNodeId = crypto.createHash('sha256').update(nodeId + choice.label).digest('hex').slice(0, 16);
    let existingNode;
    if (isStandalone && gClient) {
      try {
        const res = await gClient.execute({
          sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
          args: [childNodeId]
        });
        existingNode = res.rows[0];
      } catch (err) {
        console.error("Error reading child node from Turso in pre-gen queue:", err.message);
      }
    } else {
      existingNode = getStoryNode(childNodeId);
    }

    if (existingNode) {
      console.log(`ℹ️ [Story Pre-Gen] Choice "${choice.label}" already cached as node ${childNodeId}. Skipping.`);
      continue;
    }

    enqueuePreGenTask({
      parentNodeId: nodeId,
      actionText: choice.label,
      nextDepth: depth + 1
    });
  }
}

/**
 * Core Dynamic Wuxia RPG Story Engine
 * Progresses the player to the next node by either matching an existing branch or generating a new one.
 */
export async function progressStory(userId, actionText) {
  // Ensure canonical nodes are ready
  await initCanonicalStoryline();

  let playerStory;
  let currentNode;
  let isStandalone = false;
  let gClient;
  try {
    const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
    if (isStandaloneTursoMode()) {
      isStandalone = true;
      gClient = getGameClient();
    }
  } catch (e) {}
  
  let player;
  try {
    if (isStandalone && gClient) {
      const pRes = await gClient.execute({ sql: 'SELECT * FROM players WHERE user_id = ?', args: [userId] });
      player = pRes.rows[0];
    } else {
      player = getPlayer(userId);
    }
  } catch (e) {}

  if (!player) {
    throw new Error('Player character not found. Please start your journey first.');
  }

  if (isStandalone && gClient) {
    try {
      const storyRes = await gClient.execute({
        sql: 'SELECT * FROM player_story WHERE user_id = ?',
        args: [userId]
      });
      playerStory = storyRes.rows[0];
      if (!playerStory) {
        await gClient.execute({
          sql: `INSERT OR REPLACE INTO player_story (user_id, current_node_id, history_nodes, last_platform, updated_at)
                VALUES (?, 'root', '[]', 'discord', ?)`,
          args: [userId, Date.now()]
        });
        const newStoryRes = await gClient.execute({
          sql: 'SELECT * FROM player_story WHERE user_id = ?',
          args: [userId]
        });
        playerStory = newStoryRes.rows[0];
      }
      const nodeRes = await gClient.execute({
        sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
        args: [playerStory.current_node_id]
      });
      currentNode = nodeRes.rows[0];
    } catch (err) {
      console.error("Error reading story state from Turso:", err.message);
    }
  } else {
    playerStory = getPlayerStory(userId);
    if (!playerStory) {
      playerStory = createPlayerStory(userId, 'root');
    }
    currentNode = getStoryNode(playerStory.current_node_id);
  }

  if (!currentNode) {
    throw new Error(`Current story node not found in database.`);
  }

  const currentNodeId = playerStory.current_node_id;

  // 1. Explicit Routing to Canonical Nodes (e.g. restart or entering square)
  if (actionText === 'enter_kaifeng_square' || actionText === 'restart_journey') {
    const targetNodeId = actionText === 'enter_kaifeng_square' ? 'kaifeng_square' : 'root';
    let targetNode;
    if (isStandalone && gClient) {
      try {
        const nodeRes = await gClient.execute({
          sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
          args: [targetNodeId]
        });
        targetNode = nodeRes.rows[0];
      } catch (err) {
        console.error("Error loading target node from Turso:", err.message);
      }
    } else {
      targetNode = getStoryNode(targetNodeId);
    }
    if (targetNode) {
      const history = safeParseHistory(playerStory.history_nodes);
      history.push(currentNodeId);
      updatePlayerStory(userId, {
        current_node_id: targetNodeId,
        history_nodes: JSON.stringify(history),
        updated_at: Date.now()
      });
      return targetNode;
    }
  }

  // 2. Rate Limit Check: Enforce daily generation cap (20 per day)
  const { db } = await import('../database/db.js');
  let dailyLimitExceeded = false;
  if (isStandalone && gClient) {
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const key = `story_gen:${todayStr}`;
      const rowRes = await gClient.execute({
        sql: 'SELECT ends_at FROM cooldowns WHERE user_id = ? AND command_name = ?',
        args: [userId, key]
      });
      const currentCount = rowRes.rows[0] ? rowRes.rows[0].ends_at : 0;
      dailyLimitExceeded = currentCount >= 20;
    } catch (err) {
      console.error("Error checking daily story limits on Turso:", err.message);
    }
  } else {
    dailyLimitExceeded = isDailyLimitExceeded(userId, db);
  }

  if (dailyLimitExceeded) {
    throw new Error("Daily generation limit reached. You can progress up to 20 story paths daily. Try again tomorrow!");
  }

  const doIncrementLimit = async () => {
    if (isStandalone && gClient) {
      try {
        const todayStr = new Date().toISOString().slice(0, 10);
        const key = `story_gen:${todayStr}`;
        const rowRes = await gClient.execute({
          sql: 'SELECT ends_at FROM cooldowns WHERE user_id = ? AND command_name = ?',
          args: [userId, key]
        });
        const currentCount = rowRes.rows[0] ? rowRes.rows[0].ends_at : 0;
        await gClient.execute({
          sql: `INSERT INTO cooldowns (user_id, command_name, ends_at)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id, command_name) DO UPDATE SET ends_at = excluded.ends_at`,
          args: [userId, key, currentCount + 1]
        });
      } catch (err) {
        console.error("Error incrementing daily story limit on Turso:", err.message);
      }
    } else {
      incrementDailyLimit(userId, db);
    }
  };

  // 3. Classify and route action
  const routing = await determineActionRouting(currentNodeId, actionText);

  if (routing.decision === 'DIRECT_REDIRECT' && routing.matchedNode) {
    const matchedNode = routing.matchedNode;
    const history = safeParseHistory(playerStory.history_nodes);
    history.push(currentNodeId);
    updatePlayerStory(userId, {
      current_node_id: matchedNode.node_id,
      history_nodes: JSON.stringify(history),
      updated_at: Date.now()
    });

    // Increment daily limit upon successful progress
    await doIncrementLimit();

    // Trigger pre-generation for the next level options
    await preGenerateChoicesForNode(matchedNode);

    return matchedNode;
  }

  if (routing.decision === 'REUSE_IMAGE_ADJUST_TEXT' && routing.matchedNode) {
    const matchedNode = routing.matchedNode;
    console.log(`🤖 [Story Engine] Reusing image and choices from node ${matchedNode.node_id}. Adjusting text...`);

    // Call Groq to rewrite the story text
    const rewritePrompt = `You are a creative Wuxia RPG story engine.
We are reusing an existing scene's visuals and choices for a player who performed a slightly custom action.

Original Scene Text:
"${matchedNode.story_text}"

Player's Custom Action:
"${actionText}"

Write a slightly adjusted story text (under 150 words) in descriptive Wuxia style. The scene outcome must remain the same as the original scene, but it must acknowledge the player's specific custom action details in the opening.

Respond ONLY with the rewritten story text. Do not include any JSON or markdown blocks.`;

    let adjustedText;
    try {
      adjustedText = await callGroqAPI([
        { role: 'user', content: rewritePrompt }
      ]);
      adjustedText = adjustedText.trim();
    } catch (err) {
      console.error("❌ [Story Engine] Text adjustment failed, falling back to original text:", err.message);
      adjustedText = matchedNode.story_text;
    }

    // Generate Node ID deterministically
    const nodeId = crypto.createHash('sha256').update(currentNodeId + actionText).digest('hex').slice(0, 16);
    const nextDepth = (currentNode.depth || 0) + 1;

    const newNode = {
      node_id: nodeId,
      parent_id: currentNodeId,
      action_taken: actionText,
      story_text: adjustedText,
      image_url: matchedNode.image_url,
      choices: matchedNode.choices, // reuse choices
      is_canonical: 0,
      convergence_node_id: matchedNode.convergence_node_id,
      depth: nextDepth,
      created_at: Date.now()
    };

    createStoryNode(newNode);

    const history = safeParseHistory(playerStory.history_nodes);
    history.push(currentNodeId);
    updatePlayerStory(userId, {
      current_node_id: nodeId,
      history_nodes: JSON.stringify(history),
      updated_at: Date.now()
    });

    // Increment daily limit upon successful progress
    await doIncrementLimit();

    // Trigger pre-generation for the next level options
    await preGenerateChoicesForNode(newNode);

    return newNode;
  }

  // 4. Generate New Story Node using Groq
  const nextDepth = (currentNode.depth || 0) + 1;
  const isConvergenceNode = nextDepth >= 3; // Enforce convergence at depth 3 back to Kaifeng Town Square

  const systemPrompt = `You are a creative Wuxia RPG story engine.
Your task is to generate the next narrative segment based on the current scene and the player's action.

Current Scene:
"${currentNode.story_text}"

Player's Action:
"${actionText}"

Create the next story segment. It must follow these constraints:
1. Write in a rich, descriptive Wuxia/Jianghu style.
2. Keep the story text under 200 words.
3. Define 2-3 logical choice options for the player. Each option must have a clear "label" (text with an emoji prefix) and a unique "value" (simple slug).
4. Provide a detailed, high-quality, vivid image generation prompt (image_prompt) for Stable Diffusion. 
   To ensure STRICT visual continuity between scenes, you MUST adhere to these rules:
   - Protagonist: ALWAYS include 'young Chinese cultivator, long black hair high ponytail, white and light-blue flowing robes, steel sword'.
   - NPCs & Items: Retain EXACT visual descriptions of NPCs and items from previous scenes. (e.g., 'wounded traveler in torn brown robes with a glowing blue lotus symbol on his forehead'). Do not change their clothes or appearance.
   - Location Continuity: Explicitly restate the exact environmental description of the current location unless the player travels. (e.g., 'lush green bamboo forest, misty sunlight' or 'ancient stone bridge').
   - Consistency: Ensure the exact same descriptive tokens for characters and places are reused so the AI generator keeps them identical.
   - Style: End the prompt with 'Beautiful Wuxia digital anime illustration, vibrant colors, clean fine lines, sharp focus, masterpiece'.
${
  isConvergenceNode
    ? `5. IMPORTANT CONVERGENCE RULE: The story must resolve this branch and lead the player back to the Kaifeng Town Square. Do not create complex choices. Create exactly one choice button: "🏡 Enter Kaifeng Town Square" with value "enter_kaifeng_square".`
    : ''
}

Respond ONLY with a JSON object in this format:
{
  "story_text": "...",
  "image_prompt": "...",
  "choices": [
    { "label": "...", "value": "..." }
  ]
}`;

  console.log(`🤖 [Story Engine] Generating new node at depth ${nextDepth}...`);
  const content = await callGroqAPI(
    [{ role: 'system', content: systemPrompt }],
    { type: 'json_object' }
  );

  let parsed;
  try {
    parsed = JSON.parse(content.trim());
  } catch (err) {
    throw new Error("Failed to parse AI story response. Please try again.");
  }

  // Generate Node ID as a hash of parent + action to keep it deterministic
  const nodeId = crypto.createHash('sha256').update(currentNodeId + actionText).digest('hex').slice(0, 16);

  const imagePrompt = parsed.image_prompt || `Wuxia scenery illustration: ${actionText}`;

  // Create Story Node in DB with temporary placeholder image
  const finalChoices = isConvergenceNode 
    ? [{ label: "🏡 Enter Kaifeng Town Square", value: "enter_kaifeng_square" }]
    : (parsed.choices || []);

  const newNode = {
    node_id: nodeId,
    parent_id: currentNodeId,
    action_taken: actionText,
    story_text: parsed.story_text,
    image_url: '/generated_art/default_wuxia.png',
    choices: JSON.stringify(finalChoices),
    is_canonical: 0,
    convergence_node_id: isConvergenceNode ? 'kaifeng_square' : null,
    depth: nextDepth,
    created_at: Date.now()
  };

  createStoryNode(newNode);

  // Background task to generate image without blocking the player
  generateCloudflareImage(imagePrompt, nodeId).then(imageUrl => {
    if (imageUrl) {
      newNode.image_url = imageUrl;
      createStoryNode(newNode); // Upsert with new image URL
      
      // Notify dashboard clients if running in the same process
      import('../../dashboard/server.js').then(({ broadcastWS }) => {
        if (typeof broadcastWS === 'function') {
          broadcastWS({ event: 'story_update', userId, nodeId });
        }
      }).catch(() => {});
    }
  }).catch(e => console.error("Async image generation failed:", e.message));

  // Update Player Story Progress
  const history = safeParseHistory(playerStory.history_nodes);
  history.push(currentNodeId);
  updatePlayerStory(userId, {
    current_node_id: nodeId,
    history_nodes: JSON.stringify(history),
    updated_at: Date.now()
  });

  // Increment daily limit upon successful progress
  await doIncrementLimit();

  // Trigger pre-generation for the next level options
  await preGenerateChoicesForNode(newNode);

  return newNode;
}
