import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('C7 gated web voice dock', () => {
  it('reuses the existing beta voice API and keeps the P2P mesh', () => {
    const dock = read('js/voiceDock.js');
    expect(dock).toContain('/api/beta/voice/');
    expect(dock).toContain('/join');
    expect(dock).toContain('/signal');
    expect(dock).toContain('/inbox');
    expect(dock).toContain('/events');
    expect(dock).toContain('/leave');
    expect(dock).toContain('RTCPeerConnection');
    expect(dock).toContain('EventSource');
  });

  it('is behind a kill switch and survives SPA navigation at the top level', () => {
    const dock = read('js/voiceDock.js');
    expect(dock).toContain('moon_voice_dock');
    expect(dock).toContain('voiceDock');
    expect(dock).toContain('moonvoice:toggle');
    expect(dock).toContain('moonvoice:state');
    expect(dock).toContain("IS_EMBEDDED");
    expect(read('index.html')).toContain('/js/voiceDock.js');
    expect(read('messages.html')).toContain('/js/voiceDock.js');
    expect(read('index.html')).toContain('/voice-dock.css');
    expect(read('messages.html')).toContain('/voice-dock.css');
  });

  it('messages delegates to the dock without losing the old fallback', () => {
    const messages = read('messages.js');
    expect(messages).toContain('MoonVoiceDock');
    expect(messages).toContain('moonvoice:change');
    expect(messages).toContain('joinPrivateVoice');
    expect(messages).toContain('leavePrivateVoice');
    expect(messages).toContain('P2P');
  });

  it('dock exposes participants, mute, deafen, device select and named leave', () => {
    const dock = read('js/voiceDock.js');
    for (const label of ['Participants', 'Mute', 'Deafen', 'Output device', 'Leave voice']) {
      expect(dock, label).toContain(label);
    }
    expect(dock).toContain('aria-modal');
    expect(dock).toContain('Escape');
  });

  it('keeps raw colours out of the dock stylesheet and script', () => {
    expect(read('voice-dock.css')).not.toMatch(/(^|[^&])#[0-9a-fA-F]{6}\b/);
    expect(read('js/voiceDock.js')).not.toMatch(/(^|[^&])#[0-9a-fA-F]{6}\b/);
  });
});
