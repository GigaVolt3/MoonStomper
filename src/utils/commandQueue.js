/**
 * A centralized queue for processing Discord interactions sequentially.
 * Prevents the Node.js event loop from freezing on a single vCore server
 * when multiple heavy interactions (like RPG battles or API calls) occur simultaneously.
 */

const commandQueue = [];
const MAX_QUEUE_SIZE = 1000;
let isProcessing = false;

/**
 * Pushes a new interaction execution task into the queue.
 * @param {Function} taskFn An async function that executes the command logic.
 * @param {Function} onError An error callback if the task fails.
 */
export function enqueueCommand(taskFn, onError) {
  if (commandQueue.length >= MAX_QUEUE_SIZE) {
    console.warn(`[CommandQueue] Queue full (${MAX_QUEUE_SIZE}), dropping command`);
    return;
  }
  commandQueue.push({ taskFn, onError });
  
  if (!isProcessing) {
    processQueue();
  }
}

/**
 * Processes the queue sequentially, yielding the event loop between tasks.
 */
async function processQueue() {
  if (isProcessing) return;
  isProcessing = true;

  while (commandQueue.length > 0) {
    const { taskFn, onError } = commandQueue.shift();

    try {
      await taskFn();
    } catch (err) {
      if (onError) {
        try {
          await onError(err);
        } catch (callbackErr) {
          console.error("❌ [CommandQueue] Error in onError callback:", callbackErr);
        }
      } else {
        console.error("❌ [CommandQueue] Unhandled task error:", err);
      }
    }

    // Yield the event loop to allow Node.js to answer ping/pongs and WebSockets
    // between processing heavy tasks.
    await new Promise(resolve => setTimeout(resolve, 10));
  }

  isProcessing = false;
}
