import { wikiEscape, wikiInlineText, wikiFormatName } from './helpers.js';

export function wikiIsMixedSize(headers, rows) {
  if (!rows || rows.length < 2 || !headers || headers.length < 3) return false;
  var avgs = [];
  for (var ci = 0; ci < headers.length; ci++) {
    var total = 0;
    for (var ri = 0; ri < rows.length; ri++) {
      total += (rows[ri][ci] || '').length;
    }
    avgs.push(total / rows.length);
  }
  var short = 0;
  var long = 0;
  for (let ci = 0; ci < avgs.length; ci++) {
    if (avgs[ci] > 200) long++;
    else if (avgs[ci] < 60) short++;
  }
  return long === 1 && short >= 1;
}

export function wikiShouldBeCards(colInfo, headers) {
  if (!headers || headers.length >= 4) return false;
  if (!colInfo) return false;
  return colInfo.some(function(c) { return c.type === 'desc' || c.type === 'large' || c.avgLen > 100; });
}

export function wikiParseGuideText(text) {
  if (!text) return '';
  var segs = text.split(/\s*[\u2014\u2013\u2192|]\s*|\n+/g).filter(Boolean);
  var sections = [];
  var current = null;
  for (var si = 0; si < segs.length; si++) {
    var s = segs[si].trim();
    if (!s) continue;
    var lower = s.toLowerCase();
    if (/^(pve|pvp|stats|gear|notes|weapons?)$/i.test(lower)) {
      current = { label: s, items: [] };
      sections.push(current);
    } else {
      if (!current) { current = { label: '', items: [] }; sections.push(current); }
      current.items.push(s);
    }
  }
  if (!sections.length) return wikiInlineText(text);
  var html = '';
  for (let si = 0; si < sections.length; si++) {
    var sec = sections[si];
    if (sec.label) html += '<div class="wg-sect-label">' + wikiEscape(sec.label) + '</div>';
    html += '<ul class="wg-list">';
    for (var ii = 0; ii < sec.items.length; ii++) {
      html += '<li class="wg-item">' + wikiInlineText(sec.items[ii]) + '</li>';
    }
    html += '</ul>';
  }
  return html;
}

export function wikiGuideRow(row, headers) {
  var name = (row[0]||'').trim() || '\u2014';
  var tier = '';
  var meta = [];
  var longTexts = [];
  for (var ci = 0; ci < headers.length && ci < row.length; ci++) {
    var val = (row[ci]||'').trim();
    if (ci === 0) continue;
    var headerLower = (headers[ci] || '').toLowerCase();
    var isTierCol = /tier|rating|rank/i.test(headerLower);
    if (val.length > 100 || (isTierCol && val.length > 60)) {
      longTexts.push({ l: headers[ci], v: val });
    } else {
      meta.push({ l: headers[ci], v: wikiFormatName(val) });
    }
  }
  var headHtml = wikiEscape(wikiFormatName(name));
  if (tier) headHtml += ' ' + tier;
  var metaHtml = '';
  if (meta.length) {
    metaHtml += '<div class="wg-meta">';
    for (var m = 0; m < meta.length; m++) {
      metaHtml += '<span class="wg-meta-item"><span class="wg-meta-label">'+wikiEscape(meta[m].l)+'</span> <span class="wg-meta-value">' + wikiEscape(meta[m].v) + '</span></span>';
    }
    metaHtml += '</div>';
  }
  var bodyHtml = '';
  for (var li = 0; li < longTexts.length; li++) {
    const headerLower = (longTexts[li].l || '').toLowerCase();
    const isTierCol = /tier|rating|rank/i.test(headerLower);
    if (isTierCol) {
      bodyHtml += '<div class="wg-body wg-body-tier">' + wikiInlineText(wikiFormatName(longTexts[li].v), longTexts[li].l || 'rating') + '</div>';
    } else {
      var parsed = wikiParseGuideText(longTexts[li].v);
      bodyHtml += '<div class="wg-body">'+parsed+'</div>';
    }
  }
  var html = '<div class="wg-row">';
  html += '<div class="wg-head">' + headHtml + '</div>';
  html += metaHtml;
  html += bodyHtml;
  html += '</div>';
  return html;
}

export function wikiRenderGuide(headers, rows) {
  var out = '';
  for (var i = 0; i < rows.length; i++) {
    out += wikiGuideRow(rows[i], headers);
    if (i < rows.length - 1) out += '<div class="wg-sep"></div>';
  }
  return '<div class="wg-grid">'+out+'</div>';
}

