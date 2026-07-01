export function wikiSlug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
}

export function wikiEscape(value) {
  return String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\x22/g,'&quot;').replace(/'/g,'&#39;');
}

export function wikiDate(ts) {
  if (!ts) return 'Unknown';
  return new Date(ts).toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' });
}

export function wikiInlineText(text, columnName) {
  var out = wikiEscape(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  if (columnName) {
    var col = String(columnName).toLowerCase();
    var isRankCol = /tier|rating|rank|score|grade|pvp|pve|gvg/.test(col);
    if (isRankCol) {
      out = wikiApplyTierBadges(out);
    }
  }
  return out;
}

export function wikiApplyTierBadges(text) {
  var S = '\x00';
  var t = text;
  t = t.replace(/\b(Rating|Rank|Tier|Grade|Score)\s*([:\-\u2013\u2014]\s*)(SS|S|A\+|A|B\+|B|C|D)\b/gi, function(m, label, sep, tier) {
    return label + sep + S + tier + S;
  });
  t = t.replace(/\b(PvE|PvP|GvG)\s*([:\-\u2013\u2014]\s*)(SS|S|A\+|A|B\+|B|C|D)\b/gi, function(m, ctx, sep, tier) {
    return ctx + sep + S + tier + S;
  });
  t = t.replace(/\b(SS|S|A\+|A|B\+|B|C|D)\s+in\s+(PvE|PvP|GvG)\b/gi, function(m, tier, ctx) {
    return S + tier + S + ' in ' + ctx;
  });
  t = t.replace(/\b(SS|S|A\+|A|B\+|B|C|D)\s+(tier|rank|rating)\b/gi, function(m, tier, kw) {
    return S + tier + S + ' ' + kw;
  });
  t = t.replace(/\x00(SS|S|A\+|A|B\+|B|C|D)\x00/gi, function(m, tier) {
    return wikiTierSpan(tier);
  });
  return t;
}

export function wikiTierSpan(tier) {
  var cls = tier.toUpperCase().replace('+', '').toLowerCase();
  if (cls === 'ss') cls = 'ss';
  else if (cls === 's') cls = 's';
  else if (cls === 'a+') cls = 'a';
  else if (cls === 'a') cls = 'a';
  else if (cls === 'b+') cls = 'b';
  else if (cls === 'b') cls = 'b';
  else if (cls === 'c') cls = 'c';
  else if (cls === 'd') cls = 'c';
  return '<span class="wiki-tier ' + cls + '">' + tier + '</span>';
}

export function wikiFormatName(text) {
  if (!text) return '';
  var t = String(text).trim();
  t = t.replace(/\s*[\u2013\u2014]\s*/g, ' \u2014 ');
  t = t.replace(/(\S)\s*-\s*(\S)/g, '$1 \u2014 $2');
  return t;
}

export function wikiJsArg(value) {
  return wikiEscape(JSON.stringify(String(value ?? '')));
}

export function wikiRelativeTime(ts) {
  if (!ts) return '';
  var diff = (Date.now() - new Date(ts).getTime()) / 1000;
  if (diff < 60)   return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
  return wikiDate(ts);
}

export function wikiAvatarColor(name) {
  var colors = ['#6366f1','#8b5cf6','#06b6d4','#10b981','#f59e0b','#ef4444','#ec4899','#3b82f6','#14b8a6','#f97316'];
  var hash = 0;
  for (var i = 0; i < (name || '').length; i++) hash = (name || '').charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
}

export function wikiAvatarInitials(name) {
  var parts = (name || 'U').split(/[\s_-]/);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : (name || 'U').slice(0, 2).toUpperCase();
}

export function wikiSafeDecode(str) {
  if (!str || typeof str !== 'string') return str;
  try {
    if (/[\xc0-\xff][\x80-\xbf]/.test(str)) {
      return decodeURIComponent(escape(str));
    }
  } catch (e) { /* ignore */ }
  return str;
}

export function wikiExtractTOC(blocks) {
  var toc = [];
  if (!Array.isArray(blocks)) return toc;
  blocks.forEach(function(block) {
    if (block.type === 'heading') {
      var data = block.data || {};
      toc.push({ id: wikiSlug(data.text || ''), text: data.text || '', level: data.level || 2 });
    }
  });
  return toc;
}
