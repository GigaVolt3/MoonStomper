import { EventEmitter } from 'events';









export function trackClientGone(req, res, onGone) {
  let gone = false;
  res.on('close', () => {
    if (!res.writableEnded && !gone) {
      gone = true;
      onGone();
    }
  });
  return () => gone;
}
