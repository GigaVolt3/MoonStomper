import 'package:flutter/material.dart';
import '../../models/wiki_block_model.dart';

// W4: one palette, checked against kWikiRendererBlockTypes by
// test/wiki_block_parity_test.dart. Every entry must have a renderer case.
class WikiEditorBlockType {
  final String type;
  final String label;
  final IconData icon;

  const WikiEditorBlockType(this.type, this.label, this.icon);
}

const List<WikiEditorBlockType> kWikiEditorBlockTypes = <WikiEditorBlockType>[
  WikiEditorBlockType('heading', 'Heading', Icons.title),
  WikiEditorBlockType('text', 'Text paragraph', Icons.notes),
  WikiEditorBlockType('callout', 'Pro tip callout', Icons.lightbulb_outline),
  WikiEditorBlockType('warning', 'Warning box', Icons.warning_amber),
  WikiEditorBlockType('quote', 'Quote', Icons.format_quote),
  WikiEditorBlockType('list', 'Bullet list', Icons.format_list_bulleted),
  WikiEditorBlockType('checklist', 'Checklist', Icons.check_box_outlined),
  WikiEditorBlockType('table', 'Table', Icons.table_chart_outlined),
  WikiEditorBlockType('tabs', 'Tabs', Icons.layers_outlined),
  WikiEditorBlockType('accordion', 'Accordion', Icons.expand_more),
  WikiEditorBlockType('spoiler', 'Spoiler', Icons.visibility_off_outlined),
  WikiEditorBlockType(
      'pros_cons', 'Pros and cons', Icons.thumb_up_alt_outlined),
  WikiEditorBlockType('stat_card', 'Stat card', Icons.flash_on),
  WikiEditorBlockType('skill_card', 'Skill card', Icons.sports_martial_arts),
  WikiEditorBlockType('gear_card', 'Gear card', Icons.shield_outlined),
  WikiEditorBlockType('build_card', 'Build card', Icons.construction_outlined),
  WikiEditorBlockType('patch_note', 'Patch note', Icons.newspaper_outlined),
  WikiEditorBlockType('timeline', 'Timeline', Icons.timeline),
  WikiEditorBlockType('button', 'Button', Icons.smart_button_outlined),
  WikiEditorBlockType('video', 'Video embed', Icons.videocam_outlined),
  WikiEditorBlockType('image', 'Image', Icons.image_outlined),
  WikiEditorBlockType('code_block', 'Code snippet', Icons.code),
  WikiEditorBlockType('divider', 'Divider', Icons.horizontal_rule),
];

WikiBlockModel wikiCreateEditorBlock(String type) {
  switch (type) {
    case 'heading':
      return WikiBlockModel.heading('New Section Heading', level: 2);
    case 'text':
      return WikiBlockModel.text(
          'Enter explanation or mechanical breakdown...');
    case 'callout':
      return WikiBlockModel.callout('Pro tip or tactical mechanic hint',
          title: 'Tactical Tip', variant: 'tip');
    case 'warning':
      return WikiBlockModel.warning(
          'Caution: Boss triggers instant fatal sweep at 20% HP',
          title: 'Fatal Warning');
    case 'quote':
      return WikiBlockModel.quote('The blade moves where the spirit guides.',
          attribution: 'Master Su');
    case 'checklist':
      return WikiBlockModel.checklist(<Map<String, dynamic>>[
        <String, dynamic>{'text': 'Execute precision parry', 'checked': false},
        <String, dynamic>{
          'text': 'Cancel animation with Qinggong dodge',
          'checked': false
        },
      ]);
    case 'list':
      return WikiBlockModel(
        type: 'list',
        data: <String, dynamic>{
          'items': <String>['First point', 'Second point'],
        },
      );
    case 'table':
      return WikiBlockModel.table(
        <String>['Stat', 'Scaling', 'Effect'],
        <List<String>>[
          <String>['Agility', 'A+', 'Increases fatality trigger rate'],
          <String>['Vitality', 'B', 'Extends maximum posture pool'],
        ],
      );
    case 'tabs':
      return WikiBlockModel.tabs(<Map<String, dynamic>>[
        <String, dynamic>{
          'label': 'Overview',
          'blocks': <Map<String, dynamic>>[
            WikiBlockModel.text('First tab content.').toJson(),
          ],
        },
        <String, dynamic>{
          'label': 'Details',
          'blocks': <Map<String, dynamic>>[]
        },
      ]);
    case 'accordion':
      return WikiBlockModel.accordionSections(<Map<String, dynamic>>[
        <String, dynamic>{
          'title': 'Secret Hidden Chest Locations',
          'content': 'Found beneath the waterfall cavern.',
          'open': false,
        },
      ]);
    case 'spoiler':
      return WikiBlockModel.spoiler(
          'Spoiler', 'Hidden phase or story detail revealed here.');
    case 'pros_cons':
      return WikiBlockModel.prosCons(
        <String>['Steady single target healing', 'Short cooldown'],
        <String>['Weak spread healing', 'Needs the full gear set'],
      );
    case 'stat_card':
      return WikiBlockModel.statCard('Threat Level', 'Lethal',
          color: '#EF4444');
    case 'skill_card':
      return WikiBlockModel.skillCard('Nine Winds Palm',
          description: 'Strikes foe 3 times breaking posture.');
    case 'gear_card':
      return WikiBlockModel.gearCard('Jade Lotus Regalia',
          rarity: 'Set 4 of 4',
          stats: <String, String>{'Healing': '+240', 'Haste': '+85'},
          setBonus: 'Healing up 12 percent.');
    case 'build_card':
      return WikiBlockModel.buildCard('Swiftblade Duelist',
          explanation: 'High-agility evasion and fatality burst.');
    case 'patch_note':
      return WikiBlockModel.patchNote(
        version: '2.4',
        date: '',
        changes: <String>['Balance change one', 'Bug fix two'],
      );
    case 'timeline':
      return WikiBlockModel(
        type: 'timeline',
        data: <String, dynamic>{
          'version': '2.4',
          'title': 'Timeline of changes',
          'changes': <String>['Balance change one', 'Bug fix two'],
        },
      );
    case 'button':
      return WikiBlockModel.button('Open this build in the planner');
    case 'video':
      return WikiBlockModel.video('', caption: 'Guide video');
    case 'image':
      return WikiBlockModel.image('', caption: 'Encounter Map Diagram');
    case 'code_block':
      return WikiBlockModel.codeBlock(
          '// Console / Bind Macro\nbind mouse4 "use_qinggong"',
          language: 'c');
    case 'divider':
      return WikiBlockModel.divider();
    default:
      return WikiBlockModel.text('');
  }
}

