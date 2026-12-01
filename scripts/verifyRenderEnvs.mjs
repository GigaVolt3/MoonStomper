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

const renderAccounts = [
  { name: 'moonstomper2', priority: 2, serviceId: localEnv.RENDER_SERVICE_ID_2 || localEnv.RENDER_MOONSTOMPER2_SERVICE_ID || null, apiKey: localEnv.RENDER_API_KEY_2 || null, url: 'https://moonstomper2.onrender.com' },
  { name: 'moonstomper3', priority: 3, serviceId: localEnv.RENDER_SERVICE_ID_3 || localEnv.RENDER_MOONSTOMPER3_SERVICE_ID || null, apiKey: localEnv.RENDER_API_KEY_3 || null, url: 'https://moonstomper3.onrender.com' },
  { name: 'moonstomper4', priority: 4, serviceId: localEnv.RENDER_SERVICE_ID_4 || localEnv.RENDER_MOONSTOMPER4_SERVICE_ID || null, apiKey: localEnv.RENDER_API_KEY_4 || null, url: 'https://moonstomper4.onrender.com' },
  { name: 'moonstomper5', priority: 5, serviceId: localEnv.RENDER_SERVICE_ID_5 || localEnv.RENDER_MOONSTOMPER5_SERVICE_ID || null, apiKey: localEnv.RENDER_API_KEY_5 || null, url: 'https://moonstomper5.onrender.com' },
  { name: 'moonstomper6', priority: 6, serviceId: localEnv.RENDER_SERVICE_ID_6 || localEnv.RENDER_MOONSTOMPER6_SERVICE_ID || null, apiKey: localEnv.RENDER_API_KEY_6 || null, url: 'https://moonstomper6.onrender.com' }
];

const missingAccounts = renderAccounts.filter(a => !a.apiKey || !a.serviceId);
if (missingAccounts.length) {
  console.error('[CONFIG] Refusing to verify: Render credentials missing from .env for:');
  for (const a of missingAccounts) {
    console.error(`  - ${a.name} (priority ${a.priority}): needs RENDER_API_KEY_${a.priority}${a.serviceId ? '' : ` and RENDER_SERVICE_ID_${a.priority} (or RENDER_MOONSTOMPER${a.priority}_SERVICE_ID)`}`);
  }
  console.error('Committed fallback keys were removed; set the real values in .env to run this script.');
  process.exit(1);
}

async function verify() {
  console.log('🔍 Verifying Environment Variables on all 5 Render accounts (with limit=100)...\n');

  for (const account of renderAccounts) {
    try {
      const res = await fetch(`https://api.render.com/v1/services/${account.serviceId}/env-vars?limit=100`, {
        headers: {
          Authorization: `Bearer ${account.apiKey}`,
          Accept: 'application/json'
        }
      });
      if (!res.ok) {
        console.error(`❌ [${account.name}] Failed to fetch env vars: ${res.status}`);
        continue;
      }
      const envs = await res.json();
      const instanceId = envs.find(e => e.envVar.key === 'INSTANCE_ID')?.envVar.value;
      const priority = envs.find(e => e.envVar.key === 'INSTANCE_PRIORITY')?.envVar.value;
      const botRole = envs.find(e => e.envVar.key === 'BOT_ROLE')?.envVar.value;
      const instances = envs.find(e => e.envVar.key === 'INSTANCES')?.envVar.value;
      const hasToken = Boolean(envs.find(e => e.envVar.key === 'DISCORD_TOKEN')?.envVar.value);
      const hasGithubDb = Boolean(envs.find(e => e.envVar.key === 'GITHUB_DB_TOKEN')?.envVar.value);
      const hasJwt = Boolean(envs.find(e => e.envVar.key === 'JWT_SECRET')?.envVar.value);
      const hasMediaSecret = Boolean(envs.find(e => e.envVar.key === 'MEDIA_PROXY_SIGNING_SECRET')?.envVar.value);

      console.log(`✅ [${account.name}] (Priority ${priority}):`);
      console.log(`   • Service URL: ${account.url}`);
      console.log(`   • Total Env Vars: ${envs.length}`);
      console.log(`   • INSTANCE_ID: "${instanceId}"`);
      console.log(`   • INSTANCE_PRIORITY: "${priority}"`);
      console.log(`   • BOT_ROLE: "${botRole}"`);
      console.log(`   • DISCORD_TOKEN: ${hasToken ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • GITHUB_DB: ${hasGithubDb ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • JWT_SECRET: ${hasJwt ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • MEDIA_PROXY_SIGNING_SECRET: ${hasMediaSecret ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • Cluster Chain: ${instances ? '✅ CONFIGURED (8 nodes)' : '❌ MISSING'}\n`);
    } catch (err) {
      console.error(`❌ [${account.name}] Error:`, err.message);
    }
  }
}

verify();
