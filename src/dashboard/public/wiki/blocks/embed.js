import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('embed', {
  label: 'Embed',
  icon: 'monitor',
  category: 'Media',
  defaults: { url: '', title: '', description: '' },
  render(d) {
    if (!d.url) return '<p class="wiki-muted">No embed URL set.</p>';
    var url = d.url;
    var youtubeMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]+)/);
    if (youtubeMatch) {
      return '<div class="wiki-embed wiki-embed-youtube"><div class="wiki-embed-responsive"><iframe src="https://www.youtube.com/embed/' + wikiEscape(youtubeMatch[1]) + '" frameborder="0" allowfullscreen loading="lazy"></iframe></div>' + (d.title ? '<div class="wiki-embed-caption"><strong>' + wikiEscape(d.title) + '</strong>' + (d.description ? '<p>' + wikiEscape(d.description) + '</p>' : '') + '</div>' : '') + '</div>';
    }
    var twitchMatch = url.match(/twitch\.tv\/(\w+)/);
    if (twitchMatch) {
      return '<div class="wiki-embed wiki-embed-twitch"><div class="wiki-embed-responsive"><iframe src="https://player.twitch.tv/?channel=' + wikiEscape(twitchMatch[1]) + '&parent=' + window.location.hostname + '" frameborder="0" allowfullscreen loading="lazy"></iframe></div>' + (d.title ? '<div class="wiki-embed-caption"><strong>' + wikiEscape(d.title) + '</strong></div>' : '') + '</div>';
    }
    return '<div class="wiki-embed wiki-embed-generic"><iframe src="' + wikiEscape(url) + '" frameborder="0" allowfullscreen loading="lazy" sandbox="allow-scripts allow-same-origin"></iframe>' + (d.title ? '<div class="wiki-embed-caption"><strong>' + wikiEscape(d.title) + '</strong>' + (d.description ? '<p>' + wikiEscape(d.description) + '</p>' : '') + '</div>' : '') + '</div>';
  },
  editFields(d) {
    return '<label>Embed URL<input id="wiki-ed-url" class="wiki-input" value="' + wikiEscape(d.url || '') + '" placeholder="YouTube, Twitch, or any embeddable URL"></label><label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title || '') + '"></label><label>Description<textarea id="wiki-ed-description" class="wiki-input wiki-textarea" rows="2">' + wikiEscape(d.description || '') + '</textarea></label>';
  },
  save(d, h) {
    return { url: h.gl('wiki-ed-url'), title: h.gl('wiki-ed-title'), description: h.gl('wiki-ed-description') };
  }
});
