import { memoryAll } from '../database/turso.js';
import { WUXIA_BUILTIN_ALIASES, WUXIA_CORE_KNOWLEDGE_BLOCKS } from './knowledgeEngine.js';
import { callGroqAPIWithChain } from '../utils/modelRouter.js';




export function wikiSlug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
}




export function cleanExcerpt(text, maxLength = 180) {
  if (!text) return '';
  const clean = String(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~`#>\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLength) return clean;
  const periodIdx = clean.lastIndexOf('.', maxLength);
  if (periodIdx > maxLength * 0.75) {
    return clean.slice(0, periodIdx + 1);
  }
  return clean.slice(0, maxLength).trim() + '...';
}




export function extractQueryTokens(query) {
  if (!query || typeof query !== 'string') return [];
  // Keep letters/digits of every script so Chinese names survive.
  const raw = query.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const stopWords = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
    'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the', 'to', 'was', 'were',
    'will', 'with', 'what', 'where', 'how', 'when', 'why', 'who', 'which', 'can',
    'i', 'you', 'me', 'my', 'your', 'tell', 'show', 'need', 'want', 'please', 'help'
  ]);
  const tokens = [];
  for (const t of raw.split(/\s+/)) {
    // CJK text has no spaces: add the run and its character bigrams (single
    // characters count) so a name inside a longer question still matches.
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(t)) {
      const chars = Array.from(t);
      tokens.push(t);
      if (chars.length === 1) continue;
      for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
      continue;
    }
    if (t.length > 1 && !stopWords.has(t)) tokens.push(t);
  }
  return Array.from(new Set(tokens));
}






export function expandQueryIntent(query) {
  const baseTokens = extractQueryTokens(query);
  const lower = (query || '').toLowerCase();
  const expanded = new Set(baseTokens);

  if (lower.includes('affinity')) {
    ['affinity', 'rate', 'bleed', 'dot', 'hawkwing', 'jadeware', 'strategic', 'twinblades'].forEach(t => expanded.add(t));
  }
  if (lower.includes('precision') || lower.includes('crit')) {
    ['precision', 'crit', 'critical', 'damage', 'abrasion', 'swallowcall'].forEach(t => expanded.add(t));
  }
  if (lower.includes('tune') || lower.includes('tuning')) {
    ['tuning', 'tune', 'affix', 'priority', 'breakthrough', 'heirloom', 'stat'].forEach(t => expanded.add(t));
  }
  if (lower.includes('healer') || lower.includes('support') || lower.includes('panacea')) {
    ['panacea', 'fan', 'silkbind', 'deluge', 'healing', 'ivorybloom'].forEach(t => expanded.add(t));
  }
  if (lower.includes('tank') || lower.includes('defense') || lower.includes('shield')) {
    ['stormbreaker', 'thundercry', 'stonesplit', 'might', 'shield', 'formbend'].forEach(t => expanded.add(t));
  }

  return Array.from(expanded);
}




export function extractPageSections(page) {
  const sections = [];
  if (!page) return sections;

  let blocks = [];
  if (Array.isArray(page.content_blocks)) {
    blocks = page.content_blocks;
  } else if (page.content_blocks && typeof page.content_blocks === 'string') {
    try {
      blocks = JSON.parse(page.content_blocks);
    } catch {
      blocks = [];
    }
  }

  let currentHeading = page.title || 'Overview';
  let currentSectionId = '';
  let currentBlockId = '';


  if (blocks && blocks.length > 0) {
    for (const block of blocks) {
      if (!block || !block.type) continue;
      const bId = block.id || '';

      if (block.type === 'heading') {
        const text = block.data?.text || '';
        currentHeading = text;
        currentSectionId = wikiSlug(text);
        currentBlockId = bId;

        continue;
      } else if (block.type === 'tabs' && Array.isArray(block.data?.tabs)) {
        for (const tab of block.data.tabs) {
          const tabLabel = tab.label || '';
          const nestedBlocks = tab.blocks || [];
          const tabSnippet = nestedBlocks.map(nb => nb.data?.content || nb.data?.text || '').filter(Boolean).join(' ');

          sections.push({
            pageId: page.id,
            pageSlug: page.slug,
            pageTitle: page.title,
            category: page.category || 'General',
            sectionTitle: `${currentHeading} ➔ ${tabLabel}`,
            sectionId: currentSectionId,
            blockId: bId,
            tabLabel: tabLabel,
            type: 'tabs',
            rawBlock: block,
            text: `${tabLabel} ${tabSnippet}`,
            snippet: cleanExcerpt(tabSnippet || tabLabel)
          });
        }
      } else if (block.type === 'accordion' && Array.isArray(block.data?.sections)) {
        for (const acc of block.data.sections) {
          const accTitle = acc.title || '';
          const accContent = acc.content || '';

          sections.push({
            pageId: page.id,
            pageSlug: page.slug,
            pageTitle: page.title,
            category: page.category || 'General',
            sectionTitle: `${currentHeading} ➔ ${accTitle}`,
            sectionId: currentSectionId,
            blockId: bId,
            accordionTitle: accTitle,
            type: 'accordion',
            rawBlock: block,
            text: `${accTitle} ${accContent}`,
            snippet: cleanExcerpt(accContent || accTitle)
          });
        }
      } else if (block.type === 'table' && block.data) {
        const tblTitle = block.data.title || currentHeading;
        const headers = (block.data.headers || []).join(' ');
        const rowsText = (block.data.rows || []).slice(0, 8).map(r => Array.isArray(r) ? r.join(' ') : String(r)).join(' ');

        sections.push({
          pageId: page.id,
          pageSlug: page.slug,
          pageTitle: page.title,
          category: page.category || 'General',
          sectionTitle: tblTitle,
          sectionId: currentSectionId || wikiSlug(tblTitle),
          blockId: bId,
          type: 'table',
          rawBlock: block,
          text: `${tblTitle} ${headers} ${rowsText}`,
          snippet: cleanExcerpt(`${headers}: ${rowsText}`)
        });
      } else if (['gear-card', 'skill-card', 'build-card'].includes(block.type) && block.data) {
        const name = block.data.name || block.data.title || currentHeading;
        const desc = block.data.description || (block.data.stats ? JSON.stringify(block.data.stats) : '');

        sections.push({
          pageId: page.id,
          pageSlug: page.slug,
          pageTitle: page.title,
          category: page.category || 'General',
          sectionTitle: name,
          sectionId: currentSectionId || wikiSlug(name),
          blockId: bId,
          type: block.type,
          rawBlock: block,
          text: `${name} ${desc} ${block.data.slot || ''} ${block.data.school || ''}`,
          snippet: cleanExcerpt(desc || name)
        });
      } else if (['text', 'callout', 'warning', 'markdown', 'patch-note', 'pros-cons'].includes(block.type) && block.data) {
        const title = block.data.title || currentHeading;
        const content = block.data.content || block.data.message || block.data.notes || '';

        sections.push({
          pageId: page.id,
          pageSlug: page.slug,
          pageTitle: page.title,
          category: page.category || 'General',
          sectionTitle: currentHeading,
          sectionId: currentSectionId,
          blockId: bId,
          type: block.type,
          rawBlock: block,
          text: `${title} ${content}`,
          snippet: cleanExcerpt(content || title)
        });
      }
    }
  } else if (page.content) {

    const lines = page.content.split('\n');
    let currentMdHeading = page.title || 'Overview';
    let currentMdLines = [];

    const flushMdSection = () => {
      if (currentMdLines.length > 0) {
        const text = currentMdLines.join('\n');
        sections.push({
          pageId: page.id,
          pageSlug: page.slug,
          pageTitle: page.title,
          category: page.category || 'General',
          sectionTitle: currentMdHeading,
          sectionId: wikiSlug(currentMdHeading),
          blockId: '',
          type: 'markdown_section',
          text: `${currentMdHeading} ${text}`,
          snippet: cleanExcerpt(text)
        });
        currentMdLines = [];
      }
    };

    for (const line of lines) {
      const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        flushMdSection();
        currentMdHeading = headingMatch[1].trim();
      } else {
        currentMdLines.push(line);
      }
    }
    flushMdSection();
  }


  if (sections.length === 0) {
    sections.push({
      pageId: page.id,
      pageSlug: page.slug,
      pageTitle: page.title,
      category: page.category || 'General',
      sectionTitle: page.title,
      sectionId: '',
      blockId: '',
      type: 'page_root',
      text: `${page.title} ${page.summary || ''} ${page.tags || ''}`,
      snippet: cleanExcerpt(page.summary || page.title)
    });
  }

  return sections;
}








export async function findWikiRecommendations(query, options = {}) {
  const limit = Math.min(options.limit || 5, 5);
  const minScore = options.minScore || 15;
  if (!query || typeof query !== 'string' || !query.trim()) return [];

  const rawQuery = query.toLowerCase().trim();
  const queryTokens = extractQueryTokens(query);


  const expandedTerms = new Set(queryTokens);
  expandQueryIntent(query).forEach(t => expandedTerms.add(t));
  for (const [canonicalName, aliases] of Object.entries(WUXIA_BUILTIN_ALIASES)) {
    const canonicalMatch = rawQuery.includes(canonicalName.toLowerCase());
    const aliasMatch = aliases.some(a => rawQuery.includes(a.toLowerCase()) || a.toLowerCase().includes(rawQuery));
    if (canonicalMatch || aliasMatch) {
      extractQueryTokens(canonicalName).forEach(t => expandedTerms.add(t));
      aliases.forEach(a => extractQueryTokens(a).forEach(t => expandedTerms.add(t)));
    }
  }
  const allSearchTokens = Array.from(expandedTerms);











  const SHORTLIST_PAGES = Math.max(8, (limit || 5) * 4);
  let pages = [];
  let scoredPages = [];
  try {
    scoredPages = await memoryAll(`
      SELECT id, slug, title, category, tags, summary
      FROM guide_pages
      WHERE status = 'published'
    `);
  } catch (err) {
    console.warn('[WikiRecommender] Database query error:', err.message);
  }


  if (!scoredPages || scoredPages.length === 0) {
    return findCoreKnowledgeRecommendations(rawQuery, queryTokens, limit);
  }


  const ranked = [];
  for (const p of scoredPages) {
    const t = (p.title || '').toLowerCase();
    const g = (p.tags || '').toLowerCase();
    const s = (p.summary || '').toLowerCase();
    let score = 0;
    if (t && rawQuery && (t.includes(rawQuery) || rawQuery.includes(t))) score += 60;
    for (const tok of queryTokens) {
      if (t.includes(tok)) score += 20;
      if (g.includes(tok)) score += 15;
      if (s.includes(tok)) score += 10;
    }
    ranked.push({ page: p, score });
  }
  ranked.sort((a, b) => b.score - a.score);

  const shortlistIds = ranked.slice(0, SHORTLIST_PAGES).map((r) => r.page.id);
  if (shortlistIds.length > 0) {
    try {
      const placeholders = shortlistIds.map(() => '?').join(',');
      pages = await memoryAll(`
        SELECT id, slug, title, category, content, content_blocks, tags, summary, patch_version
        FROM guide_pages
        WHERE id IN (${placeholders}) AND status = 'published'
      `, shortlistIds);
    } catch (err) {
      console.warn('[WikiRecommender] Body fetch error:', err.message);
    }
  }


  if (!pages || pages.length === 0) {
    return findCoreKnowledgeRecommendations(rawQuery, queryTokens, limit);
  }

  const scoredRecommendations = [];

  for (const page of pages) {
    const pageSections = extractPageSections(page);



    let basePageScore = 0;
    const meta = ranked.find((r) => r.page.id === page.id);
    if (meta) basePageScore += meta.score;

    for (const section of pageSections) {
      let score = basePageScore;
      const secTitleLower = (section.sectionTitle || '').toLowerCase();
      const secTextLower = (section.text || '').toLowerCase();


      if (secTitleLower && rawQuery && (secTitleLower.includes(rawQuery) || rawQuery.includes(secTitleLower))) {
        score += 80;
      }


      for (const token of queryTokens) {
        if (secTitleLower.includes(token)) score += 25;
        if (secTextLower.includes(token)) score += 8;
      }


      for (const token of allSearchTokens) {
        if (!queryTokens.includes(token)) {
          if (secTitleLower.includes(token)) score += 12;
          if (secTextLower.includes(token)) score += 4;
        }
      }


      if (section.type === 'tabs' || section.type === 'table' || section.type === 'gear-card') {
        score += 5;
      }

      if (score >= minScore) {
        scoredRecommendations.push({
          pageId: section.pageId,
          pageSlug: section.pageSlug,
          pageTitle: section.pageTitle,
          category: section.category,
          sectionTitle: section.sectionTitle,
          sectionId: section.sectionId,
          blockId: section.blockId,
          tabLabel: section.tabLabel || null,
          type: section.type,
          rawBlock: section.rawBlock || null,
          rawText: section.text || null,
          snippet: section.snippet || page.summary || section.sectionTitle,
          score: score
        });
      }
    }
  }


  scoredRecommendations.sort((a, b) => b.score - a.score);




  const topScore = scoredRecommendations[0]?.score || 0;
  const relativeThreshold = Math.max(minScore, topScore * 0.42);


  const uniqueRecommendations = [];
  const seenKeys = new Set();

  for (const rcmd of scoredRecommendations) {
    if (rcmd.score < relativeThreshold && uniqueRecommendations.length >= 1) {
      break;
    }
    const key = `${rcmd.pageSlug}__${rcmd.sectionId || rcmd.blockId || rcmd.sectionTitle}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueRecommendations.push(rcmd);
      if (uniqueRecommendations.length >= limit) break;
    }
  }


  if (uniqueRecommendations.length === 0) {
    return findCoreKnowledgeRecommendations(rawQuery, queryTokens, limit);
  }


  if (options.verifyWithAI !== false && uniqueRecommendations.length > 0) {
    return await verifyRecommendationsWithAI(rawQuery, uniqueRecommendations);
  }

  return uniqueRecommendations;
}







