import 'dart:math';



class WikiBlockModel {
  final String id;
  final String type;
  final Map<String, dynamic> data;

  WikiBlockModel({
    String? id,
    required this.type,
    Map<String, dynamic>? data,
  })  : id = id ?? _generateBlockId(),
        data = data ?? <String, dynamic>{};

  static String _generateBlockId() {
    final Random rnd = Random();
    final int ts = DateTime.now().millisecondsSinceEpoch;
    final int r = rnd.nextInt(0xFFFFFF);
    return 'blk_${ts.toRadixString(36)}_${r.toRadixString(36)}';
  }

  factory WikiBlockModel.fromJson(Map<String, dynamic> json) {
    final String type = json['type']?.toString() ?? 'text';
    final dynamic rawData = json['data'];
    Map<String, dynamic> dataMap = <String, dynamic>{};
    if (rawData is Map<String, dynamic>) {
      dataMap = Map<String, dynamic>.from(rawData);
    } else if (rawData is Map) {
      dataMap = rawData.map((k, v) => MapEntry(k.toString(), v));
    }


    if (dataMap.isEmpty) {
      if (type == 'heading' && json['text'] != null) {
        dataMap = <String, dynamic>{'text': json['text'], 'level': json['level'] ?? 2};
      } else if (type == 'text' && (json['content'] != null || json['text'] != null)) {
        dataMap = <String, dynamic>{'content': json['content'] ?? json['text']};
      } else if (type == 'callout') {
        dataMap = <String, dynamic>{
          'title': json['title'] ?? '',
          'content': json['content'] ?? json['text'] ?? '',
          'variant': json['variant'] ?? 'info',
        };
      }
    }

    return WikiBlockModel(
      id: json['id']?.toString() ?? _generateBlockId(),
      type: type,
      data: dataMap,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'id': id,
      'type': type,
      'data': data,
    };
  }

  WikiBlockModel copyWith({
    String? id,
    String? type,
    Map<String, dynamic>? data,
  }) {
    return WikiBlockModel(
      id: id ?? this.id,
      type: type ?? this.type,
      data: data != null ? Map<String, dynamic>.from(data) : Map<String, dynamic>.from(this.data),
    );
  }



  static WikiBlockModel heading(String text, {int level = 2}) {
    return WikiBlockModel(
      type: 'heading',
      data: <String, dynamic>{'text': text, 'level': level},
    );
  }

  static WikiBlockModel text(String content, {String textSize = 'normal'}) {
    return WikiBlockModel(
      type: 'text',
      data: <String, dynamic>{'content': content, 'textSize': textSize},
    );
  }

  static WikiBlockModel callout(String content, {String title = 'Pro Tip', String variant = 'info'}) {
    return WikiBlockModel(
      type: 'callout',
      data: <String, dynamic>{'title': title, 'content': content, 'variant': variant},
    );
  }

  static WikiBlockModel warning(String content, {String title = 'Caution', String variant = 'warning'}) {
    return WikiBlockModel(
      type: 'warning',
      data: <String, dynamic>{'title': title, 'content': content, 'variant': variant},
    );
  }

  static WikiBlockModel image(String src, {String caption = '', String alt = '', String align = 'center'}) {
    return WikiBlockModel(
      type: 'image',
      data: <String, dynamic>{'src': src, 'url': src, 'caption': caption, 'alt': alt, 'align': align},
    );
  }

  static WikiBlockModel codeBlock(String code, {String language = 'markdown', String filename = ''}) {
    return WikiBlockModel(
      type: 'code_block',
      data: <String, dynamic>{'code': code, 'language': language, 'filename': filename},
    );
  }

  static WikiBlockModel quote(String text, {String attribution = ''}) {
    return WikiBlockModel(
      type: 'quote',
      data: <String, dynamic>{'text': text, 'attribution': attribution},
    );
  }

  static WikiBlockModel checklist(List<Map<String, dynamic>> items) {
    return WikiBlockModel(
      type: 'checklist',
      data: <String, dynamic>{'items': items},
    );
  }

  static WikiBlockModel prosCons(List<String> pros, List<String> cons) {
    return WikiBlockModel(
      type: 'pros_cons',
      data: <String, dynamic>{'pros': pros, 'cons': cons},
    );
  }

  static WikiBlockModel table(List<String> headers, List<List<String>> rows) {
    return WikiBlockModel(
      type: 'table',
      data: <String, dynamic>{'headers': headers, 'rows': rows},
    );
  }

