import fs from 'fs';
import path from 'path';

function walk(dir) {
  let files = [];
  fs.readdirSync(dir).forEach(f => {
    let p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) files = files.concat(walk(p));
    else if (p.endsWith('.js')) files.push(p);
  });
  return files;
}

const files = walk('./src');
let count = 0;

files.forEach(f => {
  let content = fs.readFileSync(f, 'utf8');
  const regex = /import\s+\{\s*([^}]+)\s*\}\s+from\s+['"]discord\.js['"];?/g;
  
  if (regex.test(content)) {
    // Reset regex index after test()
    regex.lastIndex = 0;
    
    let hasImport = false;
    content = content.replace(regex, (match, imports) => {
      let replacement = '';
      if (!hasImport) {
        replacement += `import _discordPkg from 'discord.js';\n`;
        hasImport = true;
      }
      replacement += `const { ${imports} } = _discordPkg;`;
      return replacement;
    });
    
    fs.writeFileSync(f, content, 'utf8');
    count++;
  }
});

console.log('Fixed', count, 'files');
