#!/usr/bin/env node
















process.env.IS_WEB = 'true';

if (process.env.INSTANCES === undefined) {

  process.env.INSTANCES = ' ';
}
if (process.env.DEV_MODE === undefined) {
  process.env.DEV_MODE = 'true';
}




const rawPort = parseInt(process.env.PORT || process.env.SERVER_PORT || process.env.DASHBOARD_PORT || '', 10);
if (!rawPort || rawPort <= 0) {
  process.env.PORT = '9303';
}

const effectivePort = process.env.PORT || process.env.SERVER_PORT || process.env.DASHBOARD_PORT || '9303';
console.log(`[dev-web] Starting dashboard dev server (DEV_MODE=${process.env.DEV_MODE}, PORT=${effectivePort}, INSTANCES=${JSON.stringify(process.env.INSTANCES)})`);



await import('../src/web.js');
