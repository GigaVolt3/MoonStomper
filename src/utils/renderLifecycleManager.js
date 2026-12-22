import { suspendRenderService, resumeRenderService } from './renderApi.js';

function firstEnvValue(env, names) {
  for (const name of names) {
    const value = env[name];
    if (value) return value;
  }
  return null;
}

export function buildRenderAccounts(env = process.env) {
  return [
    {
      id: 'moonstomper',
      name: 'MoonStomper (Render 1)',
      priority: 1,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID', 'RENDER_MOONSTOMPER_SERVICE_ID', 'RENDER_SERVICE_ID_1']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY', 'RENDER_API_KEY_1']),
      url: 'https://moonstomper.onrender.com'
    },
    {
      id: 'moonstomper2',
      name: 'MoonStomper2 (Render 2)',
      priority: 2,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID_2', 'RENDER_MOONSTOMPER2_SERVICE_ID']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY_2']),
      url: 'https://moonstomper2.onrender.com'
    },
    {
      id: 'moonstomper3',
      name: 'MoonStomper3 (Render 3)',
      priority: 3,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID_3', 'RENDER_MOONSTOMPER3_SERVICE_ID']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY_3']),
      url: 'https://moonstomper3.onrender.com'
    },
    {
      id: 'moonstomper4',
      name: 'MoonStomper4 (Render 4)',
      priority: 4,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID_4', 'RENDER_MOONSTOMPER4_SERVICE_ID']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY_4']),
      url: 'https://moonstomper4.onrender.com'
    },
    {
      id: 'moonstomper5',
      name: 'MoonStomper5 (Render 5)',
      priority: 5,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID_5', 'RENDER_MOONSTOMPER5_SERVICE_ID']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY_5']),
      url: 'https://moonstomper5.onrender.com'
    },
    {
      id: 'moonstomper6',
      name: 'MoonStomper6 (Render 6)',
      priority: 6,
      serviceId: firstEnvValue(env, ['RENDER_SERVICE_ID_6', 'RENDER_MOONSTOMPER6_SERVICE_ID']),
      apiKey: firstEnvValue(env, ['RENDER_API_KEY_6']),
      url: 'https://moonstomper6.onrender.com'
    }
  ];
}

export const RENDER_ACCOUNTS = buildRenderAccounts();

export function missingRenderCredentialsError(account) {
  const keyVar = account.priority === 1 ? 'RENDER_API_KEY (or RENDER_API_KEY_1)' : `RENDER_API_KEY_${account.priority}`;
  const svcVar = account.priority === 1
    ? 'RENDER_SERVICE_ID (or RENDER_MOONSTOMPER_SERVICE_ID / RENDER_SERVICE_ID_1)'
    : `RENDER_SERVICE_ID_${account.priority} (or RENDER_MOONSTOMPER${account.priority}_SERVICE_ID)`;
  return new Error(
    `${account.name}: Render credentials missing — set ${keyVar} and ${svcVar} in the environment. ` +
    'Committed fallback keys were removed, so the Render API is not called until the real values are configured.'
  );
}


export const OTHER_NODES = [
  {
    id: 'local',
    name: 'Local Dev Host',
    priority: 100,
    url: ''
  }
];

let isRolloverInProgress = false;
const stagingWakeCache = new Set();




function publicRenderNode(node) {
  if (!node) return null;
  return { id: node.id, name: node.name, priority: node.priority, url: node.url };
}

export function getRenderAccount(idOrPriority) {
  if (typeof idOrPriority === 'number') {
    return RENDER_ACCOUNTS.find(a => a.priority === idOrPriority) || null;
  }
  return RENDER_ACCOUNTS.find(a => a.id === idOrPriority || a.priority === parseInt(idOrPriority, 10)) || null;
}





