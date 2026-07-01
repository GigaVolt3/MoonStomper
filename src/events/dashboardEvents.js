import { eventBus, Events } from '../services/eventBus.js';
import { clearDbCaches } from '../database/db.js';

export function setupDashboardEvents(client) {
  eventBus.on(Events.SETTINGS_UPDATED, ({ guildId }) => {
    console.log(`[EventBus] Settings updated for guild ${guildId}, clearing cache...`);
    clearDbCaches();
    // A command will re-fetch the fresh config from the db on its next run.
  });

  eventBus.on(Events.MAINTENANCE_TOGGLED, ({ enabled }) => {
    console.log(`[EventBus] Maintenance mode toggled to: ${enabled}`);
    clearDbCaches();
  });
}
