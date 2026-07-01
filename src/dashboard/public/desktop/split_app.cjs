const fs = require('fs');

const lines = fs.readFileSync('app.js.bak', 'utf-8').split('\n');

// Helper to extract lines
function getBlock(startKeyword, endKeyword) {
    let s = -1, e = -1;
    if (typeof startKeyword === 'string') {
        s = lines.findIndex(l => l.includes(startKeyword));
    } else {
        s = startKeyword;
    }
    
    if (typeof endKeyword === 'string') {
        e = lines.findIndex((l, idx) => idx > s && l.includes(endKeyword));
    } else {
        e = endKeyword;
    }
    
    if (s === -1 || e === -1) {
        console.error("Could not find block", startKeyword, endKeyword);
        return [];
    }
    return lines.slice(s, e);
}

// 1. Core script
let coreLines = getBlock(0, 'async function renderUserProfile');

// We need to inject `export` for the shared variables in core.js
// We can just append an export statement at the end of core.js
const exportsList = [
    'State', 'UserNamesCache', 'resolveUserNames', 'NAV_CONFIG',
    '$', 'el', 'fmt', 'ago', 'fmtUptime', 'fmtBytes', 
    'showModal', 'closeModal', 'toast', 'api', 'setLoading', 'badge', 
    'syncHUD', 'navigate'
];

let coreStr = coreLines.join('\n');

// Remove the import from app.js that was in core, wait, `import { renderWiki, renderWikiAdmin } from './wiki/index.js';`
// We will move these to the new app.js. So let's remove them from core.js.
coreStr = coreStr.replace("import { renderWiki, renderWikiAdmin } from './wiki/index.js';", "");
coreStr = coreStr.replace("import { initContext } from './wiki/context.js';", "");

coreStr += `\n\n// ── Exports for Modules ────────────────────────────────────────────────────────\n`;
coreStr += `export { ${exportsList.join(', ')} };\n`;

// However, `navigate` needs to be in `app.js` because it uses dynamic imports to route to modules.
// If `navigate` is in `app.js`, then `core.js` shouldn't export it.
// Also `init()` is in `app.js`? `init()` is in core region. Let's keep `init`, `navigate`, `connectWS` etc in `app.js`
// Wait, `init` calls `navigate`. `navigate` calls modules.
// It's better if `app.js` is exactly the core script up to line 490, but we change `navigate` to use dynamic imports.
// And we export the helpers from `core.js`.

// Let's create a separate `core.js` that ONLY has the helpers and state.
// Lines 9 to 198 (before init) has State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt... syncHUD
let trueCoreLines = getBlock(8, 'async function init()'); // line 9 to init
let trueCoreStr = trueCoreLines.join('\n');
trueCoreStr += `\nexport { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, syncHUD };\n`;

// Now `app.js` will import these from `./core.js`
let newAppJsStr = `'use strict';\n\n`;
newAppJsStr += `import { renderWiki, renderWikiAdmin } from './wiki/index.js';\n`;
newAppJsStr += `import { initContext } from './wiki/context.js';\n`;
newAppJsStr += `import { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, syncHUD } from './core.js';\n\n`;

// `init`, `buildNav`, `navigate`, `connectWS` (lines 198 to 490) go into `app.js`
let appJsInitLines = getBlock('async function init()', 'async function renderUserProfile');
let appJsInitStr = appJsInitLines.join('\n');

// Modify the `routes` inside `navigate` to use dynamic imports
appJsInitStr = appJsInitStr.replace(/const routes = \{[\s\S]*?\};/, `const routes = {
    // User tier
    'user-profile':   () => import('./modules/userProfile.js').then(m => m.renderUserProfile()),
    'user-story':     () => { State.activeTownTab = 'campaign'; return navigate('user-game'); },
    'user-game':      () => import('./modules/userGame.js').then(m => m.renderUserGame()),
    'user-chat':      () => import('./modules/userChat.js').then(m => m.renderUserChat()),
    'user-memory':    () => import('./modules/userMemory.js').then(m => m.renderUserMemory()),
    'user-activity':  () => import('./modules/userActivity.js').then(m => m.renderUserActivity()),
    'user-keys':      () => import('./modules/userKeys.js').then(m => m.renderUserKeys()),
    // Server Admin tier
    'guild-select':   () => import('./modules/guildManagement.js').then(m => m.renderGuildSelect()),
    'guild-overview': () => import('./modules/guildManagement.js').then(m => m.renderGuildOverview()),
    'guild-members':  () => import('./modules/guildManagement.js').then(m => m.renderGuildMembers()),
    'guild-logs':     () => import('./modules/guildManagement.js').then(m => m.renderGuildLogs()),
    'guild-modules':  () => import('./modules/guildManagement.js').then(m => m.renderGuildModules()),
    'guild-analytics':() => import('./modules/guildManagement.js').then(m => m.renderGuildAnalytics()),
    // Owner tier
    'owner-overview': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerOverview()),
    'owner-analytics':() => import('./modules/ownerManagement.js').then(m => m.renderOwnerAnalytics()),
    'owner-servers':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerServers()),
    'owner-console':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole()),
    'owner-database': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerDatabase()),
    'owner-system':   () => import('./modules/ownerManagement.js').then(m => m.renderOwnerSystem()),
    'owner-controls': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerControls()),
    'owner-keys':     () => import('./modules/ownerManagement.js').then(m => m.renderOwnerKeys()),
    // Wiki tier
    'wiki':           renderWiki,
    'wiki-admin':     renderWikiAdmin,
  };`);
  
