import '../../core/utils/formatters.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/wiki_block_model.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_text_field.dart';
import 'wiki_block_editor_canvas.dart';
import 'wiki_block_editor_widgets.dart';
import 'wiki_media_dialog.dart';
import '../../core/theme/app_typography.dart';

/// Owns the block-edit dialog's text controllers. Disposed only when this
/// widget leaves the tree (after the route animation), so fields never see
/// a disposed controller.
class _OwnedControllers extends StatefulWidget {
  const _OwnedControllers({required this.builder});

  final Widget Function(
    BuildContext context,
    TextEditingController Function(String key, String initial) ctrl,
    String Function(Object item) itemKey,
  ) builder;

  @override
  State<_OwnedControllers> createState() => _OwnedControllersState();
}

class _OwnedControllersState extends State<_OwnedControllers> {
  final Map<String, TextEditingController> _controllers =
      <String, TextEditingController>{};
  final Expando<String> _itemIds = Expando<String>('blockEditorItem');
  int _nextItemId = 0;

  TextEditingController _ctrl(String key, String initial) {
    return _controllers.putIfAbsent(
        key, () => TextEditingController(text: initial));
  }

  String _itemKey(Object item) {
    return _itemIds[item] ??= 'item${_nextItemId++}';
  }

  @override
  void dispose() {
    for (final TextEditingController controller in _controllers.values) {
      controller.dispose();
    }
    _controllers.clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return widget.builder(context, _ctrl, _itemKey);
  }
}

/// Returns [raw] as a stable list of maps: if it already is one, the same
/// list (and map objects) are reused across rebuilds.
List<Map<String, dynamic>> _persistentMapList(dynamic raw) {
  if (raw is List<Map<String, dynamic>>) return raw;
  final List<Map<String, dynamic>> out = <Map<String, dynamic>>[];
  if (raw is List) {
    for (final dynamic item in raw) {
      if (item is Map) out.add(Map<String, dynamic>.from(item));
    }
  }
  return out;
}

class WikiBlockEditorDialog extends StatefulWidget {
  final WikiPageModel? editPage;
  final List<WikiCategoryModel> categories;
  final VoidCallback onSaved;

  const WikiBlockEditorDialog({
    super.key,
    this.editPage,
    required this.categories,
    required this.onSaved,
  });

  @override
  State<WikiBlockEditorDialog> createState() => _WikiBlockEditorDialogState();
}

class _WikiBlockEditorDialogState extends State<WikiBlockEditorDialog> {
  late final TextEditingController _titleCtrl;
  late final TextEditingController _summaryCtrl;
  late final TextEditingController _tagsCtrl;
  late final TextEditingController _gameVerCtrl;
  late final TextEditingController _reasonCtrl;
  late final TextEditingController _rawJsonCtrl;

  late String _selectedCategory;
  late String _selectedStatus;
  late String _selectedPageType;

  List<WikiBlockModel> _blocks = <WikiBlockModel>[];
  int _activeTab = 0;
  bool _isSaving = false;
  String? _dialogError;
  String _wikiRole = 'contributor';
  bool _roleLoaded = false;
  late String _initialFingerprint;

  bool get _canPublish => <String>[
        'trusted_editor',
        'moderator',
        'admin',
      ].contains(_wikiRole);

  bool get _canModerate => <String>['moderator', 'admin'].contains(_wikiRole);

  @override
  void initState() {
    super.initState();
    final WikiPageModel? p = widget.editPage;
    _loadRole();

    _titleCtrl = TextEditingController(text: p?.title ?? '');
    _summaryCtrl = TextEditingController(text: p?.summary ?? '');
    _tagsCtrl = TextEditingController(text: p?.tags.join(', ') ?? '');
    _gameVerCtrl = TextEditingController(text: p?.gameVersion ?? 'v1.0.0');
    _reasonCtrl = TextEditingController(
        text: p == null
            ? 'Initial guide publication'
            : 'Content update and refinement');
    _rawJsonCtrl = TextEditingController();

    _selectedCategory = p?.category ??
        (widget.categories.isNotEmpty
            ? widget.categories.first.name
            : 'Combat Guides');
    _selectedStatus = p?.status ?? 'published';
    _selectedPageType = p?.pageType ?? 'guide';


    if (p != null) {
      if (p.contentBlocks.isNotEmpty) {
        _blocks = p.contentBlocks.map((b) => b.copyWith()).toList();
      } else if (p.content.isNotEmpty) {
        _blocks = WikiBlockModel.markdownToBlocks(p.content);
      }
    }

    if (_blocks.isEmpty) {
      _blocks = <WikiBlockModel>[
        WikiBlockModel.heading('Guide overview', level: 2),
        WikiBlockModel.text(
            'Write your guide here. Document mechanics, phases, and strategies.'),
      ];
    }

    _syncJsonText();
    _initialFingerprint = _fingerprint();
  }

