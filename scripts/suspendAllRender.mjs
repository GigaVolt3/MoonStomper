import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'node:url';
import { parseEnvContent, buildRenderAccounts } from './syncRenderServices.mjs';

export function parseArgs(argv = []) {
  return { apply: argv.includes('--yes'), dryRun: !argv.includes('--yes') };
}

export function configuredServiceIds(env) {
  const ids = new Set();
  for (const account of buildRenderAccounts(env)) {
    if (account.serviceId) ids.add(account.serviceId);
  }
  return ids;
}

// Only services whose id is configured in .env are ever suspended; anything
// else the account hosts is ignored.
export function filterConfiguredServices(serviceList, configuredIds) {
  return (serviceList || []).filter((svc) => configuredIds.has(svc.id));
}

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return {};
  return parseEnvContent(fs.readFileSync(envPath, 'utf8'));
}

function buildAccounts(localEnv) {
  return buildRenderAccounts(localEnv).map((a, i) => ({
    name: i === 0 ? 'MoonStomper (Render 1)' : `MoonStomper${a.priority} (Render ${a.priority})`,
    apiKey: a.apiKey,
    fallbackServiceId: a.serviceId,
  }));
}

async function suspendAll({ apply = false } = {}) {
  const localEnv = loadLocalEnv();
  const accounts = buildAccounts(localEnv);
  const configuredIds = configuredServiceIds(localEnv);

  const missingAccounts = accounts.filter((a) => !a.apiKey);
  if (missingAccounts.length) {
    console.error('[CONFIG] Refusing to suspend: Render API keys missing from .env for:');
    for (const a of missingAccounts) {
      const keyVar = a.name.includes('(Render 1)') ? 'RENDER_API_KEY (or RENDER_API_KEY_1)' : `RENDER_API_KEY_${a.name.match(/\(Render (\d)\)/)?.[1] ?? ''}`;
      console.error(`  - ${a.name}: needs ${keyVar}`);
    }
    console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
    process.exit(1);
  }

  console.log(apply
    ? 'Initiating suspension of the configured MoonStomper services...\n'
    : 'DRY RUN (pass --yes to suspend): listing configured MoonStomper services only...\n');

  const summary = [];

  for (const acc of accounts) {
    console.log('==================================================');
    console.log(`Inspecting Account: ${acc.name}`);
    if (!acc.apiKey) {
      console.log(`No API key found for ${acc.name}. Skipping.`);
      continue;
    }

    try {
      const res = await fetch('https://api.render.com/v1/services?limit=50', {
        headers: {
          Authorization: `Bearer ${acc.apiKey}`,
          Accept: 'application/json',
        },
      });

      let serviceList = [];
      if (res.ok) {
        const data = await res.json();
        serviceList = (data || []).map((item) => item.service || item);
      } else {
        console.warn(`Failed to list services via API (${res.status} ${res.statusText}). Using fallback service ID: ${acc.fallbackServiceId}`);
        if (acc.fallbackServiceId) {
          serviceList = [{ id: acc.fallbackServiceId, name: acc.name, suspended: 'unknown' }];
        }
      }

      const targets = filterConfiguredServices(serviceList, configuredIds);
      const ignored = serviceList.length - targets.length;
      if (ignored > 0) console.log(`  Ignoring ${ignored} service(s) under this account that are not configured MoonStomper services.`);

      if (targets.length === 0) {
        console.log(`No configured MoonStomper services found under account ${acc.name}.`);
        continue;
      }

      for (const svc of targets) {
        const svcId = svc.id;
        const svcName = svc.name || svcId;
        const currentSuspended = svc.suspended;

        console.log(`\n  Service: ${svcName} (ID: ${svcId})`);
        console.log(`     Current status: suspended = ${currentSuspended}`);

        if (currentSuspended === 'suspended' || currentSuspended === true) {
          console.log('     Already suspended.');
          summary.push({ account: acc.name, service: svcName, id: svcId, status: 'already_suspended' });
          continue;
        }

        if (!apply) {
          console.log('     DRY RUN: would suspend.');
          summary.push({ account: acc.name, service: svcName, id: svcId, status: 'would_suspend' });
          continue;
        }

        console.log('     Sending suspend request...');
        try {
          const suspRes = await fetch(`https://api.render.com/v1/services/${svcId}/suspend`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${acc.apiKey}`,
              Accept: 'application/json',
            },
          });

          if (suspRes.ok || suspRes.status === 202) {
            console.log(`     Successfully suspended (HTTP ${suspRes.status})`);
            summary.push({ account: acc.name, service: svcName, id: svcId, status: 'suspended_successfully' });
          } else {
            const errText = await suspRes.text();
            console.error(`     Suspend request failed (HTTP ${suspRes.status}): ${errText}`);
            summary.push({ account: acc.name, service: svcName, id: svcId, status: 'failed', error: `${suspRes.status}: ${errText}` });
          }
        } catch (e) {
          console.error(`     Network error during suspend: ${e.message}`);
          summary.push({ account: acc.name, service: svcName, id: svcId, status: 'failed', error: e.message });
        }
      }
    } catch (err) {
      console.error(`Error querying account ${acc.name}: ${err.message}`);
    }
  }

  console.log('\n==================================================');
  console.log('Verification & Final Summary:');
  console.table(summary);
  return summary;
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  const { apply } = parseArgs(process.argv.slice(2));
  suspendAll({ apply });
}