export function wikiColumnType(header) {
  if (!header) return '';
  var h = header.toLowerCase().trim();
  var tinyKeys = ['id', '#', 'no', 'number', 'order', 'rank', 'level', 'slot', 'count'];
  var shortKeys = ['tier', 'rarity', 'difficulty', 'color', 'colour', 'cn name', 'cn'];
  var idKeys = ['name', 'set', 'weapon', 'title', 'class', 'build', 'skill', 'role', 'key', 'label', 'path', 'item', 'stat', 'type', 'category'];
  var mediumKeys = ['target', 'requirement', 'condition', 'cost', 'cooldown', 'range', 'duration', 'modifier', 'rate', 'chance', 'percent', 'multiplier', 'limit', 'threshold', 'rating', 'ratings'];
  var largeKeys = ['notes', 'description', 'effect', 'trigger', 'explanation', 'guide', 'details', 'lore', 'tooltip', 'info', 'ability', 'passive', 'summary', 'overview', 'tip', 'how', 'result', 'outcome', 'why', 'reason', 'identity', 'bonus', 'impact', 'note', 'analysis', 'content', 'text', 'comment', 'calculation', 'formula', 'tuning', 'what it does', 'what it raises', 'priority for', 'damage calculation'];
  for (let i = 0; i < tinyKeys.length; i++) { if (h.indexOf(tinyKeys[i]) >= 0) return 'tiny'; }
  for (let i = 0; i < shortKeys.length; i++) { if (h.indexOf(shortKeys[i]) >= 0) return 'small'; }
  for (let i = 0; i < idKeys.length; i++) { if (h.indexOf(idKeys[i]) >= 0) return 'id'; }
  for (let i = 0; i < mediumKeys.length; i++) { if (h.indexOf(mediumKeys[i]) >= 0) return 'medium'; }
  for (let i = 0; i < largeKeys.length; i++) { if (h.indexOf(largeKeys[i]) >= 0) return 'large'; }
  return '';
}

export function wikiComputeColumnWidths(colInfo) {
  if (!colInfo || colInfo.length === 0) return '';
  var cols = [];
  for (var ci = 0; ci < colInfo.length; ci++) {
    var info = colInfo[ci];
    var type = info.type || 'normal';
    if (type === 'desc' || type === 'large') { cols[ci] = null; continue; }
    var px;
    if (type === 'sparse' || type === 'tiny') { px = 80; }
    else if (type === 'small') { px = 120; }
    else if (type === 'id') { px = 180; }
    else if (type === 'medium') { px = 220; }
    else {
      if (info.avgLen > 150) { px = 350; }
      else if (info.avgLen > 80) { px = 260; }
      else { px = 180; }
    }
    cols[ci] = px;
  }
  var colGroup = cols.map(function(p) {
    return p !== null && p !== undefined ? '<col style="width:' + p + 'px">' : '<col>';
  }).join('');
  return '<colgroup>' + colGroup + '</colgroup>';
}

export function wikiStickyColumnIndex(headers, rows) {
  if (!rows || rows.length === 0 || !headers || headers.length < 2) return 0;
  var allNumeric = rows.every(function(row) {
    var val = (row[0] || '').trim();
    return val !== '' && /^\d+$/.test(val);
  });
  return allNumeric ? 1 : 0;
}

export function wikiCellClass(header, colInfo, ci) {
  if (colInfo && ci !== undefined && colInfo[ci]) {
    var info = colInfo[ci];
    if (info.isNumeric && info.type !== 'id' && info.type !== 'desc' && info.type !== 'large') return 'wiki-col-num';
    if (info.type === 'sparse') return 'wiki-col-sparse';
    if (info.type === 'tiny') return 'wiki-col-tiny';
    if (info.type === 'id') return 'wiki-col-id';
    if (info.type === 'desc') return 'wiki-col-desc';
    if (info.type === 'small') return 'wiki-col-small';
    if (info.type === 'medium') return 'wiki-col-medium';
    if (info.type === 'large') return 'wiki-col-large';
    if (info.type === 'normal' && info.avgLen > 60) return 'wiki-col-large';
    return '';
  }
  var t = wikiColumnType(header);
  if (t === 'tiny') return 'wiki-col-tiny';
  if (t === 'small') return 'wiki-col-small';
  if (t === 'id') return 'wiki-col-id';
  if (t === 'medium') return 'wiki-col-medium';
  if (t === 'large') return 'wiki-col-large';
  return '';
}

function wikiIsNumericCell(v) {
  var s = String(v == null ? '' : v).trim().replace(/[,%\u00a0]/g, '');
  if (!s) return false;
  return /^\d+(\.\d+)?$/.test(s);
}

export function wikiAnalyzeColumns(headers, rows) {
  if (!headers || !rows) return [];
  var colInfo = [];
  for (var ci = 0; ci < headers.length; ci++) {
    var header = headers[ci] || '';
    var colType = wikiColumnType(header);
    var isId = colType === 'id';
    var isDesc = colType === 'large' || colType === 'desc';
    var isTiny = colType === 'tiny';
    var isMedium = colType === 'medium';
    var totalLen = 0;
    var maxLen = 0;
    var filled = 0;
    var numericFilled = 0;
    var cellCount = rows.length;
    for (var ri = 0; ri < rows.length; ri++) {
      var val = (rows[ri][ci] || '');
      totalLen += val.length;
      if (val.length > maxLen) maxLen = val.length;
      if (val.trim().length > 3) filled++;
      if (wikiIsNumericCell(val)) numericFilled++;
    }
    var avgLen = cellCount > 0 ? totalLen / cellCount : 0;
    var isSparse = false;
    if (filled / cellCount < 0.2 || avgLen < 10) isSparse = true;
    if (isSparse && !isId && !isDesc && !isMedium) colType = 'sparse';
    var isNumeric = !isId && !isDesc && colType !== 'large' && cellCount > 0 && (numericFilled / cellCount) >= 0.6 && avgLen <= 12;
    colInfo.push({ index: ci, header: header, type: colType, isId: isId, isDesc: isDesc, isTiny: isTiny, isMedium: isMedium, isSparse: isSparse, isNumeric: isNumeric, avgLen: avgLen, maxLen: maxLen });
  }
  return colInfo;
}
