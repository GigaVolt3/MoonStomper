import { registry } from './registry.js';
import { wikiEscape, wikiInlineText, wikiFormatName, wikiApplyTierBadges } from '../helpers.js';
import { wikiAnalyzeColumns, wikiCellClass, wikiComputeColumnWidths, wikiStickyColumnIndex, wikiIsMixedSize, wikiShouldBeCards, wikiRenderGuide } from '../column-analysis.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.table.copy': function (el) {
    var table = el.closest('.wiki-table-container')?.querySelector('table');
    if (!table) return;
    var csv = '';
    var rows = table.querySelectorAll('tr');
    rows.forEach(function (row) {
      var cells = row.querySelectorAll('th,td');
      var vals = [];
      cells.forEach(function (c) { vals.push(c.textContent.replace(/,/g, ' ')); });
      csv += vals.join(',') + '\n';
    });
    navigator.clipboard.writeText(csv).then(function () {
      var b = table.closest('.wiki-table-container').querySelector('.wiki-table-copy');
      b.textContent = 'Copied!';
      b.classList.add('copied');
      setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('copied'); }, 1500);
    });
  }
});

function renderTableCell(value, header) {
  if (!value) return '';
  var v = String(value).trim();

  var progressMatch = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (progressMatch) {
    var val = parseFloat(progressMatch[1]);
    var max = parseFloat(progressMatch[2]);
    var pct = Math.min(100, Math.max(0, (val / max) * 100));
    return '<div class="wiki-cell-progress"><div class="wiki-cell-progress-bar"><div class="wiki-cell-progress-fill" style="width:' + pct + '%;"></div></div><span class="wiki-cell-progress-text">' + wikiEscape(v) + '</span></div>';
  }

  if (/^\[.*\]$/.test(v)) {
    var tags = v.slice(1, -1).split(',').map(function(t) { return t.trim(); }).filter(Boolean);
    if (tags.length) {
      return tags.map(function(t) { return '<span class="wiki-cell-tag">' + wikiEscape(t) + '</span>'; }).join(' ');
    }
  }

  var formatted = wikiInlineText(wikiFormatName(v), header);
  var headerLower = (header || '').toLowerCase();
  if (/tier|rating|rank|score|grade|pvp|pve|gvg/.test(headerLower)) {
    formatted = wikiApplyTierBadges(formatted);
  }
  return formatted;
}

function renderTable(d, typeName) {
  if (!(d.headers && d.headers.length && d.rows && d.rows.length)) {
    return '<div class="wiki-table-empty"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="9" x2="9" y2="20"></line></svg><span>No rows yet — add some to this table.</span></div>';
  }
  var colInfo = wikiAnalyzeColumns(d.headers, d.rows);
  if (wikiIsMixedSize(d.headers, d.rows) || wikiShouldBeCards(colInfo, d.headers)) {
    return wikiRenderGuide(d.headers, d.rows);
  }
  var headers = d.headers || [];
  var rows = d.rows || [];
  var isLastText = headers.length > 0 && colInfo.length > 0 && colInfo[headers.length - 1] && (colInfo[headers.length - 1].type === 'desc' || colInfo[headers.length - 1].type === 'large');
  var stickyCi = wikiStickyColumnIndex(headers, rows);
  var colWidths = wikiComputeColumnWidths(colInfo);
  var h = headers.map(function(h, ci) {
    var cls = wikiCellClass(h, colInfo, ci);
    if (ci === stickyCi) cls += ' wiki-col-sticky';
    if (ci === headers.length - 1 && isLastText) cls += ' wiki-col-last-text';
    return '<th class="' + cls + '">' + wikiEscape(h) + '</th>';
  }).join('');
  var r = rows.map(function(row) {
    return '<tr>' + (row || []).map(function(c, ci) {
      var fmt = renderTableCell(c || '', headers[ci]);
      var cls = wikiCellClass(headers[ci] || '', colInfo, ci);
      if (ci === stickyCi) cls += ' wiki-col-sticky';
      if (ci === headers.length - 1 && isLastText) cls += ' wiki-col-last-text';
      return '<td class="' + cls + '" data-label="' + (headers[ci] || '') + '">' + fmt + '</td>';
    }).join('') + '</tr>';
  }).join('');
  var tableClass = typeName === 'comparison_table' ? 'wiki-table wiki-comparison-table' : 'wiki-table';
  var tableCsv = headers.join(',') + '\n' + rows.map(function(row) { return (row || []).join(','); }).join('\n');
  return '<div class="wiki-table-container"><button class="wiki-copy-btn wiki-table-copy" data-click="wiki.blocks.table.copy">Copy</button><table class="' + tableClass + '">' + colWidths + '<thead><tr>' + h + '</tr></thead><tbody>' + r + '</tbody></table></div>';
}

