import 'dart:convert';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/wiki_block_model.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_text_field.dart';
import 'wiki_block_editor_canvas.dart';
import 'wiki_block_editor_widgets.dart';
import 'wiki_media_dialog.dart';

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

  @override
  void initState() {
    super.initState();
    final WikiPageModel? p = widget.editPage;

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
        WikiBlockModel.heading('Guide Overview', level: 2),
        WikiBlockModel.text(
            'Welcome to this comprehensive martial guide. Document all mechanics, phases, and strategies here.'),
      ];
    }

    _syncJsonText();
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
              Text('Applied "${templateName.toUpperCase()}" template blocks'),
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



  void _editBlock(int index) {
    final WikiBlockModel block = _blocks[index];
    final Map<String, dynamic> data = Map<String, dynamic>.from(block.data);

    showDialog(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setSubState) {
            Widget editFields;

            switch (block.type) {
              case 'heading':
                final TextEditingController textCtrl =
                    TextEditingController(text: data['text']?.toString() ?? '');
                int level = (data['level'] as num?)?.toInt() ?? 2;
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: textCtrl,
                        label: 'Heading Text',
                        onChanged: (v) => data['text'] = v),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Text('Level:  ',
                            style: TextStyle(fontWeight: FontWeight.bold)),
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
                final TextEditingController textCtrl = TextEditingController(
                    text: data['content']?.toString() ??
                        data['text']?.toString() ??
                        '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                      controller: textCtrl,
                      label: 'Paragraph Content',
                      maxLines: 5,
                      onChanged: (v) => data['content'] = v,
                    ),
                  ],
                );
                break;

              case 'callout':
              case 'warning':
                final TextEditingController titleCtrl = TextEditingController(
                    text: data['title']?.toString() ?? '');
                final TextEditingController contentCtrl = TextEditingController(
                    text: data['content']?.toString() ??
                        data['text']?.toString() ??
                        '');
                String variant = data['variant']?.toString() ?? 'info';
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: titleCtrl,
                        label: 'Callout Title',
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
                            style: TextStyle(fontWeight: FontWeight.bold)),
                        ...<String>['info', 'tip', 'success', 'warning']
                            .map((v) {
                          return Padding(
                            padding: const EdgeInsets.only(right: 6.0),
                            child: ChoiceChip(
                              label: Text(v.toUpperCase(),
                                  style: const TextStyle(fontSize: 11)),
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
                final TextEditingController srcCtrl = TextEditingController(
                    text: data['src']?.toString() ??
                        data['url']?.toString() ??
                        '');
                final TextEditingController capCtrl = TextEditingController(
                    text: data['caption']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: AppTextField(
                            controller: srcCtrl,
                            label: 'Image URL or Uploaded Path',
                            onChanged: (v) {
                              data['src'] = v;
                              data['url'] = v;
                            },
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton(
                          icon: const Icon(Icons.perm_media,
                              color: AppColors.gold),
                          tooltip: 'Pick from Media Library',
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
                final TextEditingController codeCtrl =
                    TextEditingController(text: data['code']?.toString() ?? '');
                final TextEditingController langCtrl = TextEditingController(
                    text: data['language']?.toString() ?? 'markdown');
                final TextEditingController fileCtrl = TextEditingController(
                    text: data['filename']?.toString() ?? '');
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
                        label: 'Code Body',
                        maxLines: 6,
                        onChanged: (v) => data['code'] = v),
                  ],
                );
                break;

              case 'stat_card':
                final TextEditingController labelCtrl = TextEditingController(
                    text: data['label']?.toString() ?? '');
                final TextEditingController valCtrl = TextEditingController(
                    text: data['value']?.toString() ?? '');
                final TextEditingController colCtrl = TextEditingController(
                    text: data['color']?.toString() ?? '#FFD700');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: labelCtrl,
                        label: 'Stat Label',
                        onChanged: (v) => data['label'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: valCtrl,
                        label: 'Value (e.g. Lethal, 1400 DPS)',
                        onChanged: (v) => data['value'] = v),
                    const SizedBox(height: 10),
                    AppTextField(
                        controller: colCtrl,
                        label: 'Accent Hex Color (e.g. #FFD700)',
                        onChanged: (v) => data['color'] = v),
                  ],
                );
                break;

              case 'skill_card':
                final TextEditingController nameCtrl =
                    TextEditingController(text: data['name']?.toString() ?? '');
                final TextEditingController typeCtrl = TextEditingController(
                    text: data['skillType']?.toString() ?? '');
                final TextEditingController cdCtrl = TextEditingController(
                    text: data['cooldown']?.toString() ?? '');
                final TextEditingController costCtrl =
                    TextEditingController(text: data['cost']?.toString() ?? '');
                final TextEditingController scCtrl = TextEditingController(
                    text: data['scaling']?.toString() ?? '');
                final TextEditingController descCtrl = TextEditingController(
                    text: data['description']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: nameCtrl,
                        label: 'Skill Name',
                        onChanged: (v) => data['name'] = v),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                            child: AppTextField(
                                controller: typeCtrl,
                                label: 'Skill Type',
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
                final TextEditingController nameCtrl =
                    TextEditingController(text: data['name']?.toString() ?? '');
                final TextEditingController wepCtrl = TextEditingController(
                    text: data['weapon']?.toString() ?? '');
                final TextEditingController roleCtrl =
                    TextEditingController(text: data['role']?.toString() ?? '');
                final TextEditingController diffCtrl = TextEditingController(
                    text: data['difficulty']?.toString() ?? '');
                final TextEditingController rotCtrl = TextEditingController(
                    text: data['rotation']?.toString() ?? '');
                final TextEditingController expCtrl = TextEditingController(
                    text: data['explanation']?.toString() ?? '');
                editFields = Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppTextField(
                        controller: nameCtrl,
                        label: 'Build Name',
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
                        label: 'Combo Rotation',
                        onChanged: (v) => data['rotation'] = v),
                    const SizedBox(height: 8),
                    AppTextField(
                        controller: expCtrl,
                        label: 'Strategy / Explanation',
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
                final TextEditingController newItemCtrl =
                    TextEditingController();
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
                                style: const TextStyle(fontSize: 13)),
                          ),
                          IconButton(
                            icon: const Icon(Icons.delete_outline,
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
                          icon: const Icon(Icons.add_circle,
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

              default:
                final TextEditingController genericCtrl =
                    TextEditingController(text: jsonEncode(data));
                editFields = AppTextField(
                  controller: genericCtrl,
                  label: 'Block Data (JSON)',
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
              backgroundColor: AppColors.darkBackground,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: const BorderSide(color: AppColors.darkBorder),
              ),
              title: Row(
                children: [
                  const Icon(Icons.edit, color: AppColors.gold, size: 18),
                  const SizedBox(width: 8),
                  Text('Edit Block: ${block.type.toUpperCase()}',
                      style: const TextStyle(fontSize: 15)),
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
                      foregroundColor: Colors.black),
                  onPressed: () {
                    setState(() {
                      _blocks[index] = block.copyWith(data: data);
                      _syncJsonText();
                    });
                    Navigator.pop(ctx);
                  },
                  child: const Text('Save Block'),
                ),
              ],
            );
          },
        );
      },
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
            () => _dialogError = 'Malformed JSON in Raw Blocks editor: $e');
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
      } else {

        final String targetId = widget.editPage!.id.isNotEmpty
            ? widget.editPage!.id
            : widget.editPage!.slug;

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

        if (widget.editPage!.status != _selectedStatus) {
          await ApiClient.instance.post(
            ApiEndpoints.wikiPageStatus(targetId),
            body: <String, dynamic>{'status': _selectedStatus},
          );
        }
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(widget.editPage == null
                ? 'Guide successfully published!'
                : 'Revisions saved successfully!'),
            backgroundColor: AppColors.jade,
          ),
        );
        widget.onSaved();
        Navigator.pop(context);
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
    return Dialog(
      backgroundColor: AppColors.darkBackground,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: AppColors.darkBorder),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1060, maxHeight: 840),
        child: Padding(
          padding: const EdgeInsets.all(22.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              WikiEditorHeader(
                isNew: widget.editPage == null,
                editPageTitle: widget.editPage?.title,
                onLoadTemplate: _loadTemplate,
                onClose: () => Navigator.pop(context),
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
                      const Icon(Icons.error_outline,
                          color: AppColors.crimson, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _dialogError!,
                          style: const TextStyle(
                              color: AppColors.crimson, fontSize: 13),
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
                onStatusChanged: (val) =>
                    setState(() => _selectedStatus = val),
              ),
              const SizedBox(height: 12),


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


              Expanded(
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

              const SizedBox(height: 12),
              const Divider(height: 1, color: AppColors.darkBorder),
              const SizedBox(height: 12),


              WikiEditorFooter(
                isSaving: _isSaving,
                isNew: widget.editPage == null,
                onCancel: () => Navigator.pop(context),
                onSave: _handleSave,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