String blockPreviewText(WikiBlockModel block) {
  final Map<String, dynamic> d = block.data;
  switch (block.type) {
    case 'heading':
      return 'H${d['level'] ?? 2}: ${d['text'] ?? ''}';
    case 'text':
    case 'paragraph':
      return d['content']?.toString() ?? d['text']?.toString() ?? '';
    case 'callout':
    case 'warning':
      return '[${d['title'] ?? 'Note'}] ${d['content'] ?? d['text'] ?? ''}';
    case 'quote':
      return '\u201C${d['text'] ?? ''}\u201D';
    case 'image':
      return d['caption']?.toString() ?? d['src']?.toString() ?? 'Image Asset';
    case 'code_block':
      return '(${d['language'] ?? 'code'}) ${d['code'] ?? ''}';
    case 'checklist':
      final List? items = d['items'] as List?;
      return '${items?.length ?? 0} checklist items';
    case 'list':
    case 'bullet_list':
      final List? listItems = d['items'] as List?;
      return '${listItems?.length ?? 0} list items';
    case 'table':
      final List? headers = d['headers'] as List?;
      return 'Table (${headers?.join(', ') ?? ''})';
    case 'stat_card':
      return '${d['label'] ?? 'Stat'}: ${d['value'] ?? '0'}';
    case 'skill_card':
      return 'Skill: ${d['name'] ?? ''}';
    case 'build_card':
      return 'Build: ${d['name'] ?? ''} (${d['role'] ?? ''})';
    case 'gear_card':
      return 'Gear: ${d['name'] ?? ''} ${d['rarity'] ?? ''}'.trim();
    case 'pros_cons':
      final List? pros = d['pros'] as List?;
      final List? cons = d['cons'] as List?;
      return '${pros?.length ?? 0} pros, ${cons?.length ?? 0} cons';
    case 'spoiler':
      return 'Spoiler: ${d['label'] ?? ''}';
    case 'patch_note':
      return 'Patch ${d['version'] ?? ''}: ${d['title'] ?? ''}'.trim();
    case 'timeline':
      return 'Timeline: ${d['version'] ?? ''} ${d['title'] ?? ''}'.trim();
    case 'button':
      return 'Button: ${d['text'] ?? ''}';
    case 'tabs':
      final List? tabs = d['tabs'] as List?;
      return 'Tabs (${tabs?.length ?? 0})';
    case 'accordion':
      final List? sections = d['sections'] as List?;
      return 'Accordion (${sections?.length ?? 0} sections)';
    case 'video':
      return 'Video: ${d['caption'] ?? d['url'] ?? ''}';
    default:
      return d.toString();
  }
}
