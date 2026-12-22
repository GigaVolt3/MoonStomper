import { LRUCache } from 'lru-cache';

const searchCache = new LRUCache({
  max: 200,
  ttl: 30 * 60 * 1000
});




function cleanSnippet(html) {
  if (!html) return '';
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}




// Only questions about the game get its name added. Every other question used to
// be searched as "Where Winds Meet <question>" and found nothing useful.
const GAME_WORDS = /\b(?:game|wwm|patch|update|build|boss|weapon|sect|guild|quest|inner ways?|mystic|gear|dps|healer|tank|codes?|redeem|banner|season|server|skill|combat|wuxia|jianghu|kaifeng|qinghe|umbrella|spear|dual blades|mo blade|rope dart|fan)\b/i;

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function searchDuckDuckGoApi(query, limit = 4) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'MoonStomperWuxiaBot/2.0 (GamingWiki; +https://moonstomper.wuxia)'
    },
    signal: AbortSignal.timeout(3500)
  });

  if (!response.ok) {
    throw new Error(`DuckDuckGo API returned ${response.status}`);
  }

  const data = await response.json();
  const results = [];

  if (data.AbstractText) {
    results.push({
      title: data.Heading || query,
      link: data.AbstractURL || '',
      snippet: data.AbstractText
    });
  }

  if (Array.isArray(data.RelatedTopics)) {
    for (const topic of data.RelatedTopics) {
      if (results.length >= limit) break;
      if (topic.Text && topic.FirstURL) {
        results.push({
          title: topic.Text.split(' - ')[0] || query,
          link: topic.FirstURL,
          snippet: topic.Text
        });
      }
    }
  }

  return results;
}




async function searchWikiApi(query, limit = 3) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*`;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MoonStomperBot/2.0 (WuxiaGameGuide)' },
    signal: AbortSignal.timeout(3500)
  });
  if (!response.ok) return [];
  const data = await response.json();
  const hits = data?.query?.search || [];
  return hits.slice(0, limit).map(h => ({
    title: h.title,
    link: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title)}`,
    snippet: cleanSnippet(h.snippet)
  }));
}




async function searchDuckDuckGo(query, limit = 4) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    },
    signal: AbortSignal.timeout(3500)
  });

  if (!response.ok) {
    throw new Error(`DuckDuckGo returned status ${response.status}`);
  }

  const html = await response.text();
  const results = [];

  const titleRegex = /<a class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const titles = [];
  let tMatch;
  while ((tMatch = titleRegex.exec(html)) !== null && titles.length < limit * 2) {
    let link = tMatch[1];
    const uddgMatch = link.match(/uddg=([^&]+)/);
    if (uddgMatch) link = safeDecode(uddgMatch[1]);
    titles.push({
      title: cleanSnippet(tMatch[2]),
      link: link
    });
  }

  const snippets = [];
  const snippetRegex = /<a class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  let sMatch;
  while ((sMatch = snippetRegex.exec(html)) !== null && snippets.length < limit * 2) {
    snippets.push(cleanSnippet(sMatch[1]));
  }

  for (let i = 0; i < Math.min(titles.length, limit); i++) {
    results.push({
      title: titles[i].title,
      link: titles[i].link,
      snippet: snippets[i] || ''
    });
  }

  return results;
}




async function searchTavily(query, apiKey, limit = 4) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query: query,
      search_depth: 'basic',
      max_results: limit
    }),
    signal: AbortSignal.timeout(3500)
  });
  if (!res.ok) throw new Error(`Tavily error: ${res.status}`);
  const data = await res.json();
  return (data.results || []).map(r => ({
    title: r.title,
    link: r.url,
    snippet: r.content
  }));
}










export async function performWebSearch(userQuery, limit = 3) {
  if (!userQuery || typeof userQuery !== 'string') return [];


  let searchTerms = userQuery.trim();
  const namesGame = /where winds meet|yanyun/i.test(searchTerms);
  if (!namesGame && GAME_WORDS.test(searchTerms)) {
    searchTerms = `Where Winds Meet ${searchTerms}`;
  }

  const cacheKey = `search:${limit}:${searchTerms.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let results = [];


  if (process.env.TAVILY_API_KEY) {
    try {
      results = await searchTavily(searchTerms, process.env.TAVILY_API_KEY, limit);
    } catch (err) {
      console.warn('⚠️ [WebSearch] Tavily search error:', err.message);
    }
  }


  if (results.length === 0) {
    try {
      results = await searchDuckDuckGoApi(searchTerms, limit);
    } catch (err) {
      console.warn('⚠️ [WebSearch] DuckDuckGo API error:', err.message);
    }
  }


  if (results.length === 0) {
    try {
      results = await searchDuckDuckGo(searchTerms, limit);
    } catch (err) {
      console.warn('⚠️ [WebSearch] DuckDuckGo HTML error:', err.message);
    }
  }


  if (results.length === 0) {
    try {
      results = await searchWikiApi(searchTerms, limit);
    } catch (err) {
      console.warn('⚠️ [WebSearch] Wiki API error:', err.message);
    }
  }

  if (results.length > 0) {
    searchCache.set(cacheKey, results);
  }

  return results;
}




export function formatWebSearchResults(searchResults) {
  if (!searchResults || searchResults.length === 0) return '';
  const entries = searchResults.map(r => {
    return `[LIVE WEB SOURCE: ${r.title}]\nURL: ${r.link}\nSummary: ${r.snippet}`;
  }).join('\n\n');

  return `<live_web_knowledge>\n${entries}\n</live_web_knowledge>`;
}