export async function wakeNextStagingNode(currentPriority = 1) {
  const nextPriority = (parseInt(currentPriority, 10) || 1) + 1;
  const nextNode = getRenderAccount(nextPriority);

  if (!nextNode) {
    console.log(`[RenderLifecycle] No next Render node for priority ${currentPriority} (next would be ${nextPriority}).`);
    return { awakened: false, reason: 'no_next_render_node' };
  }

  if (stagingWakeCache.has(nextNode.id)) {
    return { awakened: true, node: publicRenderNode(nextNode), alreadyWoken: true };
  }

  if (!nextNode.serviceId || !nextNode.apiKey) {
    const credErr = missingRenderCredentialsError(nextNode);
    console.error(`[RenderLifecycle] Refusing to wake staging node. ${credErr.message}`);
    return { awakened: false, reason: 'missing_render_credentials', error: credErr.message, node: publicRenderNode(nextNode) };
  }

  stagingWakeCache.add(nextNode.id);
  console.log(`[RenderLifecycle] ⚡ Node Priority ${currentPriority} reached 95% bandwidth. Waking Staging Node: ${nextNode.name} (${nextNode.serviceId})...`);

  try {

    if (nextNode.serviceId && nextNode.apiKey) {
      try {
        await resumeRenderService(nextNode.serviceId, nextNode.apiKey);
      } catch (err) {
        // Not awake, so the next attempt must try again.
        stagingWakeCache.delete(nextNode.id);
        throw err;
      }
      console.log(`[RenderLifecycle] ✅ Successfully unsuspended ${nextNode.name} via Render API.`);
    }


    if (nextNode.url) {
      setTimeout(async () => {
        try {
          console.log(`[RenderLifecycle] Pre-warming ${nextNode.url}/health...`);
          await fetch(`${nextNode.url}/health`, {
            signal: AbortSignal.timeout(10000),
            headers: { 'User-Agent': 'MoonStomper-Staging-Wake/1.0' }
          });
        } catch (e) {
          console.warn(`[RenderLifecycle] Staging pre-warm ping error for ${nextNode.url}: ${e.message}`);
        }
      }, 3000);
    }


    try {
      const { notifyOwner } = await import('./syncManager.js');
      await notifyOwner('STAGING_NODE_WOKEN', {
        currentPriority,
        nextPriority: nextNode.priority,
        nextNodeName: nextNode.name,
        nextNodeUrl: nextNode.url
      });
    } catch {}

    return { awakened: true, node: publicRenderNode(nextNode) };
  } catch (err) {
    console.error(`[RenderLifecycle] Failed to unsuspend staging node ${nextNode.name}:`, err.message);
    return { awakened: false, error: err.message, node: publicRenderNode(nextNode) };
  }
}







export async function handleMonthRolloverClusterReset() {
  if (isRolloverInProgress) return { running: true };
  isRolloverInProgress = true;
  stagingWakeCache.clear();

  console.log('[RenderLifecycle] 📅 Billing month rollover detected! Reconciling cluster suspension states...');

  const results = [];
  try {

    const render1 = getRenderAccount(1);
    if (render1 && render1.serviceId && render1.apiKey) {
      try {
        await resumeRenderService(render1.serviceId, render1.apiKey);
        results.push({ id: render1.id, action: 'resumed', success: true });
        console.log(`[RenderLifecycle] ✅ Render 1 (${render1.name}) resumed as Primary.`);
      } catch (err) {
        results.push({ id: render1.id, action: 'resumed', success: false, error: err.message });
      }
    } else if (render1) {
      const credErr = missingRenderCredentialsError(render1);
      console.error(`[RenderLifecycle] ${credErr.message}`);
      results.push({ id: render1.id, action: 'resumed', success: false, error: credErr.message });
    }


    const standbyNodes = RENDER_ACCOUNTS.filter(a => a.priority > 1 && a.priority <= 6);
    for (const node of standbyNodes) {
      if (node.serviceId && node.apiKey) {
        try {
          await suspendRenderService(node.serviceId, node.apiKey);
          results.push({ id: node.id, action: 'suspended', success: true });
          console.log(`[RenderLifecycle] 💤 Standby Node ${node.name} suspended.`);
        } catch (err) {
          results.push({ id: node.id, action: 'suspended', success: false, error: err.message });
        }
      } else {
        const credErr = missingRenderCredentialsError(node);
        console.error(`[RenderLifecycle] ${credErr.message}`);
        results.push({ id: node.id, action: 'suspended', success: false, error: credErr.message });
      }
    }


    try {
      const { notifyOwner } = await import('./syncManager.js');
      await notifyOwner('MONTH_ROLLOVER_RESET', { results });
    } catch {}
  } finally {
    isRolloverInProgress = false;
  }

  return { success: true, results };
}






export async function reconcileClusterSuspensions(activePriority = 1, stagingPriority = null) {
  const actions = [];
  for (const node of RENDER_ACCOUNTS) {
    if (!node.serviceId || !node.apiKey) {
      const credErr = missingRenderCredentialsError(node);
      console.error(`[RenderLifecycle] ${credErr.message}`);
      actions.push({ id: node.id, error: credErr.message });
      continue;
    }
    const shouldBeActive = node.priority === activePriority || node.priority === stagingPriority;
    try {
      if (shouldBeActive) {
        await resumeRenderService(node.serviceId, node.apiKey);
        actions.push({ id: node.id, state: 'resumed' });
      } else {
        await suspendRenderService(node.serviceId, node.apiKey);
        actions.push({ id: node.id, state: 'suspended' });
      }
    } catch (e) {
      actions.push({ id: node.id, error: e.message });
    }
  }
  return actions;
}




export async function manualSuspendNode(idOrPriority) {
  const node = getRenderAccount(idOrPriority);
  if (!node) throw new Error(`Node not found: ${idOrPriority}`);
  if (!node.serviceId || !node.apiKey) throw missingRenderCredentialsError(node);
  return await suspendRenderService(node.serviceId, node.apiKey);
}




export async function manualResumeNode(idOrPriority) {
  const node = getRenderAccount(idOrPriority);
  if (!node) throw new Error(`Node not found: ${idOrPriority}`);
  if (!node.serviceId || !node.apiKey) throw missingRenderCredentialsError(node);
  return await resumeRenderService(node.serviceId, node.apiKey);
}
