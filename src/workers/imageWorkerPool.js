import { Worker } from 'worker_threads';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerPath = path.join(__dirname, 'imageWorker.js');

let worker = null;
let taskIdCounter = 0;
const pendingTasks = new Map();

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
    worker = null;
  });
  worker.on('exit', () => {
    worker = null;
  });
}

export function processSVGToPNG(svgStr) {
  initWorker();
  return new Promise((resolve, reject) => {
    const id = taskIdCounter++;
    pendingTasks.set(id, { resolve, reject });
    worker.postMessage({ id, svgStr });
  });
}
