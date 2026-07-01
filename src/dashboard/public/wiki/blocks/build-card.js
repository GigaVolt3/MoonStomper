import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('build_card', {
  label: 'Build Card',
  icon: 'shield',
  category: 'Game',
  defaults: {
    name: 'Build Name', weapon: '', role: '', content: 'PvE', difficulty: 'Medium',
    stats: { primary: '', secondary: '' },
    gear: { armor: '', weapons: '', accessories: '' },
    skills: { skill1: '', skill2: '', skill3: '' },
    inner_ways: { slot1: '', slot2: '', slot3: '', slot4: '' },
    rotation: '', explanation: '', pros: [], cons: [], patch: ''
  },
  render(d) {
    var html = '<div class="wiki-build-block">';
    html += '<div class="wiki-build-header"><h3>' + wikiEscape(d.name || '') + '</h3>';
    if (d.role) html += '<span class="wiki-build-role">' + wikiEscape(d.role) + '</span>';
    if (d.difficulty) html += '<span class="wiki-build-diff">' + wikiEscape(d.difficulty) + '</span>';
    html += '</div>';
    if (d.weapon) html += '<div class="wiki-build-section"><strong>Weapon:</strong> ' + wikiEscape(d.weapon) + '</div>';
    if (d.stats) {
      var stats = [];
      if (d.stats.primary) stats.push('<strong>Primary:</strong> ' + wikiEscape(d.stats.primary));
      if (d.stats.secondary) stats.push('<strong>Secondary:</strong> ' + wikiEscape(d.stats.secondary));
      if (stats.length) html += '<div class="wiki-build-section">' + stats.join(' &middot; ') + '</div>';
    }
    if (d.gear) {
      var gear = [];
      if (d.gear.armor) gear.push('Armor: ' + wikiEscape(d.gear.armor));
      if (d.gear.weapons) gear.push('Weapons: ' + wikiEscape(d.gear.weapons));
      if (d.gear.accessories) gear.push('Accessories: ' + wikiEscape(d.gear.accessories));
      if (gear.length) html += '<div class="wiki-build-section"><strong>Gear:</strong> ' + gear.join(' | ') + '</div>';
    }
    if (d.skills) {
      var skills = [d.skills.skill1, d.skills.skill2, d.skills.skill3].filter(Boolean);
      if (skills.length) html += '<div class="wiki-build-section"><strong>Skills:</strong> ' + skills.map(wikiEscape).join(', ') + '</div>';
    }
    if (d.inner_ways) {
      var iws = [d.inner_ways.slot1, d.inner_ways.slot2, d.inner_ways.slot3, d.inner_ways.slot4].filter(Boolean);
      if (iws.length) html += '<div class="wiki-build-section"><strong>Inner Ways:</strong> ' + iws.map(wikiEscape).join(', ') + '</div>';
    }
    if (d.rotation) html += '<div class="wiki-build-section"><strong>Rotation:</strong> ' + wikiEscape(d.rotation) + '</div>';
    if (d.explanation) html += '<div class="wiki-build-section"><strong>Explanation:</strong> ' + wikiEscape(d.explanation) + '</div>';
    if (d.pros && d.pros.length) html += '<div class="wiki-build-section"><strong>Pros:</strong><ul>' + d.pros.map(function(p) { return '<li>' + wikiEscape(p) + '</li>'; }).join('') + '</ul></div>';
    if (d.cons && d.cons.length) html += '<div class="wiki-build-section"><strong>Cons:</strong><ul>' + d.cons.map(function(c) { return '<li>' + wikiEscape(c) + '</li>'; }).join('') + '</ul></div>';
    if (d.patch) html += '<div class="wiki-build-section wiki-build-patch"><strong>Patch:</strong> ' + wikiEscape(d.patch) + '</div>';
    html += '</div>';
    return html;
  },
  editFields(d) {
    return '<div class="wiki-ed-build"><label>Build Name<input id="wiki-ed-name" class="wiki-input" value="' + wikiEscape(d.name||'') + '"></label><label>Weapon<input id="wiki-ed-weapon" class="wiki-input" value="' + wikiEscape(d.weapon||'') + '"></label><label>Role<input id="wiki-ed-role" class="wiki-input" value="' + wikiEscape(d.role||'') + '"></label><label>Content<input id="wiki-ed-content" class="wiki-input" value="' + wikiEscape(d.content||'') + '"></label><label>Difficulty<input id="wiki-ed-difficulty" class="wiki-input" value="' + wikiEscape(d.difficulty||'') + '"></label><label>Primary Stat<input id="wiki-ed-stat-pri" class="wiki-input" value="' + wikiEscape(d.stats?.primary||'') + '"></label><label>Secondary Stat<input id="wiki-ed-stat-sec" class="wiki-input" value="' + wikiEscape(d.stats?.secondary||'') + '"></label><label>Armor<input id="wiki-ed-gear-armor" class="wiki-input" value="' + wikiEscape(d.gear?.armor||'') + '"></label><label>Weapons<input id="wiki-ed-gear-weapons" class="wiki-input" value="' + wikiEscape(d.gear?.weapons||'') + '"></label><label>Accessories<input id="wiki-ed-gear-acc" class="wiki-input" value="' + wikiEscape(d.gear?.accessories||'') + '"></label><label>Skill 1<input id="wiki-ed-skill1" class="wiki-input" value="' + wikiEscape(d.skills?.skill1||'') + '"></label><label>Skill 2<input id="wiki-ed-skill2" class="wiki-input" value="' + wikiEscape(d.skills?.skill2||'') + '"></label><label>Skill 3<input id="wiki-ed-skill3" class="wiki-input" value="' + wikiEscape(d.skills?.skill3||'') + '"></label><label>Inner Way 1<input id="wiki-ed-iw1" class="wiki-input" value="' + wikiEscape(d.inner_ways?.slot1||'') + '"></label><label>Inner Way 2<input id="wiki-ed-iw2" class="wiki-input" value="' + wikiEscape(d.inner_ways?.slot2||'') + '"></label><label>Inner Way 3<input id="wiki-ed-iw3" class="wiki-input" value="' + wikiEscape(d.inner_ways?.slot3||'') + '"></label><label>Inner Way 4<input id="wiki-ed-iw4" class="wiki-input" value="' + wikiEscape(d.inner_ways?.slot4||'') + '"></label><label>Rotation<textarea id="wiki-ed-rotation" class="wiki-input wiki-textarea" rows="2">' + wikiEscape(d.rotation||'') + '</textarea></label><label>Explanation<textarea id="wiki-ed-explanation" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.explanation||'') + '</textarea></label><label>Pros (one per line)<textarea id="wiki-ed-pros" class="wiki-input wiki-textarea" rows="3">' + wikiEscape((d.pros||[]).join('\n')) + '</textarea></label><label>Cons (one per line)<textarea id="wiki-ed-cons" class="wiki-input wiki-textarea" rows="3">' + wikiEscape((d.cons||[]).join('\n')) + '</textarea></label><label>Patch Version<input id="wiki-ed-patch" class="wiki-input" value="' + wikiEscape(d.patch||'') + '"></label></div>';
  },
  save(d, h) {
    return {
      name: h.gl('wiki-ed-name'), weapon: h.gl('wiki-ed-weapon'), role: h.gl('wiki-ed-role'),
      content: h.gl('wiki-ed-content'), difficulty: h.gl('wiki-ed-difficulty'),
      stats: { primary: h.gl('wiki-ed-stat-pri'), secondary: h.gl('wiki-ed-stat-sec') },
      gear: { armor: h.gl('wiki-ed-gear-armor'), weapons: h.gl('wiki-ed-gear-weapons'), accessories: h.gl('wiki-ed-gear-acc') },
      skills: { skill1: h.gl('wiki-ed-skill1'), skill2: h.gl('wiki-ed-skill2'), skill3: h.gl('wiki-ed-skill3') },
      inner_ways: { slot1: h.gl('wiki-ed-iw1'), slot2: h.gl('wiki-ed-iw2'), slot3: h.gl('wiki-ed-iw3'), slot4: h.gl('wiki-ed-iw4') },
      rotation: h.gl('wiki-ed-rotation'), explanation: h.gl('wiki-ed-explanation'),
      pros: h.gLines('wiki-ed-pros'), cons: h.gLines('wiki-ed-cons'), patch: h.gl('wiki-ed-patch')
    };
  }
});
