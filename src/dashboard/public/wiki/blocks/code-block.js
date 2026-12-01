import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.code.copy': function (el) {
    var codeEl = document.getElementById(el.dataset.codeId);
    if (!codeEl) return;
    navigator.clipboard.writeText(codeEl.textContent).then(function () {
      var b = codeEl.closest('.wiki-code-block').querySelector('.wiki-copy-btn');
      b.textContent = 'Copied!';
      b.classList.add('copied');
      setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('copied'); }, 1500);
    });
  }
});

registry.register('code_block', {
  label: 'Code Block',
  icon: 'code',
  category: 'Content',
  defaults: { language: '', code: '', filename: '' },
  render(d) {
    var lang = d.language || '';
    var codeId = 'wiki-code-' + Math.random().toString(36).slice(2, 10);
    var content = d.code ? wikiEscape(d.code) : '<span class="wiki-muted" style="opacity:0.5;">Click to add code...</span>';
    return '<div class="wiki-code-block">' +
      (d.filename ? '<div class="wiki-code-filename">' + wikiEscape(d.filename) + '</div>' : '') +
      '<button class="wiki-copy-btn" data-click="wiki.blocks.code.copy" data-code-id="' + codeId + '">Copy</button>' +
      '<pre><code id="' + codeId + '" class="language-' + wikiEscape(lang) + '">' + content + '</code></pre></div>';
  },
  editFields(d) {
    return '<label>Language<input id="wiki-ed-language" class="wiki-input" value="' + wikiEscape(d.language||'') + '" placeholder="e.g. javascript, python, sql"></label><label>Filename<input id="wiki-ed-filename" class="wiki-input" value="' + wikiEscape(d.filename||'') + '"></label><label>Code<textarea id="wiki-ed-code" class="wiki-input wiki-textarea wiki-ed-markdown" rows="10">' + wikiEscape(d.code||'') + '</textarea></label>';
  },
  save(d, h) {
    return { language: h.gl('wiki-ed-language'), filename: h.gl('wiki-ed-filename'), code: h.gl('wiki-ed-code') };
  }
});
