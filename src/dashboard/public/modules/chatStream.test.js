import { describe, it, expect, vi } from 'vitest';

vi.stubGlobal('document', { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, append() {} }), documentElement: { style: {}, dataset: {} }, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, appendChild() {} }, hidden: false, readyState: 'loading' });
vi.stubGlobal('window', { addEventListener() {}, location: { hash: '', pathname: '/', search: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }) });
vi.stubGlobal('localStorage', window.localStorage);
vi.stubGlobal('location', window.location);

vi.mock('../app.js', () => ({}));
const { streamUrl } = await import('./chatServers.js');

describe('channel stream address', () => {
  it('asks for everything after the newest message shown, so none is missed on reconnect', () => {
    expect(streamUrl('g 1', 'c1')).toBe('/api/beta/stream?guild=g%201&channel=c1');
    expect(streamUrl('g1', 'c1', '99')).toBe('/api/beta/stream?guild=g1&channel=c1&last_event_id=99');
  });
});
