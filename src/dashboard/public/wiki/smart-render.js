import { wikiInlineText, wikiRenderRichText } from './helpers.js';
import {
  wikiParseLabels, wikiClassifyLabel,
  wikiRenderRoleCard, wikiRenderWeaponsCard, wikiRenderGearCard,
  wikiRenderSkillsCard, wikiRenderRatingsGroup, wikiRenderTuneCard,
  wikiRenderRotationCard, wikiRenderRecommendedCard, wikiRenderGenericCard
} from './labels.js';

export function wikiSmartRender(text) {
  if (!text) return '';
  var labels = wikiParseLabels(text);
  if (labels && labels.length > 0) {
    var html = '';
    var i = 0;
    while (i < labels.length) {
      var ratingGroup = [];
      while (i < labels.length && wikiClassifyLabel(labels[i].label) === 'ratings') {
        ratingGroup.push(labels[i]); i++;
      }
      if (ratingGroup.length > 0) {
        html += '<div class="wiki-build-section">' + wikiRenderRatingsGroup(ratingGroup) + '</div>';
        continue;
      }
      var item = labels[i]; i++;
      var type = wikiClassifyLabel(item.label);
      var rendered;
      switch (type) {
        case 'role': rendered = wikiRenderRoleCard(item.value); break;
        case 'weapons': rendered = wikiRenderWeaponsCard(item.value); break;
        case 'gear': rendered = wikiRenderGearCard(item.value); break;
        case 'skills': rendered = wikiRenderSkillsCard(item.label, item.value); break;
        case 'tune': rendered = wikiRenderTuneCard(item.label, item.value); break;
        case 'rotation': rendered = wikiRenderRotationCard(item.label, item.value); break;
        case 'recommended': rendered = wikiRenderRecommendedCard(item.value); break;
        default: rendered = wikiRenderGenericCard(item.label, item.value); break;
      }
      html += '<div class="wiki-build-section">' + rendered + '</div>';
    }
    return html;
  }
  return wikiRenderRichText(text);
}
