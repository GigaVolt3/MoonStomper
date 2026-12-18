import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { showConfirmDialog } from '../context.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.checklist.add-item': function () { window.wikiChecklistAddItem(); },
  'wiki.blocks.checklist.remove-item': async function (el) {
    if (!(await showConfirmDialog('Remove this checklist item?'))) return;
    el.closest('.wiki-checklist-edit-row')?.remove();
  }
});

window.wikiChecklistAddItem = function() {
  var container = document.getElementById('wiki-checklist-items-container');
  if (!container) return;
  var idx = container.children.length;
  var html = '<div class="wiki-checklist-edit-row" data-item-index="' + idx + '">' +
    '<input type="checkbox" id="wiki-ed-check-' + idx + '" class="wiki-checklist-edit-checkbox">' +
    '<input id="wiki-ed-check-text-' + idx + '" class="wiki-input wiki-checklist-edit-text" value="" placeholder="Task text">' +
    '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.checklist.remove-item">Remove</button>' +
    '</div>';
  container.insertAdjacentHTML('beforeend', html);
};

registry.register('checklist', {
  label: 'Checklist',
  icon: 'check-square',
  category: 'Content',
  defaults: { items: [{ text: 'Task 1', checked: false }, { text: 'Task 2', checked: false }] },
  render(d) {
    var items = d.items || [];
    if (!items.length) return '<p class="wiki-muted">Empty checklist.</p>';
    var html = '<div class="wiki-checklist">';
    items.forEach(function(item) {
      var checked = item.checked ? ' checked' : '';
      html += '<div class="wiki-checklist-item"><span class="wiki-checkbox' + checked + '"></span><span class="wiki-checklist-text' + (item.checked ? ' wiki-checked' : '') + '">' + wikiEscape(item.text || '') + '</span></div>';
    });
    return html + '</div>';
  },
  editFields(d) {
    var items = d.items || [];
    var itemFields = items.map(function(item, i) {
      return '<div class="wiki-checklist-edit-row" data-item-index="' + i + '">' +
        '<input type="checkbox" id="wiki-ed-check-' + i + '" class="wiki-checklist-edit-checkbox"' + (item.checked ? ' checked' : '') + '>' +
        '<input id="wiki-ed-check-text-' + i + '" class="wiki-input wiki-checklist-edit-text" value="' + wikiEscape(item.text || '') + '">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.checklist.remove-item">Remove</button>' +
        '</div>';
    }).join('');
    return '<div id="wiki-checklist-items-container">' + itemFields + '</div>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.checklist.add-item" style="width:100%;margin-top:8px;">+ Add Item</button>';
  },
  save(d, h) {
    var items = d.items || [];
    return { items: items.map(function(item, i) {
      var el = document.getElementById('wiki-ed-check-' + i);
      var textEl = document.getElementById('wiki-ed-check-text-' + i);
      return {
        text: textEl ? textEl.value : item.text,
        checked: el ? el.checked : item.checked
      };
    }) };
  }
});
