import fs from 'fs';

const files = [
  'src/bot.js', 'src/index.js', 'src/web.js',
  'src/utils/backgroundThinking.js', 'src/utils/botDreams.js',
  'src/utils/hourlyLogger.js', 'src/utils/resourceManager.js',
  'src/web-core.js'
];

for (const file of files) {
  const c = fs.readFileSync(file, 'utf8');
  const lines = c.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (/(setInterval|setTimeout)\s*\(\s*async\s*\(/.test(lines[i])) {
      let hasCatch = false;
      for (let j = i; j < Math.min(i + 20, lines.length); j++) {
        if (/^\s*(try|\.catch|catch\s*\()/.test(lines[j])) { hasCatch = true; break; }
      }
      console.log(file + ':' + (i+1) + ' [catch=' + hasCatch + ']: ' + lines[i].trim().substring(0,100));
      if (!hasCatch) {
        // Print context
        for (let j = i; j < Math.min(i + 18, lines.length); j++) {
          console.log('  ' + (j+1) + ': ' + lines[j].trim().substring(0,100));
        }
      }
    }
  }
}
