import { describe, it, expect } from 'vitest';
import {
  escapeHtml,
  guildHeaderHtml,
  eventRowHtml,
  wikiNavItemHtml,
  uploadedFileRowHtml,
  releaseNotesHtml,
} from './js/render-safe.js';

const PAYLOAD = '<img src=x onerror=alert(1)>';
const ATTR_PAYLOAD = 'x" onerror="alert(1)';
const SCRIPT_PAYLOAD = '<script>alert(1)</script>';


function expectEscaped(html, payload = PAYLOAD) {
  expect(html).not.toContain(payload);
  expect(html).toContain('&lt;');
}

describe('escapeHtml', () => {
  it('escapes text and quoted-attribute contexts', () => {
    expect(escapeHtml(PAYLOAD)).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(escapeHtml(ATTR_PAYLOAD)).toBe('x&quot; onerror=&quot;alert(1)');
    expect(escapeHtml("it's")).toBe('it&#39;s');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('release notes', () => {
  it('escapes raw HTML and script payloads', () => {
    const html = releaseNotesHtml('<img src=x onerror=alert(1)>\n<script>alert(1)</script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script');
  });

  it('renders a safe Markdown subset without attributes', () => {
    const html = releaseNotesHtml('### Fixed\n- **Bold** and `code`\n- plain');
    expect(html).toContain('Fixed');
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul');
    expect(html).toContain('<li>');
    expect(html).not.toMatch(/<a\s/i);
  });

  it('does not allow attribute injection through Markdown markers', () => {
    const html = releaseNotesHtml('**x" onmouseover="alert(1)**');
    expect(html).not.toContain('onmouseover="alert(1)"');
    expect(html).toContain('&quot;');
  });
});

describe('guild header', () => {
  it('escapes the guild name in text and alt text', () => {
    const html = guildHeaderHtml({
      icon: null,
      name: PAYLOAD,
      memberCountLabel: '12',
      approvalStatus: 'approved',
      modules: [],
    });
    expectEscaped(html);
    expect(html).not.toContain('<img src=x');

    expect(html.match(/&lt;img src=x onerror=alert\(1\)&gt;/g)).toHaveLength(1);
  });

  it('escapes the guild icon so it cannot break out of src', () => {
    const html = guildHeaderHtml({
      icon: ATTR_PAYLOAD,
      name: 'Safe Guild',
      memberCountLabel: '12',
      approvalStatus: 'approved',
      modules: [],
    });
    expect(html).toContain('src="x&quot; onerror=&quot;alert(1)"');
    expect(html).not.toContain('src="x" onerror=');
  });

  it('escapes module keys rendered as badges', () => {
    const html = guildHeaderHtml({
      icon: null,
      name: 'Guild',
      memberCountLabel: '1',
      approvalStatus: SCRIPT_PAYLOAD,
      modules: [PAYLOAD],
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
  });
});

describe('event list row', () => {
  it('escapes the event title and never emits the payload tag', () => {
    const html = eventRowHtml(
      { id: 'evt-1', title: PAYLOAD, event_type: 'standard', channel_id: 'c1' },
      { startTimeStr: 'soon', channelName: 'general', capStr: '1/10', waitlistStr: '', statusBadgeHtml: '', isPaused: false },
    );
    expectEscaped(html);
    expect(html).not.toContain('<img src=x');
  });

  it('escapes ids used in hrefs and data attributes', () => {
    const html = eventRowHtml(
      { id: ATTR_PAYLOAD, title: 'Raid', event_type: 'tournament', channel_id: 'c1' },
      { startTimeStr: '', channelName: 'general', capStr: '0', waitlistStr: '', statusBadgeHtml: '', isPaused: false },
    );
    expect(html).toContain('data-id="x&quot; onerror=&quot;alert(1)"');
    expect(html).toContain('data-bracket-href="/tournament/x&quot; onerror=&quot;alert(1)"');
    expect(html).not.toContain('data-id="x" onerror=');
  });

  it('escapes the channel name', () => {
    const html = eventRowHtml(
      { id: 'e1', title: 'T', event_type: 'standard', channel_id: 'c1' },
      { startTimeStr: '', channelName: PAYLOAD, capStr: '0', waitlistStr: '', statusBadgeHtml: '', isPaused: false },
    );
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});

describe('wiki page title', () => {
  it('escapes the sidebar title and keeps the draft marker', () => {
    const html = wikiNavItemHtml({ title: PAYLOAD, status: 'draft' });
    expectEscaped(html);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('(Draft)');
  });
});

describe('uploaded-file row', () => {
  it('escapes the filename returned by the upload parser', () => {
    const html = uploadedFileRowHtml(PAYLOAD);
    expectEscaped(html);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('uploaded');
  });
});
