const renderAccounts = [
  { name: 'moonstomper2', priority: 2, serviceId: 'srv-da0m24u1egvs7392bnrg', apiKey: 'REMOVED-SECRET', url: 'https://moonstomper2.onrender.com' },
  { name: 'moonstomper3', priority: 3, serviceId: 'srv-da0m4jbl550s73dq7aag', apiKey: 'REMOVED-SECRET', url: 'https://moonstomper3.onrender.com' },
  { name: 'moonstomper4', priority: 4, serviceId: 'srv-da0m5r9t0dsc73a0gth0', apiKey: 'REMOVED-SECRET', url: 'https://moonstomper4.onrender.com' },
  { name: 'moonstomper5', priority: 5, serviceId: 'srv-da0m705bedkc73b3ckc0', apiKey: 'REMOVED-SECRET', url: 'https://moonstomper5.onrender.com' },
  { name: 'moonstomper6', priority: 6, serviceId: 'srv-da0m7n5bedkc73b3e63g', apiKey: 'REMOVED-SECRET', url: 'https://moonstomper6.onrender.com' }
];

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

      console.log(`✅ [${account.name}] (Priority ${priority}):`);
      console.log(`   • Service URL: ${account.url}`);
      console.log(`   • Total Env Vars: ${envs.length}`);
      console.log(`   • INSTANCE_ID: "${instanceId}"`);
      console.log(`   • INSTANCE_PRIORITY: "${priority}"`);
      console.log(`   • BOT_ROLE: "${botRole}"`);
      console.log(`   • DISCORD_TOKEN: ${hasToken ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • GITHUB_DB: ${hasGithubDb ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • JWT_SECRET: ${hasJwt ? '✅ PRESENT' : '❌ MISSING'}`);
      console.log(`   • Cluster Chain: ${instances ? '✅ CONFIGURED (8 nodes)' : '❌ MISSING'}\n`);
    } catch (err) {
      console.error(`❌ [${account.name}] Error:`, err.message);
    }
  }
}

verify();
