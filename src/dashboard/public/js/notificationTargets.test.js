import { describe, it, expect } from 'vitest';
import { notificationTarget } from './notificationTargets.js';

describe('notificationTarget', () => {
  it.each([
    [{ category: 'dm', deepLink: { view: 'messages', conversationId: 'a b' } }, 'chat?tab=messages&dm=1&conversationId=a%20b'],
    [{ category: 'vc_call', deepLink: { view: 'messages', conversationId: '7' } }, 'chat?tab=messages&dm=1&conversationId=7'],
    [{ category: 'mention', deepLink: { view: 'chat', guildId: 'g', channelId: 'c' } }, 'chat?tab=servers'],
    [{ category: 'membership_requests' }, 'manage-members?tab=joining'],
    [{ category: 'join_request_decisions', subType: 'join_request_decision' }, 'my-guild'],
    [{ category: 'tournaments' }, 'tournaments'],
    [{ category: 'events' }, 'user-events'],
    [{ category: 'system' }, null],
    [null, null],
  ])('%j opens %s', (row, target) => {
    expect(notificationTarget(row)).toBe(target);
  });
});