// The model may mention bracketed numbers like [0] in reasoning before its
// final answer, so take the last parseable integer array instead of the first.
export function pickLastJsonArray(text) {
  if (!text) return null;
  const matches = [...String(text).matchAll(/\[[0-9,\s]*\]/g)];
  for (let i = matches.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(matches[i][0]);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* keep looking */ }
  }
  return null;
}

// Strip a trailing reasoning scratchpad only when it is clearly labelled
// scratchpad text after a non-empty answer, so legitimate answer text that
// merely starts with e.g. "Check constraints" is kept.
export function stripReasoningTail(text) {
  if (!text) return text || '';
  const match = text.match(/^([\s\S]*\S)\s*(?:\n\s*)(?:We need to answer|Let's craft|Draft structure|Check constraints)\s*[:—-][\s\S]*$/i);
  return match ? match[1].trim() : text;
}

export async function verifyRecommendationsWithAI(query, candidates) {
  if (!candidates || candidates.length === 0) return [];
  if (candidates.length === 1 && candidates[0].score >= 120) {

    return candidates;
  }

  try {
    const { callGroqAPIWithChain, TEXT_MODEL_CHAIN } = await import('../utils/modelRouter.js');
    const prompt = `You are a precision Wiki Guide Relevance Verifier for "Where Winds Meet" (燕云十六声).
User Inquiry: "${query}"

Candidate Wiki Guide Sections:
${candidates.map((c, i) => `[${i}] Guide: "${c.pageTitle}" -> Section: "${c.sectionTitle}"\nExcerpt: "${c.snippet}"`).join('\n\n')}

Task: Determine which candidate sections genuinely answer, guide, or address the user's inquiry.
Output a valid JSON array containing the indices of valid matches ordered by best match first (e.g. [0, 1] or [0]).
If none of the candidates are relevant to the query, output: [].

Output JSON ONLY:`;

    const { content } = await callGroqAPIWithChain(
      [{ role: 'user', content: prompt }],
      TEXT_MODEL_CHAIN,
      100,
      'general',
      AbortSignal.timeout(2000),
      null
    );

    const validIndices = pickLastJsonArray(content);
    if (validIndices) {
      if (Array.isArray(validIndices)) {



        if (validIndices.length === 0) return [];
        const verified = validIndices
          .map(idx => candidates[idx])
          .filter(Boolean);
        if (verified.length > 0) {
          return verified;
        }
      }
    }
  } catch (err) {
    console.warn('[WikiRecommender] Fast AI verification skipped/fallback:', err.message);
  }


  return candidates;
}




export function findCoreKnowledgeRecommendations(rawQuery, queryTokens, limit = 5) {
  const results = [];
  for (const core of WUXIA_CORE_KNOWLEDGE_BLOCKS) {
    const nameLower = core.canonical_name.toLowerCase();
    let score = 0;

    if (nameLower && rawQuery && (nameLower.includes(rawQuery) || rawQuery.includes(nameLower))) score += 80;
    for (const t of queryTokens) {
      if (nameLower.includes(t)) score += 25;
      if (core.aliases.some(a => a.toLowerCase().includes(t))) score += 20;
    }

    if (score > 10) {
      results.push({
        pageId: core.id,
        pageSlug: 'wiki',
        pageTitle: core.canonical_name,
        category: core.category,
        sectionTitle: core.canonical_name,
        sectionId: wikiSlug(core.canonical_name),
        blockId: core.id,
        coreBlock: core,
        snippet: cleanExcerpt(core.recommendations || core.context || core.advantages),
        score: score
      });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}





export function formatBlockToMarkdown(block, queryTokens = []) {
  if (!block) return '';
  const type = block.type;
  const data = block.data || {};

  switch (type) {
    case 'heading': {
      const level = Math.min(Math.max(Number(data.level) || 3, 2), 4);
      const prefix = '#'.repeat(level);
      return `\n${prefix} ${data.text || ''}\n`;
    }
    case 'table': {
      const title = data.title ? `\n**${data.title}**\n` : '';
      const headers = Array.isArray(data.headers) ? data.headers : [];
      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (headers.length === 0 && rows.length === 0) return '';


      let displayRows = rows;
      if (queryTokens && queryTokens.length > 0) {
        const scoredRows = rows.map(row => {
          const rowStr = (Array.isArray(row) ? row.join(' ') : String(row)).toLowerCase();
          let matchCount = 0;
          for (const token of queryTokens) {
            if (rowStr.includes(token)) matchCount += (token.length > 3 ? 2 : 1);
          }
          return { row, matchCount };
        }).filter(item => item.matchCount > 0);

        if (scoredRows.length > 0) {
          scoredRows.sort((a, b) => b.matchCount - a.matchCount);
          displayRows = scoredRows.slice(0, 4).map(item => item.row);
        } else if (rows.length > 3) {
          displayRows = rows.slice(0, 3);
        }
      } else if (rows.length > 5) {
        displayRows = rows.slice(0, 4);
      }

      let md = `${title}\n| ${headers.join(' | ')} |\n`;
      md += `| ${headers.map(() => ':---').join(' | ')} |\n`;
      for (const row of displayRows) {
        const cells = Array.isArray(row) ? row : [String(row)];
        md += `| ${cells.join(' | ')} |\n`;
      }
      if (displayRows.length < rows.length) {
        md += `\n*...and ${rows.length - displayRows.length} more in the full Wiki guide.*\n`;
      }
      return md + '\n';
    }
    case 'pros-cons': {
      const pros = Array.isArray(data.pros) ? data.pros : [];
      const cons = Array.isArray(data.cons) ? data.cons : [];
      let displayPros = pros;
      let displayCons = cons;
      if (queryTokens && queryTokens.length > 0) {
        const matchP = pros.filter(p => queryTokens.some(t => String(p).toLowerCase().includes(t)));
        const matchC = cons.filter(c => queryTokens.some(t => String(c).toLowerCase().includes(t)));
        if (matchP.length > 0 || matchC.length > 0) {
          displayPros = matchP.length > 0 ? matchP : pros.slice(0, 3);
          displayCons = matchC.length > 0 ? matchC : cons.slice(0, 3);
        }
      }
      let md = `\n| Key Strengths (Pros) | Performance Risks (Cons) |\n| :--- | :--- |\n`;
      const maxLen = Math.min(Math.max(displayPros.length, displayCons.length), 4);
      for (let i = 0; i < maxLen; i++) {
        const p = displayPros[i] ? `• ${displayPros[i]}` : '';
        const c = displayCons[i] ? `• ${displayCons[i]}` : '';
        md += `| ${p} | ${c} |\n`;
      }
      return md + '\n';
    }
    case 'callout':
    case 'warning': {
      const tag = type === 'warning' || data.variant === 'warning' ? 'WARNING' : 'NOTE';
      const title = data.title ? `**${data.title}**\n` : '';
      const content = data.content || data.message || '';
      return `\n> [!${tag}]\n> ${title}> ${cleanExcerpt(content, 350).replace(/\n/g, '\n> ')}\n\n`;
    }
    case 'tabs': {
      if (!Array.isArray(data.tabs)) return '';
      let md = '\n';
      let displayTabs = data.tabs;
      if (queryTokens && queryTokens.length > 0) {
        const matchTabs = data.tabs.filter(t => {
          const tabText = `${t.label || ''} ${JSON.stringify(t.blocks || [])}`.toLowerCase();
          return queryTokens.some(tok => tabText.includes(tok));
        });
        if (matchTabs.length > 0) displayTabs = matchTabs;
      }
      for (const tab of displayTabs.slice(0, 2)) {
        md += `#### ⚔️ ${tab.label || 'Variant'}\n`;
        if (Array.isArray(tab.blocks)) {
          for (const nested of tab.blocks) {
            md += formatBlockToMarkdown(nested, queryTokens) + '\n';
          }
        }
      }
      return md;
    }
    case 'accordion': {
      if (!Array.isArray(data.sections)) return '';
      let md = '\n';
      let displaySecs = data.sections;
      if (queryTokens && queryTokens.length > 0) {
        const matchSecs = data.sections.filter(sec => {
          const text = `${sec.title || ''} ${sec.content || ''}`.toLowerCase();
          return queryTokens.some(tok => text.includes(tok));
        });
        if (matchSecs.length > 0) displaySecs = matchSecs;
      }
      for (const sec of displaySecs.slice(0, 4)) {
        md += `* **${sec.title || 'Topic'}:** ${cleanExcerpt(sec.content || '', 250)}\n`;
      }
      return md + '\n';
    }
    case 'gear-card':
    case 'skill-card':
    case 'build-card': {
      const name = data.name || data.title || 'Gear / Skill';
      const slot = data.slot ? ` *[${data.slot}]*` : '';
      const desc = data.description ? `\n  - ${cleanExcerpt(data.description, 200)}` : '';
      let statsStr = '';
      if (data.stats && typeof data.stats === 'object') {
        const statsList = Object.entries(data.stats).map(([k, v]) => `${k}: ${v}`).join(' | ');
        statsStr = `\n  - *Stats:* ${statsList}`;
      }
      return `\n- **${name}**${slot}${desc}${statsStr}\n`;
    }
    case 'text':
    case 'markdown':
    case 'patch-note': {
      const content = (data.content || data.notes || data.message || '').trim();
      if (!content) return '';
      if (content.length <= 350) {
        return `\n${content}\n`;
      }
      const paragraphs = content.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
      if (paragraphs.length > 1) {
        const topText = paragraphs.slice(0, 2).join('\n\n');
        return `\n${cleanExcerpt(topText, 380)}\n`;
      }
      return `\n${cleanExcerpt(content, 350)}\n`;
    }
    default: {
      const fallbackText = data.content || data.text || data.title || '';
      return fallbackText ? `\n${cleanExcerpt(fallbackText, 300)}\n` : '';
    }
  }
}






export function buildWikiGuideSynthesis(query, recommendations) {
  if (!recommendations || recommendations.length === 0) {
    return `🔍 *No exact Wiki guide sections found for "${escapeHtmlText(cleanExcerpt(query, 60))}". Try searching for a specific weapon (e.g. Nameless Sword, Panacea Fan), stat (e.g. Affinity, Momentum, Precision), or gear slot.*`;
  }

  const queryTokens = extractQueryTokens(query);
  const topMatch = recommendations[0];
  const primaryPageTitle = topMatch.pageTitle || 'Where Winds Meet Guide';
  const primaryCategory = topMatch.category || 'Wiki Archive';
  const cardsHtml = formatRecommendationCards(recommendations);

  const sectionsRendered = [];
  const seenBlockKeys = new Set();

  for (const rcmd of recommendations) {
    const key = `${rcmd.pageSlug || ''}_${rcmd.sectionId || rcmd.blockId || rcmd.sectionTitle}`;
    if (seenBlockKeys.has(key)) continue;
    seenBlockKeys.add(key);

    let contentMd = '';
    if (rcmd.rawBlock) {
      contentMd = formatBlockToMarkdown(rcmd.rawBlock, queryTokens).trim();
    } else if (rcmd.rawText) {
      contentMd = cleanExcerpt(rcmd.rawText, 350).trim();
    } else if (rcmd.coreBlock) {
      const cb = rcmd.coreBlock;
      contentMd = `**Context & Mechanics:**\n${cb.context || ''}\n\n| Strengths & Key Advantages | Performance Risks / Penalties |\n| :--- | :--- |\n| ${cb.advantages || 'High combat synergy'} | ${cb.disadvantages || 'Requires stat balance'} |\n\n**Actionable Tuning Priority:**\n${cb.recommendations || ''}`.trim();
    } else if (rcmd.snippet) {
      contentMd = rcmd.snippet;
    }

    if (contentMd && contentMd.length > 5) {
      const secHeader = rcmd.sectionTitle ? `### 📍 ${rcmd.sectionTitle}` : '';
      sectionsRendered.push(`${secHeader}\n${contentMd}`);
    }
  }


  const bodyContent = sectionsRendered.slice(0, 3).join('\n\n---\n\n');

  return `# ${primaryPageTitle} (${primaryCategory})

**Inquiry:** "${escapeHtmlText(String(query || '').slice(0, 120))}" — *Cropped highlights extracted from matching Wiki records:*

---

${bodyContent}

**Recommended wiki guide sections:**${cardsHtml}`;
}





export async function synthesizeWikiAnswerWithAI(query, recommendations) {
  if (!recommendations || recommendations.length === 0) return null;

  const queryTokens = extractQueryTokens(query);
  const contextSnippets = recommendations.slice(0, 4).map((r, i) => {
    let content = '';
    if (r.rawBlock) {
      content = formatBlockToMarkdown(r.rawBlock, queryTokens);
    } else if (r.rawText) {
      content = r.rawText;
    } else if (r.snippet) {
      content = r.snippet;
    }
    return `[Record ${i + 1}] Guide: "${r.pageTitle || 'Wiki'}" -> Section: "${r.sectionTitle || 'Details'}"\n${content}`;
  }).filter(Boolean).join('\n\n');

  if (!contextSnippets || contextSnippets.trim().length === 0) return null;

  const prompt = `You are a precision Wiki Knowledge Assistant for "Where Winds Meet" (燕云十六声).
User Inquiry: "${query}"

Verified Wiki Database Records:
${contextSnippets}

Strict Grounding Rules:
1. Answer the user's inquiry directly, accurately, and concisely using ONLY the provided Wiki database records.
2. Connect the puzzle pieces logically (e.g. explain which specific attribute, stat, or weapon applies and why based on the wiki).
3. Do NOT invent, extrapolate, or hallucinate any numbers, multipliers, stats, or values not explicitly present in the provided records.
4. Do NOT list or mention unrelated attributes, weapons, or paths that are not needed for this specific inquiry.
5. Format your response cleanly in markdown without conversational filler or internal reasoning scratchpads.`;

  try {
    const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'groq/compound-mini'];



    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    let res;
    try {
      res = await callGroqAPIWithChain([{ role: 'user', content: prompt }], models, 500, 'wiki', ctrl.signal, null, 1500);
    } finally {
      clearTimeout(timer);
    }
    let text = res?.content || '';


    if (text.includes('</think>')) {
      text = text.split('</think>')[1].trim();
    } else if (text.startsWith('<think>')) {
      const closeIdx = text.indexOf('</think>');
      if (closeIdx !== -1) {
        text = text.substring(closeIdx + 8).trim();
      }
    }
    if (text.includes('**Reasoning**')) {
      const parts = text.split(/\n\n(?=[A-Z#*|])/);
      text = parts.slice(1).join('\n\n').trim();
    }


    text = stripReasoningTail(text).trim();

    if (text && text.length > 20) {


      const sources = recommendations.slice(0, 4)
        .map((r, i) => `${i + 1}. ${r.pageTitle || 'Wiki'} — ${r.sectionTitle || 'Details'}`)
        .join('\n');
      const cardsHtml = formatRecommendationCards(recommendations);
      return `${text}\n\n**Sources:**\n${sources}\n\n**Recommended wiki guide sections:**${cardsHtml}`;
    }
  } catch (err) {
    console.warn('[Wiki AI Synthesis] Fallback to deterministic synthesis:', err.message);
  }
  return null;
}







export function formatRecommendationCards(recommendations) {
  if (!recommendations || !Array.isArray(recommendations) || recommendations.length === 0) {
    return '';
  }

  const cardsHtml = recommendations.map((rcmd) => {
    const pageSlug = escapeHtmlAttr(rcmd.pageSlug || '');
    const sectionId = escapeHtmlAttr(rcmd.sectionId || '');
    const blockId = escapeHtmlAttr(rcmd.blockId || '');
    const sectionTitle = escapeHtmlText(rcmd.sectionTitle || rcmd.pageTitle || 'Recommended Section');
    const pageTitle = escapeHtmlText(rcmd.pageTitle || 'Wiki Guide');
    const category = escapeHtmlText(rcmd.category || 'Where Winds Meet');
    const snippet = escapeHtmlText(rcmd.snippet || '');

    return `
<div class="ms-chat-rcmd-card" data-page-slug="${pageSlug}" data-section-id="${sectionId}" data-block-id="${blockId}">
  <div class="ms-rcmd-header">
    <span class="ms-rcmd-badge">📖 Wiki Guide</span>
    <span class="ms-rcmd-category">${category}</span>
  </div>
  <div class="ms-rcmd-guide-title">${pageTitle}</div>
  <div class="ms-rcmd-section-title">📍 ${sectionTitle}</div>
  ${snippet ? `<div class="ms-rcmd-snippet">"${snippet}"</div>` : ''}
  <button type="button" class="ms-rcmd-btn" data-slug="${pageSlug}" data-section="${sectionId}" data-block="${blockId}" data-title="${sectionTitle}">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
    Read & Highlight Section
  </button>
</div>`.trim();
  }).join('\n\n');

  return `\n\n${cardsHtml}`;
}

function escapeHtmlText(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeHtmlAttr(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export { escapeHtmlAttr, escapeHtmlText };
