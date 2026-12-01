import { parentPort, isMainThread } from 'worker_threads';
import sharp from 'sharp';
import { tuneSharp } from '../utils/nativeMemory.js';
tuneSharp(sharp);

if (!isMainThread) {
  parentPort.on('message', async (task) => {
    try {
      const { id, svgStr } = task;
      const pngBuffer = await sharp(Buffer.from(svgStr)).png().toBuffer();
      parentPort.postMessage({ id, success: true, data: pngBuffer });
    } catch (err) {
      parentPort.postMessage({ id: task.id, success: false, error: err.message });
    }
  });
}
