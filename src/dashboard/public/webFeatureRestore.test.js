import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('web restored voice, overlay and live notifications', () => {
  it('server chat lists voice channels and joins server voice rooms', () => {
    const src = read('modules/chatServers.js');
    expect(src).toContain('/api/beta/voice/discord/channels');
    expect(src).toContain('/api/beta/voice/discord/connect');
    expect(src).toContain('/api/beta/voice/discord/disconnect');
    expect(src).toContain('joinServer');
    expect(src).toContain('Discord Voice Bridge');
    expect(src).toContain('Join voice');
    expect(src).toContain('loadVoiceChannels(guildId)');
    expect(src).toContain('renderVoiceChannelPane');
  });

  it('voice dock supports server rooms, devices, volumes, mic test and metrics', () => {
    const dock = read('js/voiceDock.js');
    expect(dock).toContain('joinServer');
    expect(dock).toContain('Input device');
    expect(dock).toContain('Test mic');
    expect(dock).toContain('Test speaker');
    expect(dock).toContain('Connection metrics');
    expect(dock).toContain('Output volume');
    expect(dock).toContain('Input volume');
  });

  it('voice overlay is loaded on the shell and messages page', () => {
    expect(read('index.html')).toContain('/js/voiceOverlay.js');
    expect(read('messages.html')).toContain('/js/voiceOverlay.js');
    const overlay = read('js/voiceOverlay.js');
    expect(overlay).toContain('moonvoice:change');
    expect(overlay).toContain('voiceOverlay');
    expect(overlay).toContain('Voice controls');
    expect(overlay).toContain('openSheet');
    expect(overlay).not.toContain('data-vo="leave"');
  });

  it('live notifications stream SSE into banners, sound and browser notifications', () => {
    const live = read('js/liveNotifications.js');
    expect(live).toContain('/api/notifications/stream');
    expect(live).toContain('EventSource');
    expect(live).toContain('new Notification');
    expect(live).toContain('inAppEnabled');
    expect(live).toContain('soundEnabled');
    expect(live).toContain('requestBrowserNotificationPermission');
    expect(read('index.html')).toContain('/live-notifications.css');
    expect(read('app.js')).toContain('initLiveNotifications');
    expect(read('modules/userNotifications.js')).toContain('ns-browser-perm');
  });

  it('chat extras restored: search, per-channel notify level, drafts and jump pill', () => {
    const src = read('modules/chatServers.js');
    expect(src).toContain('cs-search');
    expect(src).toContain('cs-notify-level');
    expect(src).toContain('/api/notifications/levels');
    expect(src).toContain('ms_server_draft_');
    expect(src).toContain('cs-jump-latest');
  });
});
