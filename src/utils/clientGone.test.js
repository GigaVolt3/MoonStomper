import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';
import { trackClientGone } from './clientGone.js';

const fakeRes = () => {
  const res = new EventEmitter();
  res.writableEnded = false;
  return res;
};

describe('trackClientGone', () => {
  it('does NOT fire when only the request stream closes (normal POST body)', () => {
    const req = new EventEmitter();
    const res = fakeRes();
    const onGone = vi.fn();
    const isGone = trackClientGone(req, res, onGone);
    req.emit('close');
    expect(onGone).not.toHaveBeenCalled();
    expect(isGone()).toBe(false);
  });

  it('fires when the response closes before finishing (real disconnect)', () => {
    const req = new EventEmitter();
    const res = fakeRes();
    const onGone = vi.fn();
    const isGone = trackClientGone(req, res, onGone);
    res.emit('close');
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(isGone()).toBe(true);
  });

  it('does NOT fire when the response already ended normally', () => {
    const req = new EventEmitter();
    const res = fakeRes();
    res.writableEnded = true;
    const onGone = vi.fn();
    trackClientGone(req, res, onGone);
    res.emit('close');
    expect(onGone).not.toHaveBeenCalled();
  });
});
