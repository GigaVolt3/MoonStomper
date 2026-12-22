import { wikiEscape, wikiInlineText } from './helpers.js';

export function wikiParseLabels(text) {
  if (!text || text.indexOf('**') < 0) return null;
  var parts = text.split(/\*\*([^*]+)\*\*:\s*/);
  if (parts.length < 3) return null;
  var labels = [];
  for (var i = 1; i + 1 < parts.length; i += 2) {
    var label = parts[i].trim();
    var value = parts[i + 1].trim();
    if (label && value) labels.push({ label: label, value: value });
  }
  return labels.length > 0 ? labels : null;
}

export function wikiClassifyLabel(label) {
  var l = label.toLowerCase().trim();
  if (l === 'role' || l === 'overview' || l.indexOf('role') >= 0) return 'role';
  if (l.indexOf('weapon') >= 0) return 'weapons';
  if (l.indexOf('gear') >= 0 || l.indexOf('equipment') >= 0 || l.indexOf('set') >= 0) return 'gear';
  if (l.indexOf('skill') >= 0 || l.indexOf('inner way') >= 0 || l.indexOf('ability') >= 0) return 'skills';
  if (l === 'pve' || l === 'pvp' || l === 'gvg' || l === 'ratings' || l === 'rating' || l.indexOf('tier') >= 0) return 'ratings';
  if (l === 'tune' || l.indexOf('tuning') >= 0 || l.indexOf('stat priority') >= 0) return 'tune';
  if (l.indexOf('rotation') >= 0) return 'rotation';
  if (l.indexOf('recommend') >= 0) return 'recommended';
  return 'generic';
}

export function wikiRenderRoleCard(value) {
  var rendered = wikiInlineText(value);
  return '<div class="wiki-role-card"><div class="wiki-role-icon"><i data-lucide="swords" aria-hidden="true"></i></div><div class="wiki-role-content"><span class="wiki-role-label">Role</span><span class="wiki-role-value">' + rendered + '</span></div></div>';
}

export function wikiRenderWeaponsCard(value) {
  var weapons = value.split(/[,+]/).map(function(s) { return s.trim(); }).filter(Boolean);
  var chips = weapons.map(function(w) {
    var name = w.replace(/\s*\([^)]*\)\s*/g, '').trim();
    return '<span class="wiki-weapon-chip">' + wikiEscape(name) + '</span>';
  }).join('');
  return '<div class="wiki-weapons-card"><div class="wiki-weapons-label">Weapons</div><div class="wiki-weapons-list">' + chips + '</div></div>';
}

export function wikiRenderGearCard(value) {
  var alternatives = value.split(/\s+or\s+/i).map(function(s) { return s.trim(); }).filter(Boolean);
  var combosHtml = alternatives.map(function(alt) {
    var note = '';
    var noteMatch = alt.match(/\s*\(([^)]+)\)\s*$/);
    if (noteMatch) { note = wikiEscape(noteMatch[1]); alt = alt.replace(/\s*\([^)]+\)\s*$/, '').trim(); }
    var sets = alt.split('+').map(function(s) { return s.trim(); }).filter(Boolean);
    var setsHtml = sets.map(function(s) { return '<span class="wiki-gear-set">' + wikiEscape(s) + '</span>'; }).join('<span class="wiki-gear-plus">+</span>');
    return '<div class="wiki-gear-combo">' + setsHtml + (note ? ' <span class="wiki-gear-note">' + note + '</span>' : '') + '</div>';
  }).join('');
  return '<div class="wiki-gear-card"><div class="wiki-gear-label">Gear</div><div class="wiki-gear-combos">' + combosHtml + '</div></div>';
}

export function wikiRenderSkillsCard(label, value) {
  var skills = value.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
  var items = skills.map(function(s) {
    var name = s; var desc = ''; var tag = '';
    var descMatch = s.match(/^([^(]+)\s*\(([^)]+)\)\s*$/);
    if (descMatch) { name = descMatch[1].trim(); desc = wikiEscape(descMatch[2]); if (descMatch[2].trim().split(/\s+/).length <= 2) tag = desc; }
    return '<div class="wiki-skill-item"><span class="wiki-skill-name">' + wikiEscape(name) + '</span>' + (desc && !tag ? '<span class="wiki-skill-desc">' + desc + '</span>' : '') + (tag ? '<span class="wiki-skill-tag">' + tag + '</span>' : '') + '</div>';
  }).join('');
  return '<div class="wiki-skills-card"><div class="wiki-skills-label">' + wikiEscape(label) + '</div><div class="wiki-skills-list">' + items + '</div></div>';
}

export function wikiRenderRatingsGroup(ratings) {
  var items = ratings.map(function(r) {
    var value = r.value;
    var tierMatch = value.match(/\b(SS|S|A\+|A|B\+|B|C)\s*-?\s*tier\b/i);
    var tier = tierMatch ? tierMatch[1].toUpperCase() : '';
    if (tier === 'A+') { tier = 'A+'; }
    var tierBadge = '';
    if (tier) {
      var tierClass = tier === 'A+' ? 'a' : tier.toLowerCase();
      tierBadge = '<span class="wiki-tier ' + tierClass + '">' + tier + '</span>';
    }
    var note = value.replace(/\b(SS|S|A\+?|B\+?|C)\s*-?\s*tier\b[^,.]*[,.]?\s*/gi, '').trim();
    note = note ? ' <span class="wiki-rating-note">' + wikiEscape(note) + '</span>' : '';
    return '<div class="wiki-rating-item"><span class="wiki-rating-label">' + wikiEscape(r.label) + '</span>' + tierBadge + note + '</div>';
  }).join('');
  return '<div class="wiki-ratings-card">' + items + '</div>';
}

export function wikiRenderTuneCard(label, value) {
  var steps = value.split(/[\u2192,]+/).map(function(s) { return s.trim(); }).filter(Boolean);
  var stepsHtml = steps.map(function(s, i) {
    var stepHtml = '<span class="wiki-tune-step">' + wikiEscape(s) + '</span>';
    return (i > 0 ? '<span class="wiki-tune-arrow">\u2192</span>' : '') + stepHtml;
  }).join('');
  return '<div class="wiki-tune-card"><div class="wiki-tune-label">' + wikiEscape(label) + '</div><div class="wiki-tune-steps">' + stepsHtml + '</div></div>';
}

export function wikiRenderRotationCard(label, value) {
  var steps = value.split(/[,.]/).map(function(s) { return s.trim(); }).filter(function(s) { return s.length > 2; });
  var listItems = steps.map(function(s) { return '<li>' + wikiEscape(s) + '</li>'; }).join('');
  return '<div class="wiki-rotation-card"><div class="wiki-rotation-label">' + wikiEscape(label) + '</div><ol class="wiki-rotation-steps">' + listItems + '</ol></div>';
}

export function wikiRenderRecommendedCard(value) {
  return '<div class="wiki-recommend-card"><span class="wiki-recommend-icon"><i data-lucide="star" aria-hidden="true"></i></span><span class="wiki-recommend-text">' + wikiInlineText(value) + '</span></div>';
}

export function wikiRenderGenericCard(label, value) {
  return '<div class="wiki-generic-card"><div class="wiki-generic-label">' + wikiEscape(label) + '</div><div class="wiki-generic-value">' + wikiInlineText(value) + '</div></div>';
}
