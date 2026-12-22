import Database from 'libsql';
import fs from 'fs';

function rebuildFile(srcPath) {
  if (!fs.existsSync(srcPath)) return;
  const tempPath = srcPath + '.tmp_clean';
  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  const db = new Database(srcPath);
  db.exec(`VACUUM INTO '${tempPath}';`);
  db.close();

  if (fs.existsSync(tempPath)) {
    const origSize = fs.statSync(srcPath).size;
    const cleanSize = fs.statSync(tempPath).size;
    console.log(`Replaced ${srcPath}: ${(origSize / 1048576).toFixed(2)} MB -> ${(cleanSize / 1048576).toFixed(2)} MB`);
    // The copy holds everything from the -wal file too. Replacing the file in one
    // step means there is always a complete database under its name.
    fs.renameSync(tempPath, srcPath);
    try { fs.unlinkSync(srcPath + '-wal'); } catch {}
    try { fs.unlinkSync(srcPath + '-shm'); } catch {}
  }
}

rebuildFile('src/database/memory.db');
rebuildFile('src/database/memory.web.db');
