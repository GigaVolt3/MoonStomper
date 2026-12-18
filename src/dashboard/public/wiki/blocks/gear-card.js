import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { showConfirmDialog } from '../context.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.gear-card.add-stat': function () { window.wikiGearCardAddStat(); },
  'wiki.blocks.gear-card.remove-stat': async function (el) {
    if (!(await showConfirmDialog('Remove this stat?'))) return;
    el.closest('.wiki-gear-stat-row')?.remove();
  }
});

window.wikiGearCardAddStat = function() {
  var container = document.getElementById('wiki-gear-stats-container');
  if (!container) return;
  var idx = container.children.length;
  var html = '<div class="wiki-gear-stat-row" data-stat-index="' + idx + '">' +
    '<label>Stat ' + (idx + 1) + ' Name<input id="wiki-ed-stat-name-' + idx + '" class="wiki-input" value=""></label>' +
    '<label>Stat ' + (idx + 1) + ' Value<input id="wiki-ed-stat-val-' + idx + '" class="wiki-input" value=""></label>' +
    '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.gear-card.remove-stat">Remove</button>' +
    '</div>';
  container.insertAdjacentHTML('beforeend', html);
};

registry.register('gear_card', {
  label: 'Gear Card',
  icon: 'shield',
  category: 'Game',
  defaults: { name: '', rarity: '', stats: {}, set_bonus: '' },
  render(d) {
    var statsHtml = '';
    if (d.stats && typeof d.stats === 'object') {
      statsHtml = Object.entries(d.stats).map(function(entry) {
        return '<div class="wiki-gear-stat"><span class="wiki-gear-stat-label">' + wikiEscape(entry[0]) + '</span><span class="wiki-gear-stat-value">' + wikiEscape(entry[1]) + '</span></div>';
      }).join('');
    }
    return '<div class="wiki-gear-card-block">' +
      '<div class="wiki-gear-card-header"><span class="wiki-gear-card-name">' + wikiEscape(d.name || '') + '</span>' +
      (d.rarity ? '<span class="wiki-gear-card-rarity">' + wikiEscape(d.rarity) + '</span>' : '') + '</div>' +
      (statsHtml ? '<div class="wiki-gear-card-stats">' + statsHtml + '</div>' : '') +
      (d.set_bonus ? '<div class="wiki-gear-card-set">Set Bonus: ' + wikiEscape(d.set_bonus) + '</div>' : '') +
      '</div>';
  },
  editFields(d) {
    var statsEntries = d.stats && typeof d.stats === 'object' ? Object.entries(d.stats) : [];
    var statsFields = statsEntries.map(function(entry, i) {
      return '<div class="wiki-gear-stat-row" data-stat-index="' + i + '">' +
        '<label>Stat ' + (i + 1) + ' Name<input id="wiki-ed-stat-name-' + i + '" class="wiki-input" value="' + wikiEscape(entry[0]) + '"></label>' +
        '<label>Stat ' + (i + 1) + ' Value<input id="wiki-ed-stat-val-' + i + '" class="wiki-input" value="' + wikiEscape(entry[1]) + '"></label>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.gear-card.remove-stat">Remove</button>' +
        '</div>';
    }).join('');
    return '<label>Name<input id="wiki-ed-name" class="wiki-input" value="' + wikiEscape(d.name||'') + '"></label><label>Rarity<input id="wiki-ed-rarity" class="wiki-input" value="' + wikiEscape(d.rarity||'') + '"></label>' +
      '<div id="wiki-gear-stats-container">' + statsFields + '</div>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.gear-card.add-stat" style="width:100%;margin-bottom:8px;">+ Add Stat</button>' +
      '<label>Set Bonus<textarea id="wiki-ed-set-bonus" class="wiki-input wiki-textarea" rows="2">' + wikiEscape(d.set_bonus||'') + '</textarea></label>';
  },
  save(d, h) {
    var statsEntries = d.stats && typeof d.stats === 'object' ? Object.entries(d.stats) : [];
    var stats = {};
    statsEntries.forEach(function(entry, i) {
      var name = h.gl('wiki-ed-stat-name-' + i);
      var val = h.gl('wiki-ed-stat-val-' + i);
      if (name) stats[name] = val;
    });
    return { name: h.gl('wiki-ed-name'), rarity: h.gl('wiki-ed-rarity'), stats: stats, set_bonus: h.gl('wiki-ed-set-bonus') };
  }
});
