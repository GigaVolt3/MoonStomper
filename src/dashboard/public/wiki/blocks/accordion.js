import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { toast, showConfirmDialog } from '../context.js';
import { wikiRenderNestedBlocks, wikiChildContext, wikiNestedInsertPointHTML } from '../render.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.accordion.toggle': function (el) { window.wikiAccordionToggle(el); },
  'wiki.blocks.accordion.add-section': function () { window.wikiAccAddSection(); },
  'wiki.blocks.accordion.remove-section': function (el) {
    window.wikiAccRemoveSection(parseInt(el.dataset.sectionIndex, 10));
  }
});

registry.register('accordion', {
  label: 'Accordion',
  icon: 'chevrons-down',
  category: 'Layout',
  hasChildren: true,
  defaults: { sections: [{ title: 'Section 1', content: '', blocks: [], open: false }, { title: 'Section 2', content: '', blocks: [], open: false }] },
  render(d, ctx) {
    var sections = d.sections || [];
    if (!sections.length) return '<p class="wiki-muted">No sections.</p>';
    var html = '<div class="wiki-accordion">';
    sections.forEach(function(s, i) {
      var isOpen = s.open ? 'true' : 'false';
      var childCtx = wikiChildContext(ctx, 'sections', i);
      var bodyContent = '';
      if (s.blocks && s.blocks.length) {
        bodyContent = wikiRenderNestedBlocks(s.blocks, childCtx);
      } else if (s.content) {
        bodyContent = '<p>' + wikiEscape(s.content) + '</p>' + (ctx.readOnly ? '' : wikiNestedInsertPointHTML(childCtx, 0));
      } else {
        bodyContent = '<p class="wiki-muted">Empty section</p>' + (ctx.readOnly ? '' : wikiNestedInsertPointHTML(childCtx, 0));
      }
      html += '<div class="wiki-accordion-item"><button class="wiki-accordion-header" aria-expanded="' + isOpen + '" data-click="wiki.blocks.accordion.toggle"><span>' + wikiEscape(s.title || 'Section') + '</span><svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/></svg></button><div class="wiki-accordion-body" style="' + (s.open ? '' : 'display:none') + '">' + bodyContent + '</div></div>';
    });
    return html + '</div>';
  },
  editFields(d) {
    var sections = d.sections || [];
    var html = '<div id="wiki-acc-sections">';
    sections.forEach(function(s, i) {
      html += '<div class="wiki-acc-section" style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-bottom:10px;">';
      html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">';
      html += '<span style="font-weight:600;font-size:0.85rem;color:var(--text-secondary);">Section ' + (i + 1) + '</span>';
      html += '<button type="button" class="btn btn-danger btn-sm" data-click="wiki.blocks.accordion.remove-section" data-section-index="' + i + '" style="padding:2px 8px;font-size:0.75rem;">Remove</button>';
      html += '</div>';
      html += '<label style="display:block;margin-bottom:6px;">Title<input id="wiki-ed-acc-title-' + i + '" class="wiki-input" value="' + wikiEscape(s.title || '') + '"></label>';
      html += '<label style="display:block;margin-bottom:6px;">Content<textarea id="wiki-ed-acc-content-' + i + '" class="wiki-input" rows="3" style="width:100%;font-size:0.85rem;resize:vertical;" placeholder="Quick text content...">' + wikiEscape(s.content || '') + '</textarea></label>';
      html += '<label class="wiki-ed-check"><input type="checkbox" id="wiki-ed-acc-open-' + i + '"' + (s.open ? ' checked' : '') + '> Open by default</label>';
      html += '</div>';
    });
    html += '</div>';
    html += '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.accordion.add-section" style="margin-top:5px;">+ Add Section</button>';
    return html;
  },
  save(d, h) {
    var sections = d.sections || [];
    return { sections: sections.map(function(s, i) {
      var openEl = document.getElementById('wiki-ed-acc-open-' + i);
      var content = h.gl('wiki-ed-acc-content-' + i);
      var blocks = s.blocks || [];



      if (content && blocks.length === 0) {
        blocks = [{ id: 'blk_' + Date.now() + '_' + Math.random().toString(36).slice(2,6), type: 'text', data: { content: content } }];
      }
      return { title: h.gl('wiki-ed-acc-title-' + i), blocks: blocks, open: openEl ? openEl.checked : !!s.open };
    }) };
  }
});

window.wikiAccAddSection = function() {
  var overlay = document.getElementById('wiki-block-edit-overlay');
  if (!overlay) return;
  var d = overlay._blockData;
  if (!d) return;
  if (!d.sections) d.sections = [];
  d.sections.push({ title: 'New Section', content: '', blocks: [], open: false });
  wikiAccRebuildSections(d);
};

window.wikiAccRemoveSection = async function(idx) {
  var overlay = document.getElementById('wiki-block-edit-overlay');
  if (!overlay) return;
  var d = overlay._blockData;
  if (!d || !d.sections) return;
  if (d.sections.length <= 1) { toast('Need at least one section', 'error'); return; }
  if (!(await showConfirmDialog('Remove this section?'))) return;
  d.sections.splice(idx, 1);
  wikiAccRebuildSections(d);
};

function wikiAccRebuildSections(d) {
  var container = document.getElementById('wiki-acc-sections');
  if (!container) return;
  var sections = d.sections || [];
  var html = '';
  sections.forEach(function(s, i) {
    html += '<div class="wiki-acc-section" style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-bottom:10px;">';
    html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">';
    html += '<span style="font-weight:600;font-size:0.85rem;color:var(--text-secondary);">Section ' + (i + 1) + '</span>';
    html += '<button type="button" class="btn btn-danger btn-sm" data-click="wiki.blocks.accordion.remove-section" data-section-index="' + i + '" style="padding:2px 8px;font-size:0.75rem;">Remove</button>';
    html += '</div>';
    html += '<label style="display:block;margin-bottom:6px;">Title<input id="wiki-ed-acc-title-' + i + '" class="wiki-input" value="' + wikiEscape(s.title || '') + '"></label>';
    html += '<label style="display:block;margin-bottom:6px;">Content<textarea id="wiki-ed-acc-content-' + i + '" class="wiki-input" rows="3" style="width:100%;font-size:0.85rem;resize:vertical;" placeholder="Quick text content...">' + wikiEscape(s.content || '') + '</textarea></label>';
    html += '<label class="wiki-ed-check"><input type="checkbox" id="wiki-ed-acc-open-' + i + '"' + (s.open ? ' checked' : '') + '> Open by default</label>';
    html += '</div>';
  });
  container.innerHTML = html;
  if (window.updateLivePreview) window.updateLivePreview();
}
