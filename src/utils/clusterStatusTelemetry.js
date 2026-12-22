import { getCachedPrimaryUrl, getSelf, getClusterStatus } from './instanceRegistry.js';
import { getBandwidthStats } from './bandwidthMeter.js';
import { RENDER_ACCOUNTS, OTHER_NODES } from './renderLifecycleManager.js';
import { getClusterSecret } from './clusterHosts.js';

export { RENDER_ACCOUNTS, OTHER_NODES };





async function probeNodeDetails(node) {
  // This goes to the browser, so the account's Render key and service id stay out.
  const { apiKey: _apiKey, serviceId: _serviceId, ...publicNode } = node;
  const result = {
    ...publicNode,
    alive: false,
    latencyMs: null,
    suspended: null,
    renderStatus: null,
    deploy: null,
    health: null,
    error: null
  };

  const self = getSelf() || { id: 'self', priority: 99 };
  const isSelf = self.id === node.id || (self.priority === node.priority && self.priority !== 99);


  if (isSelf) {
    result.alive = true;
    result.latencyMs = 0;
    result.suspended = false;
    result.health = {
      status: 'ok',
      uptime: Math.round(process.uptime()),
      databases: { memory: true },
      discord: true,
      bandwidth: getBandwidthStats()
    };
  }


  if (!isSelf && node.url) {
    const start = Date.now();
    try {
      const clusterSecret = getClusterSecret();
      const res = await fetch(`${node.url}/health`, {
        signal: AbortSignal.timeout(3500),
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'MoonStomper-Telemetry/1.0',
          ...(clusterSecret ? { 'x-cluster-secret': clusterSecret } : {})
        }
      });
      result.latencyMs = Date.now() - start;
      if (res.ok) {
        result.alive = true;
        result.health = await res.json().catch(() => null);
      } else {
        result.error = `HTTP ${res.status}`;
      }
    } catch (e) {
      result.latencyMs = Date.now() - start;
      result.error = e.name === 'AbortError' ? 'timeout' : (e.cause?.code || e.message);
    }
  }


  if (node.apiKey && node.serviceId) {
    try {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const endTime = now.toISOString();

      const [svcRes, deployRes, bwMetricRes] = await Promise.all([
        fetch(`https://api.render.com/v1/services/${node.serviceId}`, {
          headers: { Authorization: `Bearer ${node.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500)
        }).catch(() => null),
        fetch(`https://api.render.com/v1/services/${node.serviceId}/deploys?limit=1`, {
          headers: { Authorization: `Bearer ${node.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500)
        }).catch(() => null),
        fetch(`https://api.render.com/v1/metrics/bandwidth-sources?resource=${node.serviceId}&startTime=${startOfMonth}&endTime=${endTime}`, {
          headers: { Authorization: `Bearer ${node.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500)
        }).catch(() => null)
      ]);

      if (svcRes && svcRes.ok) {
        const svcData = await svcRes.json().catch(() => null);
        if (svcData) {
          const rawSuspended = svcData.suspended;
          result.suspended = rawSuspended === 'suspended' || rawSuspended === true;
          result.renderStatus = svcData.serviceDetails?.status || svcData.type;
        }
      }

      if (deployRes && deployRes.ok) {
        const deployData = await deployRes.json().catch(() => null);
        if (Array.isArray(deployData) && deployData[0]?.deploy) {
          const d = deployData[0].deploy;
          result.deploy = {
            id: d.id,
            status: d.status,
            commitId: d.commit?.id ? d.commit.id.slice(0, 7) : null,
            commitMessage: d.commit?.message ? d.commit.message.split('\n')[0].slice(0, 45) : null,
            finishedAt: d.finishedAt || d.createdAt
          };
        }
      }

      if (bwMetricRes && bwMetricRes.ok) {
        const bwData = await bwMetricRes.json().catch(() => null);
        if (Array.isArray(bwData)) {
          let totalUsageMb = 0;
          let httpMb = 0;
          let wsMb = 0;
          let natMb = 0;

          for (const series of bwData) {
            const src = series.labels?.find(l => l.field === 'trafficSource')?.value;
            let sum = 0;
            for (const pt of series.values || []) sum += (pt.value || 0);

            if (src === 'total') totalUsageMb = sum;
            else if (src === 'http') httpMb = sum;
            else if (src === 'websocket') wsMb = sum;
            else if (src === 'nat') natMb = sum;
          }

          if (totalUsageMb === 0) totalUsageMb = httpMb + wsMb + natMb;

          result.renderBandwidth = {
            month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
            egressMb: Number(totalUsageMb.toFixed(1)),
            maxMb: 5120,
            remainingMb: Number(Math.max(0, 5120 - totalUsageMb).toFixed(1)),
            percentageUsed: Number(((totalUsageMb / 5120) * 100).toFixed(1)),
            breakdown: { http: Number(httpMb.toFixed(1)), ws: Number(wsMb.toFixed(1)), nat: Number(natMb.toFixed(1)) },
            isDepleting: node.priority === 1 ? totalUsageMb >= 4620 : totalUsageMb >= 5120,
            isExhausted: totalUsageMb >= 5120,
            isRenderApiOfficial: true
          };
        }
      }
    } catch {}
  }

  return result;
}




export async function fetchClusterTelemetry() {
  const allNodes = [...RENDER_ACCOUNTS, ...OTHER_NODES];

  const { pooledMap } = await import('./bounded.js');
  const results = await pooledMap(allNodes, probeNodeDetails, 3);
  const clusterStatus = await getClusterStatus();
  return {
    timestamp: Date.now(),
    self: getSelf() || { id: 'self', priority: 99 },
    primaryUrl: getCachedPrimaryUrl(),
    nodes: results,
    clusterStatus
  };
}




export async function renderClusterTelemetryPayload() {


  const _discordPkg = (await import('discord.js')).default;
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = _discordPkg;
  const data = await fetchClusterTelemetry();
  const self = data.self;

  const embed = new EmbedBuilder()
    .setTitle('🖥️ MoonStomper Live Cluster & Render Telemetry')
    .setColor(0x5865F2)
    .setDescription(
      `**Active Primary Target:** [${data.primaryUrl}](${data.primaryUrl})\n` +
      `**Viewing From:** \`${self.id || 'self'}\` (Priority ${self.priority})\n` +
      `**Topology:** 6 Render Accounts (5GB each) ➔ Local (100)`
    )
    .setTimestamp();


  const renderNodes = data.nodes.filter(n => n.priority <= 6);
  for (const n of renderNodes) {
    let statusEmoji = '🟢';
    let statusLabel = 'HEALTHY & LIVE';

    const isStagingTriggered = data.nodes.some(lead => lead.priority < n.priority && (lead.health?.bandwidth?.isStaging || lead.renderBandwidth?.isStaging));

    if (n.suspended) {
      statusEmoji = '💤';
      statusLabel = 'RENDER SUSPENDED (STANDBY)';
    } else if (n.health?.isExhausted || n.renderBandwidth?.isExhausted) {
      statusEmoji = '🔴';
      statusLabel = '5.0 GB EXHAUSTED';
    } else if (isStagingTriggered && !n.suspended && n.priority > 1) {
      statusEmoji = '⚡';
      statusLabel = 'SEMI-SUSPENDED / STAGING READY (95% WAKE)';
    } else if (n.health?.isDepleting || n.renderBandwidth?.isDepleting) {
      statusEmoji = '🟡';
      statusLabel = n.priority === 1 ? 'DISPATCHING (500MB left)' : 'DEPLETING';
    } else if (!n.alive) {
      statusEmoji = '⚪';
      statusLabel = n.error ? `OFFLINE (${n.error})` : 'STANDBY / COLD';
    }


    const roleTag = n.priority === 1 ? '👑 Priority 1 [Orchestrator]' : `⚡ Priority ${n.priority} [Worker]`;
    const latency = n.latencyMs !== null ? `${n.latencyMs}ms` : '—';


    let bwText = 'Quota: 5.0 GB limit';
    const bw = n.renderBandwidth || n.health?.bandwidth;
    if (bw) {
      const tag = bw.isRenderApiOfficial ? ' *(Render Live Billing)*' : '';
      bwText = `📊 **${bw.egressMb} MB** used (${bw.remainingMb} MB left • ${bw.percentageUsed}%)${tag}`;
      if (bw.breakdown) {
        bwText += `\n> *HTTP: ${bw.breakdown.http} MB • NAT/Outbound API: ${bw.breakdown.nat} MB • WS: ${bw.breakdown.ws} MB*`;
      }
      if (n.priority === 1 && bw.isDepleting) {
        bwText += `\n↪️ *Smart 302 Redirection Active*`;
      }
    }


    let deployText = '';
    if (n.deploy) {
      const commit = n.deploy.commitId ? `\`${n.deploy.commitId}\`` : '';
      const msg = n.deploy.commitMessage ? `"${n.deploy.commitMessage}"` : '';
      deployText = `\n🚀 Deploy: **${n.deploy.status}** ${commit} ${msg}`;
    }


    let diagText = '';
    if (n.health) {
      const dbStatus = n.health.databases?.memory ? '✅ Memory DB' : '⚠️ DB Sync';
      const wsStatus = n.health.discord ? '✅ Gateway' : '⚪ Standby';
      const uptime = n.health.uptime ? `${Math.round(n.health.uptime / 60)}m` : '—';
      diagText = `\n⚙️ ${dbStatus} • ${wsStatus} • ⏱️ Up: ${uptime} • 📶 Ping: ${latency}`;
    }

    embed.addFields({
      name: `${statusEmoji} ${n.name} — ${roleTag}`,
      value: `• **Status:** \`${statusLabel}\`\n• **URL:** ${n.url ? `[${n.url}](${n.url})` : 'None'}\n• ${bwText}${deployText}${diagText}`,
      inline: false
    });
  }


  const backupNodes = data.nodes.filter(n => n.priority > 6);
  const backupLines = backupNodes.map(n => {
    const sEmoji = n.alive ? '🟢' : '⚪';
    const sText = n.alive ? `Live (${n.latencyMs}ms)` : (n.error ? `Offline (${n.error})` : 'Standby');
    return `${sEmoji} **${n.name}** (Priority ${n.priority}): \`${sText}\` ${n.url ? `• [Link](${n.url})` : ''}`;
  });

  embed.addFields({
    name: '🛡️ Standby & Local Fallback Pool',
    value: backupLines.join('\n') || '*None*',
    inline: false
  });


  const refreshBtn = new ButtonBuilder()
    .setCustomId('btn_cluster_refresh')
    .setLabel('🔄 Refresh Telemetry')
    .setStyle(ButtonStyle.Primary);

  const whitelistBtn = new ButtonBuilder()
    .setCustomId('btn_view_server_whitelist')
    .setLabel('⚙️ Server Whitelist')
    .setStyle(ButtonStyle.Secondary);

  const primaryLinkBtn = new ButtonBuilder()
    .setLabel('🌐 Open Primary Web')
    .setURL(data.primaryUrl || 'https://moonstomper.onrender.com')
    .setStyle(ButtonStyle.Link);

  const btnRow = new ActionRowBuilder().addComponents(refreshBtn, whitelistBtn, primaryLinkBtn);


  const wakeOptions = RENDER_ACCOUNTS.map(a => ({
    label: `Wake ${a.name} (Priority ${a.priority})`,
    description: `Cold-start ping to ${a.url}`,
    value: `wake_${a.id}`
  }));

  const wakeSelect = new StringSelectMenuBuilder()
    .setCustomId('select_cluster_wake_node')
    .setPlaceholder('⚡ Force Wake / Ping a Render Node...')
    .addOptions(wakeOptions);

  const selectRow = new ActionRowBuilder().addComponents(wakeSelect);

  return {
    embeds: [embed],
    components: [btnRow, selectRow]
  };
}
