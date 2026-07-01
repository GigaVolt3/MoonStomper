import { registry } from './blocks/registry.js';
import * as render from './render.js';
import * as helpers from './helpers.js';

var plugins = new Map();
var hooks = new Map();

export function registerPlugin(name, plugin) {
  if (plugins.has(name)) {
    console.warn('[Wiki] Plugin "' + name + '" already registered, overriding.');
  }
  plugins.set(name, {
    name: name,
    version: plugin.version || '0.0.0',
    description: plugin.description || '',
    init: plugin.init || null,
    destroy: plugin.destroy || null,
    hooks: plugin.hooks || {}
  });
  if (plugin.init) {
    try { plugin.init({ registerHook, api: getPluginAPI() }); } catch (e) {
      console.error('[Wiki] Plugin "' + name + '" init failed:', e);
    }
  }
}

export function unregisterPlugin(name) {
  var plugin = plugins.get(name);
  if (plugin) {
    if (plugin.destroy) {
      try { plugin.destroy(); } catch (e) {
        console.error('[Wiki] Plugin "' + name + '" destroy failed:', e);
      }
    }
    plugins.delete(name);
    Object.keys(hooks).forEach(function(hookName) {
      if (hooks[hookName]) {
        hooks[hookName] = hooks[hookName].filter(function(h) { return h.plugin !== name; });
      }
    });
  }
}

export function registerHook(hookName, callback, priority) {
  if (!hooks.has(hookName)) hooks.set(hookName, []);
  hooks.get(hookName).push({
    callback: callback,
    priority: priority || 10,
    plugin: null
  });
  hooks.get(hookName).sort(function(a, b) { return a.priority - b.priority; });
}

export function runHook(hookName, data) {
  var hookList = hooks.get(hookName);
  if (!hookList || !hookList.length) return data;
  var result = data;
  for (var i = 0; i < hookList.length; i++) {
    try {
      var modified = hookList[i].callback(result);
      if (modified !== undefined) result = modified;
    } catch (e) {
      console.error('[Wiki] Hook "' + hookName + '" error:', e);
    }
  }
  return result;
}

export function hasHook(hookName) {
  var hookList = hooks.get(hookName);
  return hookList && hookList.length > 0;
}

export function getPlugin(name) {
  return plugins.get(name) || null;
}

export function getPlugins() {
  return Array.from(plugins.values()).map(function(p) {
    return { name: p.name, version: p.version, description: p.description };
  });
}

function getPluginAPI() {
  return {
    registerHook: registerHook,
    runHook: runHook,
    registry: function() { return registry; },
    render: function() { return render; },
    helpers: function() { return helpers; }
  };
}

export const WIKI_HOOKS = {
  BEFORE_RENDER: 'before_render',
  AFTER_RENDER: 'after_render',
  BEFORE_SAVE: 'before_save',
  AFTER_SAVE: 'after_save',
  BEFORE_EDIT: 'before_edit',
  AFTER_EDIT: 'after_edit',
  BLOCK_REGISTERED: 'block_registered',
  PAGE_LOADED: 'page_loaded',
  SEARCH_QUERY: 'search_query'
};