appJsInitStr = appJsInitStr.replace(/const fn = routes\[pageId\];[\s\S]*?else setLoading/, `const fn = routes[pageId];
  if (fn) {
    if (pageId !== 'user-story') setLoading();
    try {
      await fn();
    } catch(err) {
      console.error(err);
      toast('Failed to load module: ' + err.message, 'error');
    }
  }
  else setLoading`);

// `navigate` must be exported if modules need to call it (e.g. going from overview to logs)
appJsInitStr = appJsInitStr.replace('function navigate(', 'export async function navigate(');
// Also make sure `buildNav` and `connectWS` etc work correctly without being exported, as they are used internally in app.js
newAppJsStr += appJsInitStr;

// Then append the rest of the app.js (the very bottom part)
let bottomLines = getBlock('initContext({', lines.length);
newAppJsStr += '\n' + bottomLines.join('\n');

// 2. Modules
if (!fs.existsSync('modules')) fs.mkdirSync('modules');

const coreImport = `import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache } from '../core.js';\nimport { navigate } from '../app.js';\n\n`;

function createModule(name, startKw, endKw, exportFuncs) {
    let block = getBlock(startKw, endKw);
    if (!block.length) return;
    let content = coreImport + block.join('\n');
    content += `\nexport { ${exportFuncs.join(', ')} };\n`;
    fs.writeFileSync('modules/' + name + '.js', content);
}

// User modules
createModule('userProfile', 'async function renderUserProfile', 'async function renderUserChat', ['renderUserProfile']);
createModule('userChat', 'async function renderUserChat', 'async function renderUserGame', ['renderUserChat']);
createModule('userGame', 'async function renderUserGame', 'async function renderUserMemory', ['renderUserGame']);
createModule('userMemory', 'async function renderUserMemory', 'async function renderUserActivity', ['renderUserMemory']);
createModule('userActivity', 'async function renderUserActivity', 'async function renderUserKeys', ['renderUserActivity']);
createModule('userKeys', 'async function renderUserKeys', 'async function renderGuildSelect', ['renderUserKeys']);

// Guild Admin modules
createModule('guildManagement', 'async function renderGuildSelect', 'async function renderOwnerOverview', [
    'renderGuildSelect', 'renderGuildOverview', 'renderGuildMembers', 'renderGuildModules', 'renderGuildAnalytics', 'renderGuildLogs'
]);

// Since renderGuildLogs is out of order (it's at line 4031!), wait.
// Let's just extract all guild management things based on their exact locations.
// renderGuildSelect is 2982
// renderOwnerOverview is 3381
// renderGuildLogs is 4031 to 4070
let guildBlock1 = getBlock('async function renderGuildSelect', 'async function renderOwnerOverview');
let guildBlock2 = getBlock('async function renderGuildLogs', 'async function renderOwnerKeys');
let guildStr = coreImport + guildBlock1.join('\n') + '\n' + guildBlock2.join('\n');
guildStr += `\nexport { renderGuildSelect, renderGuildOverview, renderGuildMembers, renderGuildModules, renderGuildAnalytics, renderGuildLogs };\n`;
fs.writeFileSync('modules/guildManagement.js', guildStr);

// Owner Admin modules
// Owner stuff starts at 3381 (renderOwnerOverview) up to 4030 (renderGuildLogs)
// AND renderOwnerKeys is 4070 to 4224
let ownerBlock1 = getBlock('async function renderOwnerOverview', 'async function renderGuildLogs');
let ownerBlock2 = getBlock('async function renderOwnerKeys', 'initContext({');
let ownerStr = coreImport + ownerBlock1.join('\n') + '\n' + ownerBlock2.join('\n');
ownerStr += `\nexport { renderOwnerOverview, renderOwnerAnalytics, renderOwnerServers, renderOwnerConsole, renderOwnerDatabase, renderOwnerSystem, renderOwnerControls, renderOwnerKeys };\n`;
fs.writeFileSync('modules/ownerManagement.js', ownerStr);

fs.writeFileSync('core.js', trueCoreStr);
fs.writeFileSync('app.js', newAppJsStr);

console.log("Done refactoring.");
