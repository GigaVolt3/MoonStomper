import resourceManager from './resourceManager.js';

const BATCH_SIZE = 10;
const commandQueue = [];
let activeWorkers = 0;
let workerSlots = 1;

resourceManager.on('workerChange', (count) => { workerSlots = count; });

export function enqueueCommand(taskFn, onError, priority = 'normal') {
  const max = resourceManager.getConfig().queue.maxSize;
  if (commandQueue.length >= max) {
    console.warn(`[CommandQueue] Queue full (${max}), dropping command`);
    return;
  }
  commandQueue.push({ taskFn, onError, priority });
  resourceManager.queueLength = commandQueue.length;
  drain();
}

async function drain() {
  while (commandQueue.length > 0 && activeWorkers < workerSlots) {
    if (resourceManager.emergency) {
      const critIdx = commandQueue.findIndex(t => t.priority === 'critical');
      if (critIdx === -1) break;
    }

    const task = commandQueue.shift();
    resourceManager.queueLength = commandQueue.length;
    activeWorkers++;

    processTask(task).finally(() => {
      activeWorkers--;
      if (commandQueue.length > 0) setImmediate(drain);
    });
  }
}

async function processTask(task) {
  try {
    await task.taskFn();
  } catch (err) {
    if (task.onError) {
      try { await task.onError(err); }
      catch (cbErr) { console.error("❌ [CommandQueue] Error callback failed:", cbErr); }
    } else {
      console.error("❌ [CommandQueue] Unhandled task error:", err);
    }
  }

  // Batch + yield: after every BATCH_SIZE completed tasks, yield to event loop
  const completedInDrain = activeWorkers; // approximate
  if (completedInDrain % BATCH_SIZE === 0) {
    await new Promise(r => setImmediate(r));
  }
}

export function getQueueStats() {
  return {
    length: commandQueue.length,
    activeWorkers,
    workerSlots,
    batchSize: BATCH_SIZE,
    zone: resourceManager.zone,
  };
}