  static WikiBlockModel statCard(String label, String value, {String icon = 'zap', String color = '#FFD700'}) {
    return WikiBlockModel(
      type: 'stat_card',
      data: <String, dynamic>{'label': label, 'value': value, 'icon': icon, 'color': color},
    );
  }

  static WikiBlockModel skillCard(String name, {
    String skillType = 'Active Martial Art',
    String description = '',
    String cooldown = '12s',
    String cost = '30 Qi',
    String scaling = 'Strength / Agility',
  }) {
    return WikiBlockModel(
      type: 'skill_card',
      data: <String, dynamic>{
        'name': name,
        'skillType': skillType,
        'description': description,
        'cooldown': cooldown,
        'cost': cost,
        'scaling': scaling,
      },
    );
  }

  static WikiBlockModel buildCard(String name, {
    String weapon = 'Sword & Spear',
    String role = 'DPS',
    String difficulty = 'Medium',
    String rotation = 'Dash -> Light Attack -> Skill 1 -> Parry Animation Cancel',
    String explanation = '',
  }) {
    return WikiBlockModel(
      type: 'build_card',
      data: <String, dynamic>{
        'name': name,
        'weapon': weapon,
        'role': role,
        'difficulty': difficulty,
        'rotation': rotation,
        'explanation': explanation,
      },
    );
  }

  static WikiBlockModel accordion(String title, String content, {bool open = false}) {
    return WikiBlockModel(
      type: 'accordion',
      data: <String, dynamic>{
        'sections': <Map<String, dynamic>>[
          <String, dynamic>{'title': title, 'content': content, 'open': open}
        ],
      },
    );
  }

  static WikiBlockModel accordionSections(List<Map<String, dynamic>> sections) {
    return WikiBlockModel(
      type: 'accordion',
      data: <String, dynamic>{'sections': sections},
    );
  }

  static WikiBlockModel spoiler(String label, String content) {
    return WikiBlockModel(
      type: 'spoiler',
      data: <String, dynamic>{'label': label, 'content': content},
    );
  }

  static WikiBlockModel gearCard(String name, {
    String rarity = '',
    Map<String, String> stats = const <String, String>{},
    String setBonus = '',
  }) {
    return WikiBlockModel(
      type: 'gear_card',
      data: <String, dynamic>{
        'name': name,
        'rarity': rarity,
        'stats': Map<String, String>.from(stats),
        'set_bonus': setBonus,
      },
    );
  }

  static WikiBlockModel patchNote({
    String title = 'Patch Notes',
    String version = '',
    String date = '',
    List<String> changes = const <String>[],
  }) {
    return WikiBlockModel(
      type: 'patch_note',
      data: <String, dynamic>{
        'title': title,
        'version': version,
        'date': date,
        'changes': List<String>.from(changes),
      },
    );
  }

  static WikiBlockModel button(String text, {String url = '', String variant = 'primary', bool newTab = false}) {
    return WikiBlockModel(
      type: 'button',
      data: <String, dynamic>{
        'text': text,
        'url': url,
        'variant': variant,
        'size': 'md',
        'newTab': newTab,
      },
    );
  }

  static WikiBlockModel tabs(List<Map<String, dynamic>> tabs) {
    return WikiBlockModel(
      type: 'tabs',
      data: <String, dynamic>{'tabs': tabs},
    );
  }

  static WikiBlockModel video(String url, {String caption = ''}) {
    return WikiBlockModel(
      type: 'video',
      data: <String, dynamic>{'url': url, 'caption': caption},
    );
  }

  static WikiBlockModel divider() {
    return WikiBlockModel(
      type: 'divider',
      data: <String, dynamic>{'style': 'line'},
    );
  }