  String _fingerprint() {
    return jsonEncode(<dynamic>[
      _titleCtrl.text,
      _summaryCtrl.text,
      _tagsCtrl.text,
      _gameVerCtrl.text,
      _reasonCtrl.text,
      _rawJsonCtrl.text,
      _selectedCategory,
      _selectedStatus,
      _selectedPageType,
      _blocks.map((WikiBlockModel b) => b.toJson()).toList(),
    ]);
  }

  bool get _hasUnsavedChanges => _fingerprint() != _initialFingerprint;

  Future<void> _requestClose() async {
    if (!_hasUnsavedChanges) {
      if (mounted) Navigator.pop(context);
      return;
    }
    final bool discard = await showDestructiveConfirm(
      context,
      title: 'Discard changes',
      message: 'You have unsaved changes. Discard them?',
      confirmLabel: 'Discard',
    );
    if (discard && mounted) Navigator.pop(context);
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _summaryCtrl.dispose();
    _tagsCtrl.dispose();
    _gameVerCtrl.dispose();
    _reasonCtrl.dispose();
    _rawJsonCtrl.dispose();
    super.dispose();
  }

  void _syncJsonText() {
    const JsonEncoder encoder = JsonEncoder.withIndent('  ');
    _rawJsonCtrl.text =
        encoder.convert(_blocks.map((b) => b.toJson()).toList());
  }

  List<String> _splitLines(String value) {
    return value
        .split('\n')
        .map((line) => line.trim())
        .where((line) => line.isNotEmpty)
        .toList();
  }

  String _joinLines(dynamic value) {
    if (value is List) {
      return value.map((item) => item.toString()).join('\n');
    }
    return value?.toString() ?? '';
  }

  Map<String, String> _parseStats(String value) {
    final Map<String, String> stats = <String, String>{};
    for (final String line in value.split('\n')) {
      final String trimmed = line.trim();
      if (trimmed.isEmpty) continue;
      final int separator = trimmed.indexOf(RegExp(r'[:=]'));
      if (separator <= 0) continue;
      final String name = trimmed.substring(0, separator).trim();
      final String statValue = trimmed.substring(separator + 1).trim();
      if (name.isNotEmpty) stats[name] = statValue;
    }
    return stats;
  }

  String _statsToLines(dynamic value) {
    if (value is Map) {
      return value.entries
          .map((entry) => '${entry.key}: ${entry.value}')
          .join('\n');
    }
    return value?.toString() ?? '';
  }