function editFieldsTable(d) {
  return '<label>Headers (comma separated)<input id="wiki-ed-headers" class="wiki-input" placeholder="e.g. Item, Rarity, Power" value="' + wikiEscape((d.headers||[]).join(', ')) + '"></label>' + 
         '<label>Rows (one per line, cells separated by |)' + 
         '<div class="wiki-hint" style="margin-top:-4px;margin-bottom:8px;">Example: Sword | [Rare, Weapon] | 150</div>' +
         '<textarea id="wiki-ed-rows" class="wiki-input wiki-textarea" rows="6" placeholder="Sword | [Rare, Weapon] | 150\nShield | [Epic, Armor] | 200">' + wikiEscape((d.rows||[]).map(function(r){return(r||[]).join(' | ')}).join('\n')) + '</textarea></label>' + 
         '<div class="wiki-hint" style="margin-top:8px;padding:8px;background:var(--bg-secondary);border-radius:4px;">' +
         '<strong>Formatting Tips:</strong><br>' +
         '&bull; Tags: <code>[Fire, DPS]</code><br>' +
         '&bull; Progress Bars: <code>75/100</code><br>' +
         '&bull; Bold: <code>**Strong**</code><br>' +
         '&bull; Leave a cell empty with just spaces between pipes.' +
         '</div>';
}

function saveTable(d, h) {
  return { headers: h.gCSV('wiki-ed-headers'), rows: h.gRows('wiki-ed-rows') };
}

registry.register('table', {
  label: 'Table',
  icon: 'table',
  category: 'Data',
  defaults: { headers: ['Column 1', 'Column 2'], rows: [['', '']] },
  render: function(d) { return renderTable(d, 'table'); },
  editFields: editFieldsTable,
  save: saveTable
});

registry.register('stat_table', {
  label: 'Stat Table',
  icon: 'bar-chart-2',
  category: 'Data',
  defaults: { headers: ['Stat', 'Value', 'Notes'], rows: [['', '', '']] },
  render: function(d) {
    if (d.headers && d.headers.length === 2 && d.rows && d.rows.length <= 24) {
      var html = '<div class="wiki-stat-grid">';
      for (var i = 0; i < d.rows.length; i++) {
        var row = d.rows[i] || [];
        html += '<div class="wiki-stat-row"><span class="wiki-stat-label">' + wikiEscape(row[0] || '') + '</span><span class="wiki-stat-value">' + wikiInlineText(wikiFormatName(row[1] || '')) + '</span></div>';
      }
      return html + '</div>';
    }
    return renderTable(d, 'stat_table');
  },
  editFields(d) {
    return '<label>Headers (comma separated)<input id="wiki-ed-headers" class="wiki-input" placeholder="e.g. Stat, Value" value="' + wikiEscape((d.headers||[]).join(', ')) + '"></label>' + 
           '<label>Rows (one per line, cells separated by |)' + 
           '<div class="wiki-hint" style="margin-top:-4px;margin-bottom:8px;">Example: Attack Power | 1500</div>' +
           '<textarea id="wiki-ed-rows" class="wiki-input wiki-textarea" rows="6" placeholder="Attack Power | 1500\nDefense | 1200">' + wikiEscape((d.rows||[]).map(function(r){return(r||[]).join(' | ')}).join('\n')) + '</textarea></label>' + 
           '<div class="wiki-hint" style="margin-top:8px;padding:8px;background:var(--bg-secondary);border-radius:4px;">' +
           '<strong>Formatting Tips:</strong><br>' +
           '&bull; Keep stats concise for best display.<br>' +
           '&bull; Bold: <code>**Strong**</code>' +
           '</div>';
  },
  save: saveTable
});

registry.register('comparison_table', {
  label: 'Comparison Table',
  icon: 'columns',
  category: 'Data',
  defaults: { headers: ['Feature', 'Option A', 'Option B'], rows: [['', '', '']] },
  render: function(d) { return renderTable(d, 'comparison_table'); },
  editFields: editFieldsTable,
  save: saveTable
});