  static String blocksToMarkdown(List<WikiBlockModel> blocks) {
    final StringBuffer sb = StringBuffer();
    for (final WikiBlockModel b in blocks) {
      final Map<String, dynamic> d = b.data;
      switch (b.type) {
        case 'heading':
          final int level = (d['level'] as num?)?.toInt() ?? 2;
          sb.writeln('${'#' * level} ${d['text'] ?? ''}\n');
          break;
        case 'text':
        case 'paragraph':
          sb.writeln('${d['content'] ?? d['text'] ?? ''}\n');
          break;
        case 'callout':
        case 'warning':
          final String title = d['title']?.toString() ?? '';
          final String body = d['content']?.toString() ?? '';
          sb.writeln('> **${title.isNotEmpty ? title : 'Note'}:** $body\n');
          break;
        case 'quote':
          sb.writeln('> "${d['text'] ?? ''}" — *${d['attribution'] ?? 'Unknown'}*\n');
          break;
        case 'image':
          final String url = d['src']?.toString() ?? d['url']?.toString() ?? '';
          final String cap = d['caption']?.toString() ?? d['alt']?.toString() ?? 'image';
          sb.writeln('![$cap]($url)\n');
          break;
        case 'code_block':
          final String lang = d['language']?.toString() ?? '';
          sb.writeln('```$lang\n${d['code'] ?? ''}\n```\n');
          break;
        case 'list':
        case 'bullet_list':
          final dynamic listItems = d['items'];
          if (listItems is List) {
            for (final dynamic it in listItems) {
              if (it is String) {
                sb.writeln('• $it');
              } else if (it is Map) {
                sb.writeln('• ${it['text'] ?? it['content'] ?? ''}');
              }
            }
            sb.writeln();
          }
          break;
        case 'checklist':
          final dynamic items = d['items'];
          if (items is List) {
            for (final dynamic it in items) {
              if (it is Map) {
                final bool checked = it['checked'] == true;
                sb.writeln('- [${checked ? 'x' : ' '}] ${it['text'] ?? ''}');
              }
            }
            sb.writeln();
          }
          break;
        case 'pros_cons':
          final dynamic pros = d['pros'];
          final dynamic cons = d['cons'];
          if (pros is List && pros.isNotEmpty) {
            sb.writeln('**Pros:**');
            for (final dynamic p in pros) {
              sb.writeln('+ $p');
            }
          }
          if (cons is List && cons.isNotEmpty) {
            sb.writeln('**Cons:**');
            for (final dynamic c in cons) {
              sb.writeln('- $c');
            }
          }
          sb.writeln();
          break;
        case 'divider':
          sb.writeln('---\n');
          break;
        case 'table':
          final dynamic headers = d['headers'];
          final dynamic rows = d['rows'];
          if (headers is List && headers.isNotEmpty) {
            sb.writeln('| ${headers.join(' | ')} |');
            sb.writeln('| ${headers.map((_) => '---').join(' | ')} |');
            if (rows is List) {
              for (final dynamic r in rows) {
                if (r is List) sb.writeln('| ${r.join(' | ')} |');
              }
            }
            sb.writeln();
          }
          break;
        case 'skill_card':
          sb.writeln('### ${d['name'] ?? 'Skill'}');
          sb.writeln('- **Type:** ${d['skillType'] ?? ''}');
          sb.writeln('- **Cooldown:** ${d['cooldown'] ?? ''} | **Cost:** ${d['cost'] ?? ''}');
          sb.writeln('${d['description'] ?? ''}\n');
          break;
        case 'build_card':
          sb.writeln('### ${d['name'] ?? 'Build'}');
          sb.writeln('- **Weapon:** ${d['weapon'] ?? ''} | **Role:** ${d['role'] ?? ''} | **Difficulty:** ${d['difficulty'] ?? ''}');
          if (d['rotation'] != null) sb.writeln('- **Rotation:** ${d['rotation']}');
          sb.writeln('${d['explanation'] ?? ''}\n');
          break;
        case 'gear_card':
          sb.writeln('### ${d['name'] ?? 'Gear'}');
          if (d['rarity'] != null && d['rarity'].toString().isNotEmpty) {
            sb.writeln('- **Rarity:** ${d['rarity']}');
          }
          final dynamic gearStats = d['stats'];
          if (gearStats is Map) {
            gearStats.forEach((key, value) => sb.writeln('- **$key:** $value'));
          } else if (gearStats != null && gearStats.toString().isNotEmpty) {
            sb.writeln('- **Stats:** $gearStats');
          }
          if (d['set_bonus'] != null) sb.writeln('${d['set_bonus']}');
          sb.writeln();
          break;
        case 'spoiler':
          sb.writeln('> **${d['label'] ?? 'Spoiler'}:** ${d['content'] ?? ''}\n');
          break;
        case 'patch_note':
          sb.writeln('### ${d['title'] ?? 'Patch Notes'} ${d['version'] ?? ''}'.trim());
          if (d['date'] != null) sb.writeln('*${d['date']}*');
          final dynamic changes = d['changes'];
          if (changes is List) {
            for (final dynamic change in changes) {
              sb.writeln('- $change');
            }
          }
          sb.writeln();
          break;
        case 'button':
          if (d['url'] != null && d['url'].toString().isNotEmpty) {
            sb.writeln('[${d['text'] ?? 'Open'}](${d['url']})');
          } else {
            sb.writeln('**${d['text'] ?? 'Button'}**');
          }
          sb.writeln();
          break;
        case 'video':
          sb.writeln('!video[${d['caption'] ?? ''}](${d['url'] ?? ''})\n');
          break;
        case 'tabs':
          final dynamic tabs = d['tabs'];
          if (tabs is List) {
            for (final dynamic tab in tabs) {
              if (tab is Map) {
                sb.writeln('### ${tab['label'] ?? 'Tab'}');
                final dynamic nested = tab['blocks'];
                if (nested is List && nested.isNotEmpty) {
                  final List<WikiBlockModel> parsed = nested
                      .whereType<Map>()
                      .map((raw) => WikiBlockModel.fromJson(
                          raw.map((k, v) => MapEntry(k.toString(), v))))
                      .toList();
                  sb.writeln(blocksToMarkdown(parsed));
                } else if (tab['content'] != null) {
                  sb.writeln('${tab['content']}');
                }
              }
            }
          }
          sb.writeln();
          break;
        default:
          final String fallback = d['content']?.toString() ?? d['text']?.toString() ?? '';
          if (fallback.isNotEmpty) sb.writeln('$fallback\n');
      }
    }
    return sb.toString().trim();
  }

  static List<WikiBlockModel> markdownToBlocks(String markdown) {
    if (markdown.trim().isEmpty) return <WikiBlockModel>[text('')];
    final List<WikiBlockModel> list = <WikiBlockModel>[];
    final List<String> lines = markdown.split('\n');
    final StringBuffer currentPara = StringBuffer();

    void flushPara() {
      if (currentPara.toString().trim().isNotEmpty) {
        list.add(text(currentPara.toString().trim()));
        currentPara.clear();
      }
    }

    for (int i = 0; i < lines.length; i++) {
      final String line = lines[i].trimRight();
      if (line.trim().startsWith('```')) {
        flushPara();
        final String lang = line.trim().replaceAll('```', '').trim();
        final StringBuffer codeBuf = StringBuffer();
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeBuf.writeln(lines[i]);
          i++;
        }
        list.add(codeBlock(codeBuf.toString().trimRight(), language: lang));
      } else if (line.trim().startsWith('#')) {
        flushPara();
        final RegExp hMatch = RegExp(r'^(#{1,6})\s+(.*)');
        final Match? m = hMatch.firstMatch(line.trim());
        if (m != null) {
          list.add(heading(m.group(2) ?? '', level: m.group(1)!.length));
        } else {
          currentPara.writeln(line);
        }
      } else if (line.trim().startsWith('>')) {
        flushPara();
        final String quoteContent = line.trim().substring(1).trim();
        list.add(callout(quoteContent, title: 'Note', variant: 'info'));
      } else if (line.trim() == '---' || line.trim() == '***') {
        flushPara();
        list.add(divider());
      } else if (line.trim().startsWith('![')) {
        flushPara();
        final RegExp imgMatch = RegExp(r'!\[(.*?)\]\((.*?)\)');
        final Match? m = imgMatch.firstMatch(line.trim());
        if (m != null) {
          list.add(image(m.group(2) ?? '', caption: m.group(1) ?? ''));
        } else {
          currentPara.writeln(line);
        }
      } else if (line.trim().isEmpty) {
        flushPara();
      } else {
        currentPara.writeln(line);
      }
    }
    flushPara();
    return list.isEmpty ? <WikiBlockModel>[text('')] : list;
  }



