import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('pros_cons', {
  label: 'Pros & Cons',
  icon: 'thumbs-up',
  category: 'Content',
  defaults: { pros: [], cons: [] },
  render(d) {
    var pros = (d.pros || []).map(function(p) { return '<li>' + wikiEscape(p) + '</li>'; }).join('');
    var cons = (d.cons || []).map(function(c) { return '<li>' + wikiEscape(c) + '</li>'; }).join('');
    return '<div class="wiki-pros-cons"><div class="wiki-pros"><h4><i data-lucide="check" aria-hidden="true"></i> Pros</h4>' + (pros ? '<ul>' + pros + '</ul>' : '<p class="wiki-muted">None listed.</p>') + '</div><div class="wiki-cons"><h4><i data-lucide="x" aria-hidden="true"></i> Cons</h4>' + (cons ? '<ul>' + cons + '</ul>' : '<p class="wiki-muted">None listed.</p>') + '</div></div>';
  },
  editFields(d) {
    return '<label>Pros (one per line)<textarea id="wiki-ed-pros" class="wiki-input wiki-textarea" rows="4">' + wikiEscape((d.pros||[]).join('\n')) + '</textarea></label><label>Cons (one per line)<textarea id="wiki-ed-cons" class="wiki-input wiki-textarea" rows="4">' + wikiEscape((d.cons||[]).join('\n')) + '</textarea></label>';
  },
  save(d, h) {
    return { pros: h.gLines('wiki-ed-pros'), cons: h.gLines('wiki-ed-cons') };
  }
});
