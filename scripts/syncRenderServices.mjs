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

const baseEnv = loadLocalEnv();

const INSTANCES_STRING = 'moonstomper:1:https://moonstomper.onrender.com|moonstomper2:2:https://moonstomper2.onrender.com|moonstomper3:3:https://moonstomper3.onrender.com|moonstomper4:4:https://moonstomper4.onrender.com|moonstomper5:5:https://moonstomper5.onrender.com|moonstomper6:6:https://moonstomper6.onrender.com|local:100:';

const renderAccounts = [
  {
    name: 'moonstomper',
    priority: 1,
    serviceId: baseEnv.RENDER_SERVICE_ID || baseEnv.RENDER_MOONSTOMPER_SERVICE_ID || baseEnv.RENDER_SERVICE_ID_1 || null,
    apiKey: baseEnv.RENDER_API_KEY || baseEnv.RENDER_API_KEY_1 || null,
    url: 'https://moonstomper.onrender.com'
  },
  {
    name: 'moonstomper2',
    priority: 2,
    serviceId: baseEnv.RENDER_SERVICE_ID_2 || baseEnv.RENDER_MOONSTOMPER2_SERVICE_ID || null,
    apiKey: baseEnv.RENDER_API_KEY_2 || null,
    url: 'https://moonstomper2.onrender.com'
  },
  {
    name: 'moonstomper3',
    priority: 3,
    serviceId: baseEnv.RENDER_SERVICE_ID_3 || baseEnv.RENDER_MOONSTOMPER3_SERVICE_ID || null,
    apiKey: baseEnv.RENDER_API_KEY_3 || null,
    url: 'https://moonstomper3.onrender.com'
  },
  {
    name: 'moonstomper4',
    priority: 4,
    serviceId: baseEnv.RENDER_SERVICE_ID_4 || baseEnv.RENDER_MOONSTOMPER4_SERVICE_ID || null,
    apiKey: baseEnv.RENDER_API_KEY_4 || null,
    url: 'https://moonstomper4.onrender.com'
  },
  {
    name: 'moonstomper5',
    priority: 5,
    serviceId: baseEnv.RENDER_SERVICE_ID_5 || baseEnv.RENDER_MOONSTOMPER5_SERVICE_ID || null,
    apiKey: baseEnv.RENDER_API_KEY_5 || null,
    url: 'https://moonstomper5.onrender.com'
  },
  {
    name: 'moonstomper6',
    priority: 6,
    serviceId: baseEnv.RENDER_SERVICE_ID_6 || baseEnv.RENDER_MOONSTOMPER6_SERVICE_ID || null,
    apiKey: baseEnv.RENDER_API_KEY_6 || null,
    url: 'https://moonstomper6.onrender.com'
  }
];

const missingAccounts = renderAccounts.filter(a => !a.apiKey || !a.serviceId);
if (missingAccounts.length) {
  console.error('[CONFIG] Refusing to sync: Render credentials missing from .env for:');
  for (const a of missingAccounts) {
    const keyVar = a.priority === 1 ? 'RENDER_API_KEY (or RENDER_API_KEY_1)' : `RENDER_API_KEY_${a.priority}`;
    const svcVar = a.priority === 1
      ? 'RENDER_SERVICE_ID (or RENDER_MOONSTOMPER_SERVICE_ID / RENDER_SERVICE_ID_1)'
      : `RENDER_SERVICE_ID_${a.priority} (or RENDER_MOONSTOMPER${a.priority}_SERVICE_ID)`;
    console.error(`  - ${a.name} (priority ${a.priority}): needs ${keyVar} and ${svcVar}`);
  }
  console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
  process.exit(1);
}


const EXCLUDED_LOCAL_KEYS = new Set([
  'PORT',
  'SERVER_PORT',
  'DASHBOARD_PORT',
  'INSTANCE_ID',
  'INSTANCE_PRIORITY',
  'BOT_ROLE',
  'RENDER_API_KEY',
  'RENDER_SERVICE_ID',
  // Local-only: dashboard refuses to boot with DEV_MODE=true when
  // NODE_ENV=production, so syncing the local .env value breaks deploys.
  'DEV_MODE'
]);

async function syncAllRenderServices() {
  console.log('🚀 Starting Render Services Sync for all 6 accounts...\n');

  for (const account of renderAccounts) {
    console.log(`📡 Preparing environment for [${account.name}] (Priority ${account.priority})...`);


    const envPayload = [];


    for (const [key, value] of Object.entries(baseEnv)) {
      if (!EXCLUDED_LOCAL_KEYS.has(key)) {
        envPayload.push({ key, value: String(value) });
      }
    }


    envPayload.push({ key: 'INSTANCE_ID', value: account.name });
    envPayload.push({ key: 'INSTANCE_PRIORITY', value: String(account.priority) });
    envPayload.push({ key: 'BOT_ROLE', value: account.priority === 1 ? 'PRIMARY' : (account.priority === 2 ? 'SECONDARY' : 'TERTIARY') });
    envPayload.push({ key: 'INSTANCES', value: INSTANCES_STRING });
    envPayload.push({ key: 'RENDER_API_KEY', value: account.apiKey });
    envPayload.push({ key: 'RENDER_SERVICE_ID', value: account.serviceId });

    console.log(`   Uploading ${envPayload.length} environment variables to service [${account.serviceId}]...`);

    try {

      const res = await fetch(`https://api.render.com/v1/services/${account.serviceId}/env-vars`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${account.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(envPayload)
      });

      if (!res.ok) {
        const errText = await res.text();
        console.error(`   ❌ Failed for ${account.name}: ${res.status} ${res.statusText} - ${errText}`);
        continue;
      }

      const result = await res.json();
      console.log(`   ✅ Successfully synced ${result.length || envPayload.length} env vars to ${account.name} (${account.url})!`);
    } catch (err) {
      console.error(`   ❌ Network error syncing ${account.name}:`, err.message);
    }
  }

  console.log('\n🎉 Finished syncing all 6 Render services!');
}

syncAllRenderServices();
