let client = null;

export function setClient(c) {
  client = c;
}

export function getClient() {
  return client;
}

export function getClientInstance() {
  return client;
}

export async function logSecurityAlert(message) {
  console.warn(`[Security Alert] ${message}`);
  if (!client) {
    console.warn('[Security Alert] Discord client not registered in clientInstance.js');
    return;
  }

  // Find text channels named admin, alerts, log, or bot
  const targetNames = ['admin', 'alerts', 'log', 'bot'];
  for (const guild of client.guilds.cache.values()) {
    const channel = guild.channels.cache.find(c => 
      c.isTextBased() && targetNames.includes(c.name.toLowerCase())
    );
    if (channel) {
      await channel.send(`⚠️ **[SECURITY ALERT]** ${message}`).catch(err => {
        console.error(`Failed to send security alert to channel ${channel.name}:`, err.message);
      });
      break; // Send to at least one admin/log channel
    }
  }
}
