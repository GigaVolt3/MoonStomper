import { EventEmitter } from 'events';

class BotEventBus extends EventEmitter {}

export const eventBus = new BotEventBus();


export const Events = {
  PROFILE_UPDATED: 'profile.updated',
  SETTINGS_UPDATED: 'settings.updated',
  AI_CONFIG_UPDATED: 'ai.config.updated',
  VACATION_STARTED: 'vacation.started',
  VACATION_ENDED: 'vacation.ended',
  MAINTENANCE_TOGGLED: 'maintenance.toggled',
  CODES_NEW: 'codes:new',
  CODES_EXPIRED: 'codes:expired'
};
