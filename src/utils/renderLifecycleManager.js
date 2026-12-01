import { suspendRenderService, resumeRenderService } from './renderApi.js';

export const RENDER_ACCOUNTS = [
  {
    id: 'moonstomper',
    name: 'MoonStomper (Render 1)',
    priority: 1,
    serviceId: process.env.RENDER_SERVICE_ID || process.env.RENDER_MOONSTOMPER_SERVICE_ID || process.env.RENDER_SERVICE_ID_1 || 'srv-d9vfhfu7bikc73dbt4kg',
    apiKey: process.env.RENDER_API_KEY || process.env.RENDER_API_KEY_1 || 'REMOVED-SECRET',
    url: 'https://moonstomper.onrender.com'
  },
  {
    id: 'moonstomper2',
    name: 'MoonStomper2 (Render 2)',
    priority: 2,
    serviceId: process.env.RENDER_SERVICE_ID_2 || process.env.RENDER_MOONSTOMPER2_SERVICE_ID || 'srv-da0m24u1egvs7392bnrg',
    apiKey: process.env.RENDER_API_KEY_2 || 'REMOVED-SECRET',
    url: 'https://moonstomper2.onrender.com'
  },
  {
    id: 'moonstomper3',
    name: 'MoonStomper3 (Render 3)',
    priority: 3,
    serviceId: process.env.RENDER_SERVICE_ID_3 || process.env.RENDER_MOONSTOMPER3_SERVICE_ID || 'srv-da0m4jbl550s73dq7aag',
    apiKey: process.env.RENDER_API_KEY_3 || 'REMOVED-SECRET',
    url: 'https://moonstomper3.onrender.com'
  },
  {
    id: 'moonstomper4',
    name: 'MoonStomper4 (Render 4)',
    priority: 4,
    serviceId: process.env.RENDER_SERVICE_ID_4 || process.env.RENDER_MOONSTOMPER4_SERVICE_ID || 'srv-da0m5r9t0dsc73a0gth0',
    apiKey: process.env.RENDER_API_KEY_4 || 'REMOVED-SECRET',
    url: 'https://moonstomper4.onrender.com'
  },
  {
    id: 'moonstomper5',
    name: 'MoonStomper5 (Render 5)',
    priority: 5,
    serviceId: process.env.RENDER_SERVICE_ID_5 || process.env.RENDER_MOONSTOMPER5_SERVICE_ID || 'srv-da0m705bedkc73b3ckc0',
    apiKey: process.env.RENDER_API_KEY_5 || 'REMOVED-SECRET',
    url: 'https://moonstomper5.onrender.com'
  },
  {
    id: 'moonstomper6',
    name: 'MoonStomper6 (Render 6)',
    priority: 6,
    serviceId: process.env.RENDER_SERVICE_ID_6 || process.env.RENDER_MOONSTOMPER6_SERVICE_ID || 'srv-da0m7n5bedkc73b3e63g',
    apiKey: process.env.RENDER_API_KEY_6 || 'REMOVED-SECRET',
    url: 'https://moonstomper6.onrender.com'
  }
];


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
    return { awakened: true, node: nextNode, alreadyWoken: true };
  }

  stagingWakeCache.add(nextNode.id);
  console.log(`[RenderLifecycle] ⚡ Node Priority ${currentPriority} reached 95% bandwidth. Waking Staging Node: ${nextNode.name} (${nextNode.serviceId})...`);

  try {

    if (nextNode.serviceId && nextNode.apiKey) {
      await resumeRenderService(nextNode.serviceId, nextNode.apiKey);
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

    return { awakened: true, node: nextNode };
  } catch (err) {
    console.error(`[RenderLifecycle] Failed to unsuspend staging node ${nextNode.name}:`, err.message);
    return { awakened: false, error: err.message, node: nextNode };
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
    if (!node.serviceId || !node.apiKey) continue;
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
  return await suspendRenderService(node.serviceId, node.apiKey);
}




export async function manualResumeNode(idOrPriority) {
  const node = getRenderAccount(idOrPriority);
  if (!node) throw new Error(`Node not found: ${idOrPriority}`);
  return await resumeRenderService(node.serviceId, node.apiKey);
}