  static List<WikiBlockModel> templateBossGuide() {
    return <WikiBlockModel>[
      heading('Boss Overview & Encounter Strategy', level: 2),
      statCard('Threat Level', 'Lethal (World Boss)', icon: 'skull', color: '#E74C3C'),
      callout('Boss enters berserk rage at 25% vitality. Save high-poise ultimate attacks for phase 3.', title: 'Encounter Warning', variant: 'warning'),
      heading('Combat Phases & Mechanics', level: 3),
      checklist(<Map<String, dynamic>>[
        <String, dynamic>{'text': 'Phase 1: Parry 3-strike leaping cleave sequence', 'checked': false},
        <String, dynamic>{'text': 'Phase 2: Evade ground fire waves using Qinggong wall sprint', 'checked': false},
        <String, dynamic>{'text': 'Phase 3: Coordinate stagger break and unleash Dual Blade fatalities', 'checked': false},
      ]),
      heading('Recommended Builds & Counters', level: 3),
      prosCons(
        <String>['High mobility evasion', 'Poise break weapon arts', 'Deflection recovery buffs'],
        <String>['Heavy armor encumbrance', 'Static spell casting with long windups'],
      ),
    ];
  }

  static List<WikiBlockModel> templateWeaponDb() {
    return <WikiBlockModel>[
      heading('Weapon Profile & Scalings', level: 2),
      statCard('Weapon Class', 'Dual Daggers', icon: 'zap', color: '#38BDF8'),
      table(
        <String>['Tier', 'Base Atk', 'Critical Rate', 'Poise Damage'],
        <List<String>>[
          <String>['Common (T1)', '140', '5%', '22'],
          <String>['Rare (T2)', '280', '12%', '45'],
          <String>['Artifact (T3)', '520', '25%', '85'],
        ],
      ),
      heading('Unique Martial Scripture Skills', level: 3),
      skillCard(
        'Shadow Veil Thrust',
        skillType: 'Primary Stance Art',
        cooldown: '8s',
        cost: '20 Stamina',
        scaling: 'Agility A+ / Vitality C',
        description: 'Dashes behind target, applying armor fracture and opening posture for critical strike.',
      ),
    ];
  }

