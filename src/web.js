process.env.IS_WEB = 'true';
// Stagger startup by 1 second to prevent SQLite WAL locking conflicts with moon-bot
console.log('⏱️ [Web Process] Delaying startup by 1 second to allow Bot process to finish database recovery...');
setTimeout(async () => {
  await import('./web-core.js');
}, 1000);
