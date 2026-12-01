const fs = require('fs');

const lines = fs.readFileSync('app.js.bak', 'utf-8').split('\n');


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


let coreLines = getBlock(0, 'async function renderUserProfile');



const exportsList = [
    'State', 'UserNamesCache', 'resolveUserNames', 'NAV_CONFIG',
    '$', 'el', 'fmt', 'ago', 'fmtUptime', 'fmtBytes',
    'showModal', 'closeModal', 'toast', 'api', 'setLoading', 'badge',
    'syncHUD', 'navigate'
];

let coreStr = coreLines.join('\n');



coreStr = coreStr.replace("import { renderWiki, renderWikiAdmin } from './wiki/index.js';", "");
coreStr = coreStr.replace("import { initContext } from './wiki/context.js';", "");

coreStr += `\n\n// ── Exports for Modules ────────────────────────────────────────────────────────\n`;
coreStr += `export { ${exportsList.join(', ')} };\n`;










let trueCoreLines = getBlock(8, 'async function init()');
let trueCoreStr = trueCoreLines.join('\n');
trueCoreStr += `\nexport { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, syncHUD };\n`;


let newAppJsStr = `'use strict';\n\n`;
newAppJsStr += `import { renderWiki, renderWikiAdmin } from './wiki/index.js';\n`;
newAppJsStr += `import { initContext } from './wiki/context.js';\n`;
newAppJsStr += `import { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, syncHUD } from './core.js';\n\n`;


let appJsInitLines = getBlock('async function init()', 'async function renderUserProfile');
let appJsInitStr = appJsInitLines.join('\n');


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


appJsInitStr = appJsInitStr.replace('function navigate(', 'export async function navigate(');

newAppJsStr += appJsInitStr;


let bottomLines = getBlock('initContext({', lines.length);
newAppJsStr += '\n' + bottomLines.join('\n');


if (!fs.existsSync('modules')) fs.mkdirSync('modules');

const coreImport = `import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache } from '../core.js';\nimport { navigate } from '../app.js';\n\n`;

function createModule(name, startKw, endKw, exportFuncs) {
    let block = getBlock(startKw, endKw);
    if (!block.length) return;
    let content = coreImport + block.join('\n');
    content += `\nexport { ${exportFuncs.join(', ')} };\n`;
    fs.writeFileSync('modules/' + name + '.js', content);
}


createModule('userProfile', 'async function renderUserProfile', 'async function renderUserChat', ['renderUserProfile']);
createModule('userChat', 'async function renderUserChat', 'async function renderUserGame', ['renderUserChat']);
createModule('userGame', 'async function renderUserGame', 'async function renderUserMemory', ['renderUserGame']);
createModule('userMemory', 'async function renderUserMemory', 'async function renderUserActivity', ['renderUserMemory']);
createModule('userActivity', 'async function renderUserActivity', 'async function renderUserKeys', ['renderUserActivity']);
createModule('userKeys', 'async function renderUserKeys', 'async function renderGuildSelect', ['renderUserKeys']);


createModule('guildManagement', 'async function renderGuildSelect', 'async function renderOwnerOverview', [
    'renderGuildSelect', 'renderGuildOverview', 'renderGuildMembers', 'renderGuildModules', 'renderGuildAnalytics', 'renderGuildLogs'
]);






let guildBlock1 = getBlock('async function renderGuildSelect', 'async function renderOwnerOverview');
let guildBlock2 = getBlock('async function renderGuildLogs', 'async function renderOwnerKeys');
let guildStr = coreImport + guildBlock1.join('\n') + '\n' + guildBlock2.join('\n');
guildStr += `\nexport { renderGuildSelect, renderGuildOverview, renderGuildMembers, renderGuildModules, renderGuildAnalytics, renderGuildLogs };\n`;
fs.writeFileSync('modules/guildManagement.js', guildStr);




let ownerBlock1 = getBlock('async function renderOwnerOverview', 'async function renderGuildLogs');
let ownerBlock2 = getBlock('async function renderOwnerKeys', 'initContext({');
let ownerStr = coreImport + ownerBlock1.join('\n') + '\n' + ownerBlock2.join('\n');
ownerStr += `\nexport { renderOwnerOverview, renderOwnerAnalytics, renderOwnerServers, renderOwnerConsole, renderOwnerDatabase, renderOwnerSystem, renderOwnerControls, renderOwnerKeys };\n`;
fs.writeFileSync('modules/ownerManagement.js', ownerStr);

fs.writeFileSync('core.js', trueCoreStr);
fs.writeFileSync('app.js', newAppJsStr);

console.log("Done refactoring.");
