import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');


if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}












export async function uploadFile(content, originalName) {
  const ext = path.extname(originalName) || '.txt';
  const hash = crypto.randomBytes(16).toString('hex');
  const filename = `${hash}${ext}`;
  const filePath = path.join(UPLOADS_DIR, filename);

  return new Promise((resolve, reject) => {
    fs.writeFile(filePath, content, (err) => {
      if (err) return reject(err);

      resolve(`/uploads/${filename}`);
    });
  });
}





export async function deleteFile(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const filename = path.basename(url);
  const filePath = path.join(UPLOADS_DIR, filename);

  return new Promise((resolve) => {
    fs.unlink(filePath, (err) => {
      if (err && err.code !== 'ENOENT') {
        console.error('[Storage] Failed to delete file:', err.message);
      }
      resolve(true);
    });
  });
}
