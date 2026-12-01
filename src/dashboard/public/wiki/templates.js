import { registry } from './blocks/registry.js';
import { wikiRenderNestedBlocks, createRenderContext } from './render.js';

var templates = {};

export function registerTemplate(name, config) {
  templates[name] = config;
}

export function getTemplate(name) {
  return templates[name] || templates['guide'] || null;
}

export function getTemplates() {
  return Object.keys(templates).map(function(name) {
    var t = templates[name];
    return { name: name, label: t.label, icon: t.icon, description: t.description };
  });
}

export function renderTemplatePage(page, blocks, ctx) {
  var tmpl = getTemplate(page.page_type || 'guide');
  if (!tmpl) return null;
  if (tmpl.render) {
    return tmpl.render(page, blocks, ctx);
  }
  return null;
}

export function getTemplateSections(page_type) {
  var tmpl = getTemplate(page_type);
  return tmpl ? (tmpl.sections || []) : [];
}

registerTemplate('guide', {
  label: 'Guide',
  icon: 'book-open',
  description: 'Standard wiki guide page',
  heroClass: 'wiki-hero-guide',
  heroBadge: 'Guide',
  sections: ['content'],
  render: null
});

registerTemplate('weapon-db', {
  label: 'Weapon Database',
  icon: 'sword',
  description: 'Weapon statistics and comparisons',
  heroClass: 'wiki-hero-weapon',
  heroBadge: 'Weapon Database',
  showStats: true,
  showTier: true,
  sections: ['overview', 'stats', 'skills', 'builds', 'comparison'],
  render: null
});

registerTemplate('boss-guide', {
  label: 'Boss Guide',
  icon: 'skull',
  description: 'Boss strategy and encounter guide',
  heroClass: 'wiki-hero-boss',
  heroBadge: 'Boss Guide',
  showStats: true,
  showDifficulty: true,
  sections: ['overview', 'strategy', 'attacks', 'loot', 'teams'],
  render: null
});

registerTemplate('build-guide', {
  label: 'Build Guide',
  icon: 'shield',
  description: 'Character build and loadout guide',
  heroClass: 'wiki-hero-build',
  heroBadge: 'Build Guide',
  showStats: true,
  showPath: true,
  sections: ['overview', 'gear', 'skills', 'rotation'],
  render: null
});

registerTemplate('patch-notes', {
  label: 'Patch Notes',
  icon: 'file-text',
  description: 'Game patch notes and changelog',
  heroClass: 'wiki-hero-patch',
  heroBadge: 'Patch Notes',
  showDate: true,
  sections: ['new', 'changes', 'fixes', 'balance'],
  render: null
});

export function wikiGetTemplate(pageType) {
  return getTemplate(pageType);
}
