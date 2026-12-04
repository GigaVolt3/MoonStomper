import https from 'node:https';

const targets = [
  'https://discord.com',
  'https://1.1.1.1',
  'https://www.google.com',
];

let settled = false;
let remaining = targets.length;

function failOne(req) {
  req.destroy();
  if (settled) return;
  remaining -= 1;
  if (remaining <= 0) {
    settled = true;
    process.exit(1);
  }
}

for (const url of targets) {
  let done = false;
  const req = https.get(url, (res) => {
    res.resume();
    if (!settled) {
      settled = true;
      process.exit(0);
    }
  });

  const markFailed = () => {
    if (done) return;
    done = true;
    failOne(req);
  };

  req.on('error', markFailed);
  req.setTimeout(3500, markFailed);
}
