import https from 'node:https';

const targets = [
  'https://discord.com',
  'https://1.1.1.1',
  'https://www.google.com'
];

let resolved = false;
let finished = 0;

for (const url of targets) {
  const req = https.get(url, (res) => {
    if (!resolved) {
      resolved = true;
      process.exit(0);
    }
  });

  req.on('error', () => {
    finished++;
    if (finished === targets.length && !resolved) {
      process.exit(1);
    }
  });

  req.setTimeout(3500, () => {
    req.destroy();
    finished++;
    if (finished === targets.length && !resolved) {
      process.exit(1);
    }
  });
}