  static List<WikiBlockModel> templateBuildGuide() {
    return <WikiBlockModel>[
      heading('PvP Tournament Champion Build', level: 2),
      buildCard(
        'Nine Mortal Swiftblade',
        weapon: 'Primary Sword + Secondary Daggers',
        role: 'Duelist / High Agility Burst',
        difficulty: 'Advanced (Requires deflection cancels)',
        rotation: 'Deflect incoming blow -> Animation cancel -> Shadow Veil Thrust -> Twin Whirlwind',
        explanation: 'Built around deflecting incoming strikes to trigger instant fatality counterattacks.',
      ),
      heading('Gearing & Jade Runes', level: 3),
      table(
        <String>['Slot', 'Recommended Item', 'Primary Stat Affix'],
        <List<String>>[
          <String>['Head', 'Crown of White Crane', 'Critical Rate +15%'],
          <String>['Chest', 'Silk Robes of Drifting Wind', 'Stamina Recovery +20%'],
          <String>['Accessory', 'Dragon Jade Pendant', 'Qi Poise Armor +30%'],
        ],
      ),
    ];
  }

  static List<WikiBlockModel> templatePatchNotes() {
    return <WikiBlockModel>[
      heading('Jianghu Balance Updates & Combat Tuning', level: 2),
      callout('Server maintenance completed. New martial arts tournament season is now live!', title: 'Patch Notice', variant: 'tip'),
      heading('Martial Art Rebalances', level: 3),
      prosCons(
        <String>['Increased parry recovery frames for Sword', 'Added hyperarmor to Spear sweep'],
        <String>['Reduced dual-dagger bleed duration by 1.5s', 'Increased dodge stamina consumption by 10%'],
      ),
      heading('Bug Fixes & Engine Optimizations', level: 3),
      checklist(<Map<String, dynamic>>[
        <String, dynamic>{'text': 'Resolved visual desync on 3v3 tournament bracket match completion', 'checked': true},
        <String, dynamic>{'text': 'Optimized memory usage in dense Bianjing marketplace areas', 'checked': true},
      ]),
    ];
  }

  static List<WikiBlockModel> templateStandardGuide() {
    return <WikiBlockModel>[
      heading('Guide Overview', level: 2),
      text('Introduce the mechanics, locations, or martial arts systems covered in this guide...'),
      callout('Tip: Review in-game scripture scrolls to confirm weapon rank requirements before crafting.', title: 'Helpful Tip', variant: 'tip'),
      heading('Step-by-step Instructions', level: 3),
      checklist(<Map<String, dynamic>>[
        <String, dynamic>{'text': 'Step 1: Obtain initial sect quest in Kaifeng', 'checked': false},
        <String, dynamic>{'text': 'Step 2: Collect 5 Dragon Jade fragments', 'checked': false},
        <String, dynamic>{'text': 'Step 3: Return to Grandmaster Su to craft your scripture', 'checked': false},
      ]),
    ];
  }
}
