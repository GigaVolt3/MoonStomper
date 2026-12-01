import { describe, it, expect } from 'vitest';
import { isNavigationStale } from './nav-state.js';

describe('isNavigationStale', () => {
  it('treats the current navigation id as live', () => {
    expect(isNavigationStale(7, 7)).toBe(false);
    expect(isNavigationStale(7, 7, null)).toBe(false);
  });

  it('bails a superseded navigation id', () => {
    expect(isNavigationStale(6, 7)).toBe(true);
    expect(isNavigationStale(8, 7)).toBe(true);
  });

  it('bails when the navigation AbortController has fired', () => {
    const controller = new AbortController();
    controller.abort();
    expect(isNavigationStale(7, 7, controller.signal)).toBe(true);
  });

  it('keeps a non-aborted current navigation live', () => {
    const controller = new AbortController();
    expect(isNavigationStale(7, 7, controller.signal)).toBe(false);
  });

  it('bails when either the id changed or the signal aborted', () => {
    const controller = new AbortController();
    expect(isNavigationStale(6, 7, controller.signal)).toBe(true);
    controller.abort();
    expect(isNavigationStale(6, 7, controller.signal)).toBe(true);
    expect(isNavigationStale(7, 7, controller.signal)).toBe(true);
  });
});
