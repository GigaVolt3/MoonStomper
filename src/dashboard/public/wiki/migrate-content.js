export function markdownToBlocks(markdown) {
  if (!markdown) return [];
  const blocks = [];
  const lines = markdown.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.match(/^```/)) {
      const lang = line.replace(/^```/, '').trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```/)) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ type: 'code_block', data: { language: lang || 'text', code: codeLines.join('\n') } });
      continue;
    }

    if (line.match(/^#{1,3}\s/)) {
      const level = line.match(/^(#{1,3})/)[1].length;
      const text = line.replace(/^#{1,3}\s+/, '');
      blocks.push({ type: 'heading', data: { level, text } });
      i++;
      continue;
    }

    if (line.match(/^>\s/)) {
      const quoteLines = [];
      while (i < lines.length && lines[i].match(/^>\s/)) {
        quoteLines.push(lines[i].replace(/^>\s/, ''));
        i++;
      }
      blocks.push({ type: 'quote', data: { text: quoteLines.join('\n') } });
      continue;
    }

    if (line.match(/^\|/) && i + 1 < lines.length && lines[i + 1].match(/^\|[-:\s|]+\|$/)) {
      const headers = line.split('|').filter(c => c.trim()).map(c => c.trim());
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].match(/^\|/)) {
        rows.push(lines[i].split('|').filter(c => c.trim()).map(c => c.trim()));
        i++;
      }
      blocks.push({ type: 'table', data: { headers, rows } });
      continue;
    }

    if (line.match(/^- \[[ x]\]\s/)) {
      const items = [];
      while (i < lines.length && lines[i].match(/^- \[[ x]\]\s/)) {
        const checked = lines[i].match(/^- \[x\]\s/);
        const text = lines[i].replace(/^- \[[ x]\]\s+/, '');
        items.push({ text, checked: !!checked });
        i++;
      }
      blocks.push({ type: 'checklist', data: { items } });
      continue;
    }

    if (line.match(/^[-*]\s/) && !line.match(/^[-*]\s\[/)) {
      const textLines = [];
      while (i < lines.length && lines[i].match(/^[-*]\s/)) {
        textLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'text', data: { content: textLines.join('\n') } });
      continue;
    }

    if (line.match(/^!\[.*\]\(.*\)/)) {
      const match = line.match(/^!\[(.*?)\]\((.*?)\)/);
      blocks.push({ type: 'image', data: { src: match[2], alt: match[1] } });
      i++;
      continue;
    }

    if (line.match(/^---+$/)) {
      blocks.push({ type: 'divider', data: { style: 'line' } });
      i++;
      continue;
    }

    if (line.trim() === '') {
      i++;
      continue;
    }

    const textLines = [];
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].match(/^(#{1,3}\s|```|>\s|!\[|[-*]\s|\|)/)) {
      textLines.push(lines[i]);
      i++;
    }
    if (textLines.length > 0) {
      blocks.push({ type: 'text', data: { content: textLines.join('\n') } });
    }
  }

  return blocks;
}

export function needsMigration(page) {
  return page.content && (!page.content_blocks || page.content_blocks.length === 0);
}
