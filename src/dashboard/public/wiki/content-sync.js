export function blocksToMarkdown(blocks) {
  if (!blocks || !blocks.length) return '';
  return blocks.map(function(block) {
    if (!block || !block.type) return '';
    var d = block.data || {};
    switch (block.type) {
      case 'heading': {
        var level = d.level || 2;
        var prefix = '';
        for (var i = 0; i < level; i++) prefix += '#';
        return prefix + ' ' + (d.text || '');
      }
      case 'text':
        return d.content || '';
      case 'image':
        return '![' + (d.alt || '') + '](' + (d.src || d.url || '') + ')';
      case 'table': {
        var rows = d.rows || d.data || [];
        if (!rows.length) return '';
        var headers = rows[0] || [];
        var lines = [];
        lines.push('| ' + headers.map(function(c) { return c || ''; }).join(' | ') + ' |');
        lines.push('| ' + headers.map(function() { return '---'; }).join(' | ') + ' |');
        for (var r = 1; r < rows.length; r++) {
          var row = rows[r] || [];
          lines.push('| ' + row.map(function(c) { return c || ''; }).join(' | ') + ' |');
        }
        return lines.join('\n');
      }
      case 'code_block':
        var lang = d.language || '';
        return '```' + lang + '\n' + (d.code || '') + '\n```';
      case 'quote':
        return (d.text || '').split('\n').map(function(l) { return '> ' + l; }).join('\n');
      case 'markdown':
        return d.content || '';
      case 'list': {
        var items = d.items || d.content || [];
        var ordered = d.ordered || d.style === 'ordered';
        return items.map(function(item, idx) {
          var text = typeof item === 'string' ? item : (item.text || item.content || '');
          return (ordered ? (idx + 1) + '. ' : '- ') + text;
        }).join('\n');
      }
      default:
        return '<!-- block: ' + block.type + ' -->';
    }
  }).filter(function(s) { return s !== ''; }).join('\n\n');
}

export function syncContentFormat(page) {
  if (!page) return page;
  var hasBlocks = page.content_blocks && page.content_blocks.length > 0;
  var contentEmpty = !page.content || page.content.trim() === '';

  if (hasBlocks && contentEmpty) {
    page.content = blocksToMarkdown(page.content_blocks);
  }

  return page;
}
