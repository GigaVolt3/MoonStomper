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

    drainPendingTasks(new Error('Image worker crashed: ' + err.message));
    worker = null;
  });
  worker.on('exit', (code) => {
    console.error(`Image Worker exited with code ${code}`);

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
export function processSVGToPNG(svgStr) {
  initWorker();
  return new Promise((resolve, reject) => {
    const id = taskIdCounter++;
    const timer = setTimeout(() => {
      if (pendingTasks.delete(id)) {
        reject(new Error('Image worker task timed out'));
      }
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
