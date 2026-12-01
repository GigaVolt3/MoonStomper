import fs from 'fs';
import path from 'path';

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return {};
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

const moonstomperAccounts = [
  {
    name: 'MoonStomper (Render 1)',
    serviceId: localEnv.RENDER_SERVICE_ID || localEnv.RENDER_MOONSTOMPER_SERVICE_ID || localEnv.RENDER_SERVICE_ID_1 || null,
    apiKey: localEnv.RENDER_API_KEY || localEnv.RENDER_API_KEY_1 || null,
    url: 'https://moonstomper.onrender.com'
  },
  {
    name: 'MoonStomper2 (Render 2)',
    serviceId: localEnv.RENDER_SERVICE_ID_2 || localEnv.RENDER_MOONSTOMPER2_SERVICE_ID || null,
    apiKey: localEnv.RENDER_API_KEY_2 || null,
    url: 'https://moonstomper2.onrender.com'
  },
  {
    name: 'MoonStomper3 (Render 3)',
    serviceId: localEnv.RENDER_SERVICE_ID_3 || localEnv.RENDER_MOONSTOMPER3_SERVICE_ID || null,
    apiKey: localEnv.RENDER_API_KEY_3 || null,
    url: 'https://moonstomper3.onrender.com'
  },
  {
    name: 'MoonStomper4 (Render 4)',
    serviceId: localEnv.RENDER_SERVICE_ID_4 || localEnv.RENDER_MOONSTOMPER4_SERVICE_ID || null,
    apiKey: localEnv.RENDER_API_KEY_4 || null,
    url: 'https://moonstomper4.onrender.com'
  },
  {
    name: 'MoonStomper5 (Render 5)',
    serviceId: localEnv.RENDER_SERVICE_ID_5 || localEnv.RENDER_MOONSTOMPER5_SERVICE_ID || null,
    apiKey: localEnv.RENDER_API_KEY_5 || null,
    url: 'https://moonstomper5.onrender.com'
  },
  {
    name: 'MoonStomper6 (Render 6)',
    serviceId: localEnv.RENDER_SERVICE_ID_6 || localEnv.RENDER_MOONSTOMPER6_SERVICE_ID || null,
    apiKey: localEnv.RENDER_API_KEY_6 || null,
    url: 'https://moonstomper6.onrender.com'
  }
];

const missingAccounts = moonstomperAccounts.filter(a => !a.apiKey || !a.serviceId);
if (missingAccounts.length) {
  console.error('[CONFIG] Refusing to resume: Render credentials missing from .env for:');
  for (const a of missingAccounts) {
    const n = a.name.match(/\(Render (\d)\)/)?.[1] ?? '';
    const keyVar = n === '1' ? 'RENDER_API_KEY (or RENDER_API_KEY_1)' : `RENDER_API_KEY_${n}`;
    const svcVar = n === '1'
      ? 'RENDER_SERVICE_ID (or RENDER_MOONSTOMPER_SERVICE_ID / RENDER_SERVICE_ID_1)'
      : `RENDER_SERVICE_ID_${n} (or RENDER_MOONSTOMPER${n}_SERVICE_ID)`;
    console.error(`  - ${a.name}: needs ${keyVar}${a.serviceId ? '' : ` and ${svcVar}`}`);
  }
  console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
  process.exit(1);
}

async function resumeMoonstomperServices() {
  console.log('⚡ Activating / Resuming all MoonStomper Render instances (1 through 6)...\n');

  const summary = [];

  for (const node of moonstomperAccounts) {
    console.log(`==================================================`);
    console.log(`📡 Node: ${node.name} (ID: ${node.serviceId})`);

    try {

      const svcRes = await fetch(`https://api.render.com/v1/services/${node.serviceId}`, {
        headers: {
          Authorization: `Bearer ${node.apiKey}`,
          Accept: 'application/json'
        }
      });

      if (svcRes.ok) {
        const svcData = await svcRes.json();
        console.log(`   Current suspension status: ${svcData.suspended}`);
        if (svcData.suspended === 'not_suspended' || svcData.suspended === false) {
          console.log(`   ✅ Already active.`);
          summary.push({ name: node.name, id: node.serviceId, url: node.url, status: 'already_active' });
          continue;
        }
      }

      console.log(`   ⏳ Sending resume request to Render API...`);
      const res = await fetch(`https://api.render.com/v1/services/${node.serviceId}/resume`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${node.apiKey}`,
          Accept: 'application/json'
        }
      });

      if (res.ok || res.status === 202) {
        console.log(`   ✅ Successfully resumed (HTTP ${res.status})`);
        summary.push({ name: node.name, id: node.serviceId, url: node.url, status: 'resumed_successfully' });
      } else {
        const errText = await res.text();
        console.error(`   ❌ Failed to resume (HTTP ${res.status}): ${errText}`);
        summary.push({ name: node.name, id: node.serviceId, url: node.url, status: 'failed', error: `${res.status}: ${errText}` });
      }
    } catch (e) {
      console.error(`   ❌ Network error: ${e.message}`);
      summary.push({ name: node.name, id: node.serviceId, url: node.url, status: 'failed', error: e.message });
    }
  }

  console.log('\n==================================================');
  console.log('📊 Verification & Final Summary:');
  console.table(summary);
}

resumeMoonstomperServices();
