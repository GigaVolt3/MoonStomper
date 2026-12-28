import { Worker } from 'worker_threads';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerPath = path.join(__dirname, 'imageWorker.js');

let worker = null;
let taskIdCounter = 0;
const pendingTasks = new Map();

function drainPendingTasks(err) {
  for (const [, task] of pendingTasks) {
    task.reject(err);
  }
  pendingTasks.clear();
}

function initWorker() {
  if (worker) return;
  worker = new Worker(workerPath);
  const current = worker;
  worker.on('message', (result) => {
    const task = pendingTasks.get(result.id);
    if (task) {
      if (result.success) {
        task.resolve(result.data);
      } else {
        task.reject(new Error(result.error));
      }
      pendingTasks.delete(result.id);
    }
  });
  worker.on('error', (err) => {
    console.error('Image Worker Error:', err);

    // A late error from a replaced worker must not fail the new worker's images.
    if (worker !== current) return;
    drainPendingTasks(new Error('Image worker crashed: ' + err.message));
    worker = null;
  });
  worker.on('exit', (code) => {
    console.error(`Image Worker exited with code ${code}`);

    if (worker !== current) return;
    drainPendingTasks(new Error('Image worker exited unexpectedly (code: ' + code + ')'));
    worker = null;
  });
}

export function terminateWorker() {
  if (worker) {
    drainPendingTasks(new Error('Worker terminated during shutdown'));
    worker.terminate();
    worker = null;
  }
}


const TASK_TIMEOUT_MS = parseInt(process.env.IMAGE_TASK_TIMEOUT_MS || '30000', 10);
const MAX_PENDING_TASKS = 20;

export function processSVGToPNG(svgStr) {
  if (pendingTasks.size >= MAX_PENDING_TASKS) {
    return Promise.reject(new Error('Too many images are being created. Try again in a moment.'));
  }
  initWorker();
  return new Promise((resolve, reject) => {
    const id = taskIdCounter++;
    const timer = setTimeout(() => {
      if (!pendingTasks.delete(id)) return;
      reject(new Error('Image worker task timed out'));
      // It is stuck on this image and would block all later ones.
      const stuck = worker;
      worker = null;
      drainPendingTasks(new Error('Image worker was restarted'));
      stuck?.terminate();
    }, TASK_TIMEOUT_MS);
    timer.unref?.();
    pendingTasks.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    try {
      worker.postMessage({ id, svgStr });
    } catch (err) {
      pendingTasks.delete(id);
      clearTimeout(timer);
      reject(new Error('Failed to send message to image worker: ' + err.message));
    }
  });
}
