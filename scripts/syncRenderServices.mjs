import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'node:url';

const INSTANCES_STRING = 'moonstomper:1:https://moonstomper.onrender.com|moonstomper2:2:https://moonstomper2.onrender.com|moonstomper3:3:https://moonstomper3.onrender.com|moonstomper4:4:https://moonstomper4.onrender.com|moonstomper5:5:https://moonstomper5.onrender.com|moonstomper6:6:https://moonstomper6.onrender.com|local:100:';

// Never copied from the operator's .env as-is; per-service values are set
// explicitly below (or the key is local-only and must stay out of Render).
const LOCAL_ONLY_KEYS = new Set([
  'PORT',
  'SERVER_PORT',
  'DASHBOARD_PORT',
  'INSTANCE_ID',
  'INSTANCE_PRIORITY',
  'BOT_ROLE',
  // Local-only: dashboard refuses to boot with DEV_MODE=true when
  // NODE_ENV=production, so syncing the local .env value breaks deploys.
  'DEV_MODE',
]);

// Peer Render keys/ids are kept on purpose: renderLifecycleManager runs on
// every node and resumes/suspends/reconciles ALL six accounts (wake-next,
// month rollover, reconcileClusterSuspensions), so each service needs every
// account's RENDER_API_KEY_n / RENDER_SERVICE_ID_n to do failover. No other
// local-only secret is sent: only names declared in .env.example/render.yaml.
export function parseEnvContent(content) {
  const env = {};
  for (const line of String(content).split('\n')) {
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

export function loadLocalEnv(envPath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) {
    throw new Error('.env file not found in current directory');
  }
  return parseEnvContent(fs.readFileSync(envPath, 'utf8'));
}

export function declaredSyncKeys(exampleText, renderYamlText) {
  const keys = new Set();
  for (const line of String(exampleText || '').split('\n')) {
    const m = line.match(/^\s*#?\s*([A-Z][A-Z0-9_]*)\s*=/);
    if (m) keys.add(m[1]);
  }
  for (const line of String(renderYamlText || '').split('\n')) {
    const m = line.match(/^\s*-\s*key:\s*([A-Z][A-Z0-9_]*)\s*$/);
    if (m) keys.add(m[1]);
  }
  return keys;
}

export function buildRenderAccounts(baseEnv) {
  return [
    {
      name: 'moonstomper',
      priority: 1,
      serviceId: baseEnv.RENDER_SERVICE_ID || baseEnv.RENDER_MOONSTOMPER_SERVICE_ID || baseEnv.RENDER_SERVICE_ID_1 || null,
      apiKey: baseEnv.RENDER_API_KEY || baseEnv.RENDER_API_KEY_1 || null,
      url: 'https://moonstomper.onrender.com',
    },
    {
      name: 'moonstomper2',
      priority: 2,
      serviceId: baseEnv.RENDER_SERVICE_ID_2 || baseEnv.RENDER_MOONSTOMPER2_SERVICE_ID || null,
      apiKey: baseEnv.RENDER_API_KEY_2 || null,
      url: 'https://moonstomper2.onrender.com',
    },
    {
      name: 'moonstomper3',
      priority: 3,
      serviceId: baseEnv.RENDER_SERVICE_ID_3 || baseEnv.RENDER_MOONSTOMPER3_SERVICE_ID || null,
      apiKey: baseEnv.RENDER_API_KEY_3 || null,
      url: 'https://moonstomper3.onrender.com',
    },
    {
      name: 'moonstomper4',
      priority: 4,
      serviceId: baseEnv.RENDER_SERVICE_ID_4 || baseEnv.RENDER_MOONSTOMPER4_SERVICE_ID || null,
      apiKey: baseEnv.RENDER_API_KEY_4 || null,
      url: 'https://moonstomper4.onrender.com',
    },
    {
      name: 'moonstomper5',
      priority: 5,
      serviceId: baseEnv.RENDER_SERVICE_ID_5 || baseEnv.RENDER_MOONSTOMPER5_SERVICE_ID || null,
      apiKey: baseEnv.RENDER_API_KEY_5 || null,
      url: 'https://moonstomper5.onrender.com',
    },
    {
      name: 'moonstomper6',
      priority: 6,
      serviceId: baseEnv.RENDER_SERVICE_ID_6 || baseEnv.RENDER_MOONSTOMPER6_SERVICE_ID || null,
      apiKey: baseEnv.RENDER_API_KEY_6 || null,
      url: 'https://moonstomper6.onrender.com',
    },
  ];
}

// Pure selection: { payload: [{key,value}], skipped: [names] }.
// Only declared names are sent; remote-only names are never in payload
// (per-key PUT below means they stay untouched on the server).
export function selectSyncPayload(baseEnv, declaredKeys, account, { remoteKeys = [] } = {}) {
  const payload = [];
  const skipped = [];
  for (const key of Object.keys(baseEnv)) {
    if (LOCAL_ONLY_KEYS.has(key) || !declaredKeys.has(key)) {
      skipped.push(key);
      continue;
    }
    payload.push({ key, value: String(baseEnv[key]) });
  }
  payload.push({ key: 'INSTANCE_ID', value: account.name });
  payload.push({ key: 'INSTANCE_PRIORITY', value: String(account.priority) });
  payload.push({ key: 'BOT_ROLE', value: account.priority === 1 ? 'PRIMARY' : (account.priority === 2 ? 'SECONDARY' : 'TERTIARY') });
  payload.push({ key: 'INSTANCES', value: INSTANCES_STRING });
  payload.push({ key: 'RENDER_API_KEY', value: account.apiKey });
  payload.push({ key: 'RENDER_SERVICE_ID', value: account.serviceId });

  // Dedupe keeping the last (per-service) value for a key.
  const byKey = new Map(payload.map((e) => [e.key, e]));
  const remoteOnly = remoteKeys.filter((k) => !byKey.has(k));
  return { payload: [...byKey.values()], skipped, remoteOnly };
}

async function fetchRemoteEnvKeys(account) {
  const res = await fetch(`https://api.render.com/v1/services/${account.serviceId}/env-vars?limit=100`, {
    headers: {
      Authorization: `Bearer ${account.apiKey}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) return { keys: [], ok: false, status: res.status };
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];
  return { keys: list.map((e) => e.key || e.envVar?.key).filter(Boolean), ok: true };
}

async function putEnvVar(account, key, value) {
  const res = await fetch(`https://api.render.com/v1/services/${account.serviceId}/env-vars/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${account.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ value: String(value) }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText} ${errText}`.trim());
  }
}

async function syncAllRenderServices({ dryRun = false } = {}) {
  const baseEnv = loadLocalEnv();
  const examplePath = path.resolve(process.cwd(), '.env.example');
  const renderYamlPath = path.resolve(process.cwd(), 'render.yaml');
  const declared = declaredSyncKeys(
    fs.existsSync(examplePath) ? fs.readFileSync(examplePath, 'utf8') : '',
    fs.existsSync(renderYamlPath) ? fs.readFileSync(renderYamlPath, 'utf8') : '',
  );
  const renderAccounts = buildRenderAccounts(baseEnv);

  const missingAccounts = renderAccounts.filter((a) => !a.apiKey || !a.serviceId);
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

  console.log(dryRun ? 'Starting Render Services Sync DRY RUN (no PUTs)...\n' : 'Starting Render Services Sync for all 6 accounts...\n');

  for (const account of renderAccounts) {
    console.log(`Preparing environment for [${account.name}] (Priority ${account.priority})...`);

    let remoteKeys = [];
    try {
      const remote = await fetchRemoteEnvKeys(account);
      remoteKeys = remote.keys;
      if (!remote.ok) console.log(`   Could not read remote vars (${remote.status}); remote-only vars would be kept by per-key PUT.`);
    } catch (err) {
      console.log(`   Could not read remote vars (${err.message}); remote-only vars would be kept by per-key PUT.`);
    }

    const { payload, skipped, remoteOnly } = selectSyncPayload(baseEnv, declared, account, { remoteKeys });
    if (skipped.length) console.log(`   Skipped local-only/undeclared names (never values): ${skipped.join(', ')}`);
    if (remoteOnly.length) console.log(`   Remote-only names kept untouched: ${remoteOnly.join(', ')}`);
    console.log(`   ${dryRun ? 'Would set' : 'Setting'} ${payload.length} environment variables on service [${account.serviceId}]...`);

    if (dryRun) {
      console.log(`   Would set keys: ${payload.map((e) => e.key).join(', ')}`);
      continue;
    }

    let failed = 0;
    for (const entry of payload) {
      try {
        await putEnvVar(account, entry.key, entry.value);
      } catch (err) {
        failed++;
        console.error(`   Failed setting ${entry.key} on ${account.name}: ${err.message}`);
      }
    }
    console.log(failed
      ? `   Done with ${failed} failure(s) for ${account.name} (${account.url}).`
      : `   Successfully synced ${payload.length} env vars to ${account.name} (${account.url})!`);
  }

  console.log(dryRun ? '\nDry run finished: nothing was changed.' : '\nFinished syncing all 6 Render services!');
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  syncAllRenderServices({ dryRun: process.argv.includes('--dry-run') });
}
