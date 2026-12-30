import { describe, it, expect } from 'vitest';
import { evaluateDelivery } from './notificationEngine.js';
import { DEFAULT_NOTIFICATION_SETTINGS, mergeSettings } from './notificationDefaults.js';

const settings = (over) => mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, over);

describe('notification levels and server policy', () => {
  it('a category on level "none" or "mentions" stays silent', () => {
    const quiet = settings({ categories: { events: { level: 'none' }, wiki: { level: 'mentions' }, mention: { level: 'mentions' } } });
    expect(evaluateDelivery(quiet, { subType: 'events' })).toMatchObject({ alert: false, reason: 'category_level' });
    expect(evaluateDelivery(quiet, { subType: 'wiki' }).alert).toBe(false);
    expect(evaluateDelivery(quiet, { subType: 'mention' }).alert).toBe(true);
    expect(evaluateDelivery(quiet, { subType: 'events', priority: 'urgent' }).alert).toBe(true);
  });

  it('an enforced server policy wins over a member who switched the category off', () => {
    const off = settings({ categories: { events: { enabled: false } } });
    const muted = { muted: true };
    expect(evaluateDelivery(off, { subType: 'events', serverPolicy: { policyMode: 'recommended' } }).alert).toBe(false);
    expect(evaluateDelivery(off, { subType: 'events', serverPolicy: { policyMode: 'forced' }, serverPreferences: muted }).alert).toBe(true);
    // Private messages are never the server's business.
    expect(evaluateDelivery(settings({ categories: { dm: { enabled: false } } }), { subType: 'dm', serverPolicy: { policyMode: 'forced' } }).alert).toBe(false);
    // Do not disturb still works.
    expect(evaluateDelivery(settings({ smartRules: { dnd: true } }), { subType: 'events', serverPolicy: { policyMode: 'forced' } }).alert).toBe(false);
  });
});