  // W4/W2: publishing is reserved for trusted roles on the server; everyone
  // else submits an edit request with base_version. Mirror the same role
  // check here so the UI never offers a PUT the server will 403.
  Future<void> _loadRole() async {
    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.wikiUserRole);
      if (res is Map && res['role'] != null && mounted) {
        setState(() {
          _wikiRole = res['role'].toString();
          _roleLoaded = true;
        });
        return;
      }
    } catch (_) {}
    if (mounted) setState(() => _roleLoaded = true);
  }

  void _loadTemplate(String templateName) {
    List<WikiBlockModel> newBlocks;
    switch (templateName) {
      case 'boss-guide':
        newBlocks = WikiBlockModel.templateBossGuide();
        break;
      case 'weapon-db':
        newBlocks = WikiBlockModel.templateWeaponDb();
        break;
      case 'build-guide':
        newBlocks = WikiBlockModel.templateBuildGuide();
        break;
      case 'patch-notes':
        newBlocks = WikiBlockModel.templatePatchNotes();
        break;
      case 'guide':
      default:
        newBlocks = WikiBlockModel.templateStandardGuide();
        break;
    }

    setState(() {
      _selectedPageType = templateName;
      _blocks = newBlocks;
      _syncJsonText();
    });

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
          content:
              Text('Applied "${Formatters.sentence(templateName)}" template blocks'),
          duration: const Duration(seconds: 2)),
    );
  }

  void _addBlock(WikiBlockModel block) {
    setState(() {
      _blocks.add(block);
      _syncJsonText();
    });
  }

  void _removeBlock(int index) {
    setState(() {
      _blocks.removeAt(index);
      _syncJsonText();
    });
  }

  void _moveBlock(int index, int delta) {
    final int newIndex = index + delta;
    if (newIndex < 0 || newIndex >= _blocks.length) return;
    setState(() {
      final WikiBlockModel item = _blocks.removeAt(index);
      _blocks.insert(newIndex, item);
      _syncJsonText();
    });
  }

  void _duplicateBlock(int index) {
    setState(() {
      final WikiBlockModel copy = _blocks[index].copyWith(id: null);
      _blocks.insert(index + 1, copy);
      _syncJsonText();
    });
  }



  Future<void> _editBlock(int index) async {
    final WikiBlockModel block = _blocks[index];
    final Map<String, dynamic> data = Map<String, dynamic>.from(block.data);

    await showDialog(
      context: context,
      builder: (ctx) => _OwnedControllers(
        builder: (BuildContext dialogContext,
            TextEditingController Function(String, String) ctrl,
            String Function(Object) itemKey) {
          return StatefulBuilder(
          builder: (context, setSubState) {
            Widget editFields;

            switch (block.type) {
              case 'heading':
                final TextEditingController textCtrl = ctrl('textCtrl', data['text']?.toString() ?? '');
                int level = (data['level'] as num?)?.toInt() ?? 2;
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: textCtrl,
                        label: 'Heading text',
                        onChanged: (v) => data['text'] = v),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Text('Level:  ',
                            style: AppTypography.bold),
                        ...<int>[1, 2, 3, 4].map((l) {
                          return Padding(
                            padding: const EdgeInsets.only(right: 8.0),
                            child: ChoiceChip(
                              label: Text('H$l'),
                              selected: level == l,
                              onSelected: (_) {
                                setSubState(() {
                                  level = l;
                                  data['level'] = l;
                                });
                              },
                            ),
                          );
                        }),
                      ],
                    ),
                  ],
                );
                break;

              case 'text':
              case 'paragraph':
                final TextEditingController textCtrl = ctrl('textCtrl', data['content']?.toString() ??
                        data['text']?.toString() ??
                        '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                      controller: textCtrl,
                      label: 'Paragraph content',
                      maxLines: 5,
                      onChanged: (v) => data['content'] = v,
                    ),
                  ],
                );
                break;

              case 'callout':
              case 'warning':
                final TextEditingController titleCtrl = ctrl('titleCtrl', data['title']?.toString() ?? '');
                final TextEditingController contentCtrl = ctrl('contentCtrl', data['content']?.toString() ??
                        data['text']?.toString() ??
                        '');
                String variant = data['variant']?.toString() ?? 'info';
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: titleCtrl,
                        label: 'Callout title',
                        onChanged: (v) => data['title'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: contentCtrl,
                        label: 'Content',
                        maxLines: 3,
                        onChanged: (v) => data['content'] = v),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Text('Variant: ',
                            style: AppTypography.bold),
                        ...<String>['info', 'tip', 'success', 'warning']
                            .map((v) {
                          return Padding(
                            padding: const EdgeInsets.only(right: 6.0),
                            child: ChoiceChip(
                              label: Text(Formatters.sentence(v),
                                  style: AppTypography.caption11),
                              selected: variant == v,
                              onSelected: (_) {
                                setSubState(() {
                                  variant = v;
                                  data['variant'] = v;
                                });
                              },
                            ),
                          );
                        }),
                      ],
                    ),
                  ],
                );
                break;

              case 'image':
                final TextEditingController srcCtrl = ctrl('srcCtrl', data['src']?.toString() ??
                        data['url']?.toString() ??
                        '');
                final TextEditingController capCtrl = ctrl('capCtrl', data['caption']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: AppTextField(
                            controller: srcCtrl,
                            label: 'Image URL or uploaded path',
                            onChanged: (v) {
                              data['src'] = v;
                              data['url'] = v;
                            },
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton(
                          icon: Icon(Icons.perm_media,
                              color: AppColors.gold),
                          tooltip: 'Pick from media library',
                          onPressed: () {
                            showDialog(
                              context: context,
                              builder: (_) => WikiMediaDialog(
                                onSelectMedia: (url, filename) {
                                  setSubState(() {
                                    srcCtrl.text = url;
                                    data['src'] = url;
                                    data['url'] = url;
                                    if (capCtrl.text.isEmpty) {
                                      capCtrl.text = filename;
                                      data['caption'] = filename;
                                    }
                                  });
                                },
                              ),
                            );
                          },
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: capCtrl,
                        label: 'Caption',
                        onChanged: (v) => data['caption'] = v),
                  ],
                );
                break;

              case 'code_block':
                final TextEditingController codeCtrl = ctrl('codeCtrl', data['code']?.toString() ?? '');
                final TextEditingController langCtrl = ctrl('langCtrl', data['language']?.toString() ?? 'markdown');
                final TextEditingController fileCtrl = ctrl('fileCtrl', data['filename']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: langCtrl,
                                label: 'Language',
                                onChanged: (v) => data['language'] = v)),
                        const SizedBox(width: 8),
                        Expanded(
                            child: AppTextField(
                                controller: fileCtrl,
                                label: 'Filename (optional)',
                                onChanged: (v) => data['filename'] = v)),
                      ],
                    ),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: codeCtrl,
                        label: 'Code body',
                        maxLines: 6,
                        onChanged: (v) => data['code'] = v),
                  ],
                );
                break;

              case 'stat_card':
                final TextEditingController labelCtrl = ctrl('labelCtrl', data['label']?.toString() ?? '');
                final TextEditingController valCtrl = ctrl('valCtrl', data['value']?.toString() ?? '');
                final TextEditingController colCtrl = ctrl('colCtrl', data['color']?.toString() ?? '#FFD700');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: labelCtrl,
                        label: 'Stat label',
                        onChanged: (v) => data['label'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: valCtrl,
                        label: 'Value (e.g. Lethal, 1400 DPS)',
                        onChanged: (v) => data['value'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: colCtrl,
                        label: 'Accent hex color (e.g. #FFD700)',
                        onChanged: (v) => data['color'] = v),
                  ],
                );
                break;

              case 'skill_card':
                final TextEditingController nameCtrl = ctrl('nameCtrl', data['name']?.toString() ?? '');
                final TextEditingController typeCtrl = ctrl('typeCtrl', data['skillType']?.toString() ?? '');
                final TextEditingController cdCtrl = ctrl('cdCtrl', data['cooldown']?.toString() ?? '');
                final TextEditingController costCtrl = ctrl('costCtrl', data['cost']?.toString() ?? '');
                final TextEditingController scCtrl = ctrl('scCtrl', data['scaling']?.toString() ?? '');
                final TextEditingController descCtrl = ctrl('descCtrl', data['description']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: nameCtrl,
                        label: 'Skill name',
                        onChanged: (v) => data['name'] = v),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: typeCtrl,
                                label: 'Skill type',
                                onChanged: (v) => data['skillType'] = v)),
                        const SizedBox(width: 8),
                        Expanded(
                            child: AppTextField(
                                controller: cdCtrl,
                                label: 'Cooldown',
                                onChanged: (v) => data['cooldown'] = v)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: costCtrl,
                                label: 'Cost',
                                onChanged: (v) => data['cost'] = v)),
                        const SizedBox(width: 8),
                        Expanded(
                            child: AppTextField(
                                controller: scCtrl,
                                label: 'Scaling',
                                onChanged: (v) => data['scaling'] = v)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: descCtrl,
                        label: 'Description',
                        maxLines: 3,
                        onChanged: (v) => data['description'] = v),
                  ],
                );
                break;

              case 'build_card':
                final TextEditingController nameCtrl = ctrl('nameCtrl', data['name']?.toString() ?? '');
                final TextEditingController wepCtrl = ctrl('wepCtrl', data['weapon']?.toString() ?? '');
                final TextEditingController roleCtrl = ctrl('roleCtrl', data['role']?.toString() ?? '');
                final TextEditingController diffCtrl = ctrl('diffCtrl', data['difficulty']?.toString() ?? '');
                final TextEditingController rotCtrl = ctrl('rotCtrl', data['rotation']?.toString() ?? '');
                final TextEditingController expCtrl = ctrl('expCtrl', data['explanation']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: nameCtrl,
                        label: 'Build name',
                        onChanged: (v) => data['name'] = v),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: wepCtrl,
                                label: 'Weapons',
                                onChanged: (v) => data['weapon'] = v)),
                        const SizedBox(width: 8),
                        Expanded(
                            child: AppTextField(
                                controller: roleCtrl,
                                label: 'Role',
                                onChanged: (v) => data['role'] = v)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: diffCtrl,
                        label: 'Difficulty',
                        onChanged: (v) => data['difficulty'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: rotCtrl,
                        label: 'Combo rotation',
                        onChanged: (v) => data['rotation'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: expCtrl,
                        label: 'Strategy / explanation',
                        maxLines: 2,
                        onChanged: (v) => data['explanation'] = v),
                  ],
                );
                break;

              case 'checklist':
                final dynamic itemsRaw = data['items'];
                final List<Map<String, dynamic>> items =
                    <Map<String, dynamic>>[];
                if (itemsRaw is List) {
                  for (final dynamic it in itemsRaw) {
                    if (it is Map) items.add(Map<String, dynamic>.from(it));
                  }
                }
                final TextEditingController newItemCtrl = ctrl('newItemCtrl', '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ...items.asMap().entries.map((entry) {
                      final int i = entry.key;
                      final Map<String, dynamic> item = entry.value;
                      return Row(
                        children: [
                          Checkbox(
                            value: item['checked'] == true,
                            onChanged: (val) {
                              setSubState(() => item['checked'] = val ?? false);
                              data['items'] = items;
                            },
                          ),
                          Expanded(
                            child: Text(item['text']?.toString() ?? '',
                                style: AppTypography.body13),
                          ),
                          IconButton(
                            icon: Icon(Icons.delete_outline,
                                size: 16, color: AppColors.crimson),
                            onPressed: () {
                              setSubState(() => items.removeAt(i));
                              data['items'] = items;
                            },
                          ),
                        ],
                      );
                    }),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: AppTextField(
                            controller: newItemCtrl,
                            hint: 'Add new checklist item...',
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton(
                          icon: Icon(Icons.add_circle,
                              color: AppColors.gold),
                          onPressed: () {
                            if (newItemCtrl.text.trim().isNotEmpty) {
                              setSubState(() {
                                items.add(<String, dynamic>{
                                  'text': newItemCtrl.text.trim(),
                                  'checked': false
                                });
                                newItemCtrl.clear();
                              });
                              data['items'] = items;
                            }
                          },
                        ),
                      ],
                    ),
                  ],
                );
                break;

              case 'pros_cons':
                final TextEditingController prosCtrl = ctrl('prosCtrl', _joinLines(data['pros']));
                final TextEditingController consCtrl = ctrl('consCtrl', _joinLines(data['cons']));
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                      controller: prosCtrl,
                      label: 'Pros (one per line)',
                      maxLines: 4,
                      onChanged: (v) => data['pros'] = _splitLines(v),
                    ),
                    const SizedBox(height: 10),
                    AppTextField(
                      controller: consCtrl,
                      label: 'Cons (one per line)',
                      maxLines: 4,
                      onChanged: (v) => data['cons'] = _splitLines(v),
                    ),
                  ],
                );
                break;

              case 'gear_card':
                final TextEditingController nameCtrl = ctrl('nameCtrl', data['name']?.toString() ?? '');
                final TextEditingController rarityCtrl = ctrl('rarityCtrl', data['rarity']?.toString() ?? '');
                final TextEditingController setCtrl = ctrl('setCtrl', data['set_bonus']?.toString() ?? '');
                final TextEditingController statsCtrl = ctrl('statsCtrl', _statsToLines(data['stats']));
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: nameCtrl,
                        label: 'Gear name',
                        onChanged: (v) => data['name'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: rarityCtrl,
                        label: 'Rarity / set label',
                        onChanged: (v) => data['rarity'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                      controller: statsCtrl,
                      label: 'Stats (Name: value, one per line)',
                      maxLines: 4,
                      onChanged: (v) => data['stats'] = _parseStats(v),
                    ),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: setCtrl,
                        label: 'Set bonus',
                        maxLines: 2,
                        onChanged: (v) => data['set_bonus'] = v),
                  ],
                );
                break;

              case 'spoiler':
                final TextEditingController labelCtrl = ctrl('labelCtrl', data['label']?.toString() ?? 'Spoiler');
                final TextEditingController contentCtrl = ctrl('contentCtrl', data['content']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: labelCtrl,
                        label: 'Spoiler label',
                        onChanged: (v) => data['label'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: contentCtrl,
                        label: 'Hidden content',
                        maxLines: 5,
                        onChanged: (v) => data['content'] = v),
                  ],
                );
                break;

              case 'patch_note':
                final TextEditingController titleCtrl = ctrl('titleCtrl', data['title']?.toString() ?? 'Patch Notes');
                final TextEditingController verCtrl = ctrl('verCtrl', data['version']?.toString() ?? '');
                final TextEditingController dateCtrl = ctrl('dateCtrl', data['date']?.toString() ?? '');
                final TextEditingController changesCtrl = ctrl('changesCtrl', _joinLines(data['changes']));
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: titleCtrl,
                        label: 'Title',
                        onChanged: (v) => data['title'] = v),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: verCtrl,
                                label: 'Version',
                                onChanged: (v) => data['version'] = v)),
                        const SizedBox(width: 8),
                        Expanded(
                            child: AppTextField(
                                controller: dateCtrl,
                                label: 'Date',
                                onChanged: (v) => data['date'] = v)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    AppTextField(
                      controller: changesCtrl,
                      label: 'Changes (one per line)',
                      maxLines: 5,
                      onChanged: (v) => data['changes'] = _splitLines(v),
                    ),
                  ],
                );
                break;

              case 'button':
                final TextEditingController textCtrl = ctrl('textCtrl', data['text']?.toString() ?? '');
                final TextEditingController urlCtrl = ctrl('urlCtrl', data['url']?.toString() ?? '');
                String variant = data['variant']?.toString() ?? 'primary';
                bool newTab = data['newTab'] == true;
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: textCtrl,
                        label: 'Button text',
                        onChanged: (v) => data['text'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                      controller: urlCtrl,
                      label: 'Link URL',
                      hint: 'https://...',
                      onChanged: (v) => data['url'] = v,
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        const Text('Variant: ', style: AppTypography.bold),
                        ...<String>['primary', 'secondary', 'ghost'].map((v) {
                          return Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: ChoiceChip(
                              label: Text(Formatters.sentence(v),
                                  style: AppTypography.caption11),
                              selected: variant == v,
                              onSelected: (_) {
                                setSubState(() {
                                  variant = v;
                                  data['variant'] = v;
                                });
                              },
                            ),
                          );
                        }),
                      ],
                    ),
                    CheckboxListTile(
                      value: newTab,
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Open in a new tab',
                          style: AppTypography.body13),
                      onChanged: (val) {
                        setSubState(() {
                          newTab = val ?? false;
                          data['newTab'] = newTab;
                        });
                      },
                    ),
                  ],
                );
                break;

              case 'accordion':
                final List<Map<String, dynamic>> sections =
                    _persistentMapList(data['sections']);
                if (sections.isEmpty) {
                  sections.add(<String, dynamic>{
                    'title': 'Section',
                    'content': '',
                    'open': false,
                  });
                }
                data['sections'] = sections;
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ...sections.asMap().entries.map((entry) {
                      final int i = entry.key;
                      final Map<String, dynamic> section = entry.value;
                      final String slot = itemKey(section);
                      final TextEditingController itemTitle = ctrl(
                          'sectionTitle-$slot', section['title']?.toString() ?? '');
                      final TextEditingController itemContent = ctrl(
                          'sectionContent-$slot', section['content']?.toString() ?? '');
                      return Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: AppSpacing.all10,
                        decoration: BoxDecoration(
                          color: AppColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: AppColors.border),
                        ),
                        child: Column(
                          children: [
                            Row(
                              children: [
                                Text('Section ${i + 1}',
                                    style: AppTypography.bold),
                                const Spacer(),
                                IconButton(
                                  icon: Icon(Icons.delete_outline,
                                      size: 16, color: AppColors.crimson),
                                  onPressed: () {
                                    setSubState(() => sections.removeAt(i));
                                    data['sections'] = sections;
                                  },
                                ),
                              ],
                            ),
                            AppTextField(
                                controller: itemTitle,
                                label: 'Title',
                                onChanged: (v) => section['title'] = v),
                            const SizedBox(height: 6),
                            AppTextField(
                                controller: itemContent,
                                label: 'Content',
                                maxLines: 3,
                                onChanged: (v) => section['content'] = v),
                            CheckboxListTile(
                              value: section['open'] == true,
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: const Text('Open by default',
                                  style: AppTypography.body13),
                              onChanged: (val) {
                                setSubState(() => section['open'] = val ?? false);
                                data['sections'] = sections;
                              },
                            ),
                          ],
                        ),
                      );
                    }),
                    TextButton.icon(
                      icon: Icon(Icons.add_circle,
                          color: AppColors.gold, size: 16),
                      label: const Text('Add section'),
                      onPressed: () {
                        setSubState(() => sections.add(<String, dynamic>{
                              'title': 'Section ${sections.length + 1}',
                              'content': '',
                              'open': false,
                            }));
                        data['sections'] = sections;
                      },
                    ),
                  ],
                );
                break;

              case 'tabs':
                final List<Map<String, dynamic>> tabs =
                    _persistentMapList(data['tabs']);
                if (tabs.isEmpty) {
                  tabs.add(<String, dynamic>{
                    'label': 'Tab 1',
                    'blocks': <Map<String, dynamic>>[],
                  });
                }
                data['tabs'] = tabs;
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ...tabs.asMap().entries.map((entry) {
                      final int i = entry.key;
                      final Map<String, dynamic> tab = entry.value;
                      final String slot = itemKey(tab);
                      final TextEditingController labelCtrl = ctrl(
                          'tabLabel-$slot', tab['label']?.toString() ?? '');
                      final TextEditingController contentCtrl = ctrl(
                          'tabContent-$slot', tab['content']?.toString() ?? '');
                      final bool hasNested =
                          tab['blocks'] is List && (tab['blocks'] as List).isNotEmpty;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: AppSpacing.all10,
                        decoration: BoxDecoration(
                          color: AppColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: AppColors.border),
                        ),
                        child: Column(
                          children: [
                            Row(
                              children: [
                                Text('Tab ${i + 1}',
                                    style: AppTypography.bold),
                                const Spacer(),
                                IconButton(
                                  icon: Icon(Icons.delete_outline,
                                      size: 16, color: AppColors.crimson),
                                  onPressed: () {
                                    setSubState(() => tabs.removeAt(i));
                                    data['tabs'] = tabs;
                                  },
                                ),
                              ],
                            ),
                            AppTextField(
                                controller: labelCtrl,
                                label: 'Label',
                                onChanged: (v) => tab['label'] = v),
                            if (!hasNested) ...[
                              const SizedBox(height: 6),
                              AppTextField(
                                  controller: contentCtrl,
                                  label: 'Content',
                                  maxLines: 3,
                                  onChanged: (v) => tab['content'] = v),
                            ] else
                              Padding(
                                padding: const EdgeInsets.only(top: 6),
                                child: Text(
                                  'This tab keeps its nested blocks. Edit them from the JSON tab.',
                                  style: AppTypography.caption12Secondary,
                                ),
                              ),
                          ],
                        ),
                      );
                    }),
                    TextButton.icon(
                      icon: Icon(Icons.add_circle,
                          color: AppColors.gold, size: 16),
                      label: const Text('Add tab'),
                      onPressed: () {
                        setSubState(() => tabs.add(<String, dynamic>{
                              'label': 'Tab ${tabs.length + 1}',
                              'blocks': <Map<String, dynamic>>[],
                            }));
                        data['tabs'] = tabs;
                      },
                    ),
                  ],
                );
                break;

              case 'video':
                final TextEditingController urlCtrl = ctrl('urlCtrl', data['url']?.toString() ?? '');
                final TextEditingController captionCtrl = ctrl('captionCtrl', data['caption']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                      controller: urlCtrl,
                      label: 'Embed or file URL',
                      hint: 'https://www.youtube.com/embed/... or /uploads/...',
                      onChanged: (v) => data['url'] = v,
                    ),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: captionCtrl,
                        label: 'Caption',
                        onChanged: (v) => data['caption'] = v),
                  ],
                );
                break;

              default:
                final TextEditingController genericCtrl = ctrl('genericCtrl', jsonEncode(data));
                editFields = AppTextField(
                  controller: genericCtrl,
                  label: 'Block data (JSON)',
                  maxLines: 6,
                  onChanged: (v) {
                    try {
                      final dynamic parsed = jsonDecode(v);
                      if (parsed is Map) {
                        data.clear();
                        data.addAll(parsed
                            .map((k, val) => MapEntry(k.toString(), val)));
                      }
                    } catch (_) {}
                  },
                );
            }

            return AlertDialog(
              backgroundColor: AppColors.canvas,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(color: AppColors.border),
              ),
              title: Row(
                children: [
                  Icon(Icons.edit, color: AppColors.gold, size: 18),
                  const SizedBox(width: 8),
                  Text('Edit Block: ${Formatters.sentence(block.type)}',
                      style: const TextStyle(fontSize: 16)),
                ],
              ),
              content: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 550),
                child: SingleChildScrollView(child: editFields),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: const Text('Cancel'),
                ),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.gold,
                      foregroundColor: AppColors.onAccent),
                  onPressed: () {
                    setState(() {
                      _blocks[index] = block.copyWith(data: data);
                      _syncJsonText();
                    });
                    Navigator.pop(ctx);
                  },
                  child: const Text('Save block'),
                ),
              ],
            );
          },
          );
        },
      ),
    );
  }

  Future<void> _handleSave() async {
    final String title = _titleCtrl.text.trim();
    if (title.isEmpty) {
      setState(() => _dialogError = 'Article title is required');
      return;
    }

    if (_blocks.isEmpty) {
      setState(() => _dialogError =
          'Please add at least one content block to the article');
      return;
    }


    if (_activeTab == 2) {
      try {
        final dynamic parsed = jsonDecode(_rawJsonCtrl.text);
        if (parsed is List) {
          _blocks = parsed
              .map((item) => WikiBlockModel.fromJson(
                  Map<String, dynamic>.from(item as Map)))
              .toList();
        }
      } catch (e) {
        setState(
            () => _dialogError = 'This JSON is not valid: $e');
        return;
      }
    }

    setState(() {
      _isSaving = true;
      _dialogError = null;
    });

    final List<String> parsedTags = _tagsCtrl.text
        .split(',')
        .map((t) => t.trim())
        .where((t) => t.isNotEmpty)
        .toList();

    final List<Map<String, dynamic>> blocksJson =
        _blocks.map((b) => b.toJson()).toList();
    final String synthesizedMarkdown = WikiBlockModel.blocksToMarkdown(_blocks);

    try {
      bool savedAsDraft = false;
      if (widget.editPage == null) {

        final dynamic res = await ApiClient.instance.post(
          ApiEndpoints.wikiPages,
          body: <String, dynamic>{
            'title': title,
            'category': _selectedCategory,
            'status': _selectedStatus,
            'page_type': _selectedPageType,
            'game_version': _gameVerCtrl.text.trim(),
            'summary': _summaryCtrl.text.trim(),
            'tags': parsedTags,
            'content_blocks': blocksJson,
            'content': synthesizedMarkdown,
          },
        );

        if (res is Map && res['error'] != null) {
          setState(() {
            _dialogError = res['error'].toString();
            _isSaving = false;
          });
          return;
        }
        // Only moderators publish directly; the server decides.
        savedAsDraft = res is Map && res['status'] == 'draft';
      } else {

        final String targetId = widget.editPage!.id.isNotEmpty
            ? widget.editPage!.id
            : widget.editPage!.slug;

        if (!_roleLoaded) {
          await _loadRole();
        }

        if (_canPublish) {
          final dynamic editResult = await ApiClient.instance.put(
            '${ApiEndpoints.wikiPages}/$targetId',
            body: <String, dynamic>{
              'title': title,
              'category': _selectedCategory,
              'summary': _summaryCtrl.text.trim(),
              'tags': parsedTags,
              'page_type': _selectedPageType,
              'game_version': _gameVerCtrl.text.trim(),
              'patch_version': _gameVerCtrl.text.trim(),
              'reason': _reasonCtrl.text.trim(),
              'content_blocks': blocksJson,
              'content': synthesizedMarkdown,
              'expected_version': widget.editPage!.version,
            },
          );

          if (editResult is Map && editResult['error'] != null) {
            setState(() {
              _dialogError = editResult['error'].toString();
              _isSaving = false;
            });
            return;
          }

          if (_canModerate && widget.editPage!.status != _selectedStatus) {
            await ApiClient.instance.post(
              ApiEndpoints.wikiPageStatus(targetId),
              body: <String, dynamic>{'status': _selectedStatus},
            );
          }
        } else {
          // Members submit with base_version; the server owns the 409 check
          // and leaves the change PENDING until a moderator re-checks it.
          final String reason = _reasonCtrl.text.trim();
          if (reason.isEmpty) {
            setState(() {
              _dialogError = 'Add a short reason so a moderator can review the change.';
              _isSaving = false;
            });
            return;
          }
          final dynamic submitResult = await ApiClient.instance.post(
            ApiEndpoints.wikiEditPage(targetId),
            body: <String, dynamic>{
              'new_title': title,
              'new_category': _selectedCategory,
              'new_summary': _summaryCtrl.text.trim(),
              'new_tags': parsedTags,
              'new_game_version': _gameVerCtrl.text.trim(),
              'reason': reason,
              'new_content_blocks': blocksJson,
              'new_content': synthesizedMarkdown,
              'base_version': widget.editPage!.version,
            },
          );
          if (submitResult is Map && submitResult['error'] != null) {
            setState(() {
              _dialogError = submitResult['error'].toString();
              _isSaving = false;
            });
            return;
          }
        }
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(widget.editPage == null
                ? savedAsDraft
                    ? 'Saved as a draft. A moderator can publish it.'
                    : 'Guide published.'
                : _canPublish
                    ? 'Published. The live page is updated.'
                    : 'Submitted for review.'),
            backgroundColor: AppColors.jade,
          ),
        );
        widget.onSaved();
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (mounted) {
        final dynamic payload = e.data;
        final String message = payload is Map && payload['error'] != null
            ? payload['error'].toString()
            : e.statusCode == 409
                ? 'This page changed since you started editing. Your draft is still here - review the latest version, then submit again.'
                : e.message;
        setState(() {
          _dialogError = message;
          _isSaving = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _dialogError = 'Save failed: $e';
          _isSaving = false;
        });
      }
    }
  }



  @override
  Widget build(BuildContext context) {
    final bool phone = MediaQuery.sizeOf(context).width < 600;
    // While someone types on a phone, the title and the guide get the room.
    final bool typing = phone && MediaQuery.viewInsetsOf(context).bottom > 0;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (bool didPop, Object? result) {
        if (!didPop) _requestClose();
      },
      child: Dialog(
      insetPadding: phone ? EdgeInsets.zero : null,
      backgroundColor: AppColors.canvas,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(phone ? 0 : 16),
        side: BorderSide(color: AppColors.border),
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(
            maxWidth: 1060, maxHeight: phone ? double.infinity : 840),
        child: Padding(
          padding: phone
              ? MediaQuery.paddingOf(context) + const EdgeInsets.all(12)
              : const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              WikiEditorHeader(
                isNew: widget.editPage == null,
                editPageTitle: widget.editPage?.title,
                onLoadTemplate: _loadTemplate,
                onClose: _requestClose,
              ),
              const SizedBox(height: 12),

              if (_dialogError != null) ...[
                Container(
                  padding: AppSpacing.all10,
                  margin: AppSpacing.bottom10,
                  decoration: BoxDecoration(
                    color: AppColors.crimson.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.crimson),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline,
                          color: AppColors.crimson, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _dialogError!,
                          style: AppTypography.body13Crimson,
                        ),
                      ),
                    ],
                  ),
                ),
              ],


              WikiEditorMetadataBar(
                titleCtrl: _titleCtrl,
                gameVerCtrl: _gameVerCtrl,
                summaryCtrl: _summaryCtrl,
                tagsCtrl: _tagsCtrl,
                categories: widget.categories,
                selectedCategory: _selectedCategory,
                selectedStatus: _selectedStatus,
                onCategoryChanged: (val) =>
                    setState(() => _selectedCategory = val),
                onStatusChanged: _canModerate
                    ? (val) => setState(() => _selectedStatus = val)
                    : null,
              ),
              SizedBox(height: phone ? 4 : 12),

              if (!typing) ...<Widget>[
              WikiEditorTabBar(
                activeTab: _activeTab,
                blockCount: _blocks.length,
                onTabSelected: (index) {
                  if (index == 2) _syncJsonText();
                  setState(() => _activeTab = index);
                },
                onMediaSelected: (url, filename) {
                  if (url.isEmpty) return;
                  setState(() {
                    _blocks.add(WikiBlockModel.image(url, caption: filename));
                    _activeTab = 0;
                    _syncJsonText();
                  });
                },
              ),
              const SizedBox(height: 10),
              ],

              Expanded(
                // Keeps the text box and its focus when the bars hide.
                key: const ValueKey<String>('guide-body'),
                child: WikiEditorActiveTabBody(
                  activeTab: _activeTab,
                  blocks: _blocks,
                  rawJsonCtrl: _rawJsonCtrl,
                  onAddBlock: _addBlock,
                  onMoveBlock: _moveBlock,
                  onDuplicateBlock: _duplicateBlock,
                  onEditBlock: _editBlock,
                  onRemoveBlock: _removeBlock,
                ),
              ),

              if (!typing) ...<Widget>[
              const SizedBox(height: 12),
              Divider(height: 1, color: AppColors.border),
              const SizedBox(height: 12),
              WikiEditorFooter(
                isSaving: _isSaving,
                isNew: widget.editPage == null,
                saveLabel: widget.editPage == null
                    ? null
                    : (_canPublish ? 'Publish' : 'Submit for review'),
                onCancel: _requestClose,
                onSave: _handleSave,
              ),
              ],
            ],
          ),
        ),
      ),
    ),
    );
  }
}
