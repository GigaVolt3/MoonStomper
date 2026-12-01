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

const accounts = [
  {
    name: 'MoonStomper (Render 1)',
    apiKey: localEnv.RENDER_API_KEY || localEnv.RENDER_API_KEY_1 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID || localEnv.RENDER_MOONSTOMPER_SERVICE_ID || localEnv.RENDER_SERVICE_ID_1 || null
  },
  {
    name: 'MoonStomper2 (Render 2)',
    apiKey: localEnv.RENDER_API_KEY_2 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID_2 || localEnv.RENDER_MOONSTOMPER2_SERVICE_ID || null
  },
  {
    name: 'MoonStomper3 (Render 3)',
    apiKey: localEnv.RENDER_API_KEY_3 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID_3 || localEnv.RENDER_MOONSTOMPER3_SERVICE_ID || null
  },
  {
    name: 'MoonStomper4 (Render 4)',
    apiKey: localEnv.RENDER_API_KEY_4 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID_4 || localEnv.RENDER_MOONSTOMPER4_SERVICE_ID || null
  },
  {
    name: 'MoonStomper5 (Render 5)',
    apiKey: localEnv.RENDER_API_KEY_5 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID_5 || localEnv.RENDER_MOONSTOMPER5_SERVICE_ID || null
  },
  {
    name: 'MoonStomper6 (Render 6)',
    apiKey: localEnv.RENDER_API_KEY_6 || null,
    fallbackServiceId: localEnv.RENDER_SERVICE_ID_6 || localEnv.RENDER_MOONSTOMPER6_SERVICE_ID || null
  }
];

const missingAccounts = accounts.filter(a => !a.apiKey);
if (missingAccounts.length) {
  console.error('[CONFIG] Refusing to suspend: Render API keys missing from .env for:');
  for (const a of missingAccounts) {
    const keyVar = a.name.includes('(Render 1)') ? 'RENDER_API_KEY (or RENDER_API_KEY_1)' : `RENDER_API_KEY_${a.name.match(/\(Render (\d)\)/)?.[1] ?? ''}`;
    console.error(`  - ${a.name}: needs ${keyVar}`);
  }
  console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
  process.exit(1);
}

async function suspendAll() {
  console.log('🛑 Initiating full suspension for all Render services across all accounts...\n');

  const summary = [];

  for (const acc of accounts) {
    console.log(`==================================================`);
    console.log(`📡 Inspecting Account: ${acc.name}`);
    if (!acc.apiKey) {
      console.log(`⚠️ No API key found for ${acc.name}. Skipping.`);
      continue;
    }

    try {

      const res = await fetch('https://api.render.com/v1/services?limit=50', {
        headers: {
          Authorization: `Bearer ${acc.apiKey}`,
          Accept: 'application/json'
        }
      });

      let serviceList = [];
      if (res.ok) {
        const data = await res.json();
        serviceList = (data || []).map(item => item.service || item);
      } else {
        console.warn(`⚠️ Failed to list services via API (${res.status} ${res.statusText}). Using fallback service ID: ${acc.fallbackServiceId}`);
        if (acc.fallbackServiceId) {
          serviceList = [{ id: acc.fallbackServiceId, name: acc.name, suspended: 'unknown' }];
        }
      }

      if (serviceList.length === 0) {
        console.log(`ℹ️ No services found under account ${acc.name}.`);
        continue;
      }

      for (const svc of serviceList) {
        const svcId = svc.id;
        const svcName = svc.name || svcId;
        const currentSuspended = svc.suspended;

        console.log(`\n  ⚙️ Service: ${svcName} (ID: ${svcId})`);
        console.log(`     Current status: suspended = ${currentSuspended}`);

        if (currentSuspended === 'suspended' || currentSuspended === true) {
          console.log(`     ✅ Already suspended.`);
          summary.push({ account: acc.name, service: svcName, id: svcId, status: 'already_suspended' });
          continue;
        }

        console.log(`     ⏳ Sending suspend request...`);
        try {
          const suspRes = await fetch(`https://api.render.com/v1/services/${svcId}/suspend`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${acc.apiKey}`,
              Accept: 'application/json'
            }
          });

          if (suspRes.ok || suspRes.status === 202) {
            console.log(`     ✅ Successfully suspended (HTTP ${suspRes.status})`);
            summary.push({ account: acc.name, service: svcName, id: svcId, status: 'suspended_successfully' });
          } else {
            const errText = await suspRes.text();
            console.error(`     ❌ Suspend request failed (HTTP ${suspRes.status}): ${errText}`);
            summary.push({ account: acc.name, service: svcName, id: svcId, status: 'failed', error: `${suspRes.status}: ${errText}` });
          }
        } catch (e) {
          console.error(`     ❌ Network error during suspend: ${e.message}`);
          summary.push({ account: acc.name, service: svcName, id: svcId, status: 'failed', error: e.message });
        }
      }
    } catch (err) {
      console.error(`❌ Error querying account ${acc.name}: ${err.message}`);
    }
  }

  console.log('\n==================================================');
  console.log('📊 Verification & Final Summary:');
  console.table(summary);
}

suspendAll();
