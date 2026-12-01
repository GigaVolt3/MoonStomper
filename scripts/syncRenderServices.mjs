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
    serviceId: 'srv-d9vfhfu7bikc73dbt4kg',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper.onrender.com'
  },
  {
    name: 'moonstomper2',
    priority: 2,
    serviceId: 'srv-da0m24u1egvs7392bnrg',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper2.onrender.com'
  },
  {
    name: 'moonstomper3',
    priority: 3,
    serviceId: 'srv-da0m4jbl550s73dq7aag',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper3.onrender.com'
  },
  {
    name: 'moonstomper4',
    priority: 4,
    serviceId: 'srv-da0m5r9t0dsc73a0gth0',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper4.onrender.com'
  },
  {
    name: 'moonstomper5',
    priority: 5,
    serviceId: 'srv-da0m705bedkc73b3ckc0',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper5.onrender.com'
  },
  {
    name: 'moonstomper6',
    priority: 6,
    serviceId: 'srv-da0m7n5bedkc73b3e63g',
    apiKey: 'REMOVED-SECRET',
    url: 'https://moonstomper6.onrender.com'
  }
];


const EXCLUDED_LOCAL_KEYS = new Set([
  'PORT',
  'SERVER_PORT',
  'DASHBOARD_PORT',
  'INSTANCE_ID',
  'INSTANCE_PRIORITY',
  'BOT_ROLE',
  'RENDER_API_KEY',
  'RENDER_SERVICE_ID'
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
