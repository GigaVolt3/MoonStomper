import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

/**
 * Storage Abstraction Layer
 * Can be swapped out for S3, Cloudflare R2, Supabase Storage, etc.
 */

/**
 * Uploads a file buffer/content and returns its public URL
 * @param {Buffer|string} content - The file content
 * @param {string} originalName - Original filename to extract extension
 * @returns {Promise<string>} The public URL of the uploaded file
 */
export async function uploadFile(content, originalName) {
  const ext = path.extname(originalName) || '.txt';
  const hash = crypto.randomBytes(16).toString('hex');
  const filename = `${hash}${ext}`;
  const filePath = path.join(UPLOADS_DIR, filename);

  return new Promise((resolve, reject) => {
    fs.writeFile(filePath, content, (err) => {
      if (err) return reject(err);
      // Return the public URL path
      resolve(`/uploads/${filename}`);
    });
  });
}

/**
 * Deletes a file by its public URL
 * @param {string} url - The public URL of the file to delete
 */
export async function deleteFile(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const filename = path.basename(url);
  const filePath = path.join(UPLOADS_DIR, filename);
  
  return new Promise((resolve, reject) => {
    if (fs.existsSync(filePath)) {
      fs.unlink(filePath, (err) => {
        if (err) return reject(err);
        resolve(true);
      });
    } else {
      resolve(true); // File already gone
    }
  });
}
