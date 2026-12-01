import fs from 'fs';
import path from 'path';

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env file not found in current directory');
  }
  const content = fs.readFileSync(envPath, 'utf8');
  const env = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      let val = match[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
  }
  return env;
}

const localEnv = loadLocalEnv();

const keys = [
  { name: 'moonstomper2', priority: 2, key: localEnv.RENDER_API_KEY_2 || null },
  { name: 'moonstomper3', priority: 3, key: localEnv.RENDER_API_KEY_3 || null },
  { name: 'moonstomper4', priority: 4, key: localEnv.RENDER_API_KEY_4 || null },
  { name: 'moonstomper5', priority: 5, key: localEnv.RENDER_API_KEY_5 || null },
  { name: 'moonstomper6', priority: 6, key: localEnv.RENDER_API_KEY_6 || null }
];

const missingKeys = keys.filter(k => !k.key);
if (missingKeys.length) {
  console.error('[CONFIG] Refusing to check: Render API keys missing from .env for:');
  for (const k of missingKeys) {
    console.error(`  - ${k.name} (priority ${k.priority}): needs RENDER_API_KEY_${k.priority}`);
  }
  console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
  process.exit(1);
}

async function checkKeys() {
  const results = [];
  for (const item of keys) {
    try {
      const res = await fetch('https://api.render.com/v1/services?limit=20', {
        headers: {
          Authorization: `Bearer ${item.key}`,
          Accept: 'application/json'
        }
      });
      if (!res.ok) {
        results.push({ name: item.name, priority: item.priority, status: `Error ${res.status}: ${res.statusText}` });
        continue;
      }
      const data = await res.json();
      const services = data.map(d => ({
        id: d.service.id,
        name: d.service.name,
        type: d.service.type,
        serviceDetails: d.service.serviceDetails?.url || d.service.url || d.service.serviceDetails,
        suspended: d.service.suspended
      }));
      results.push({ name: item.name, priority: item.priority, status: 'OK', services });
    } catch (e) {
      results.push({ name: item.name, priority: item.priority, status: `Fetch error: ${e.message}` });
    }
  }
  console.log(JSON.stringify(results, null, 2));
}

checkKeys();
