import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../models/wiki_block_model.dart';
import '../../widgets/app_badge.dart';
import 'wiki_block_editor_helpers.dart';
import 'wiki_block_renderer.dart';

/// Editor body: live preview, raw JSON and the block canvas with palette and
/// reorder/edit/duplicate/remove actions.
///
/// PRJ-87 slice 7: widget trees moved verbatim from
/// _WikiBlockEditorDialogState._buildActiveTabBody and _buildPaletteBtn.
/// The raw-JSON controller remains owned and disposed by the dialog State;
/// every mutation callback resolves to the same State methods.
class WikiEditorActiveTabBody extends StatelessWidget {
  const WikiEditorActiveTabBody({
    super.key,
    required this.activeTab,
    required this.blocks,
    required this.rawJsonCtrl,
    required this.onAddBlock,
    required this.onMoveBlock,
    required this.onDuplicateBlock,
    required this.onEditBlock,
    required this.onRemoveBlock,
  });

  final int activeTab;
  final List<WikiBlockModel> blocks;
  final TextEditingController rawJsonCtrl;
  final ValueChanged<WikiBlockModel> onAddBlock;
  final void Function(int index, int delta) onMoveBlock;
  final ValueChanged<int> onDuplicateBlock;
  final ValueChanged<int> onEditBlock;
  final ValueChanged<int> onRemoveBlock;

  @override
  Widget build(BuildContext context) {
    switch (activeTab) {
      case 1:

        return Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: AppColors.darkSurface,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.darkBorder),
          ),
          child: SingleChildScrollView(
            child: WikiBlockRenderer(blocks: blocks),
          ),
        );

      case 2:

        return Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: AppColors.darkCanvas,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.darkBorder),
          ),
          child: TextField(
            controller: rawJsonCtrl,
            maxLines: null,
            expands: true,
            style: const TextStyle(
                fontFamily: 'Courier',
                fontSize: 13,
                height: 1.4,
                color: AppColors.lightBorder),
            decoration: const InputDecoration(
              border: InputBorder.none,
              hintText: 'Raw content_blocks JSON array...',
            ),
          ),
        );

      case 0:
      default:


        return LayoutBuilder(
          builder: (context, canvasConstraints) {
            final bool narrowCanvas = canvasConstraints.maxWidth < 600;
            return Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [

                Container(
                  width: narrowCanvas ? 132 : 180,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: AppColors.darkSurface,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.darkBorder),
                  ),
                  child: SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Text('ADD CONTENT BLOCK',
                            style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.bold,
                                color: AppColors.goldLight,
                                letterSpacing: 0.5)),
                        const SizedBox(height: 8),
                        _buildPaletteBtn(
                            Icons.title,
                            'Heading H2',
                            () => onAddBlock(WikiBlockModel.heading(
                                'New Section Heading',
                                level: 2))),
                        _buildPaletteBtn(
                            Icons.format_size,
                            'Heading H3',
                            () => onAddBlock(WikiBlockModel.heading(
                                'Sub-section Title',
                                level: 3))),
                        _buildPaletteBtn(
                            Icons.notes,
                            'Text Paragraph',
                            () => onAddBlock(WikiBlockModel.text(
                                'Enter explanation or mechanical breakdown...'))),
                        _buildPaletteBtn(
                            Icons.lightbulb_outline,
                            'Pro Tip Callout',
                            () => onAddBlock(WikiBlockModel.callout(
                                'Pro tip or tactical mechanic hint',
                                title: 'Tactical Tip',
                                variant: 'tip'))),
                        _buildPaletteBtn(
                            Icons.warning_amber,
                            'Warning Box',
                            () => onAddBlock(WikiBlockModel.warning(
                                'Caution: Boss triggers instant fatal sweep at 20% HP',
                                title: 'Fatal Warning'))),
                        _buildPaletteBtn(
                            Icons.format_quote,
                            'Quote',
                            () => onAddBlock(WikiBlockModel.quote(
                                'The blade moves where the spirit guides.',
                                attribution: 'Master Su'))),
                        _buildPaletteBtn(
                            Icons.check_box_outlined,
                            'Checklist',
                            () => onAddBlock(WikiBlockModel
                                    .checklist(<Map<String, dynamic>>[
                                  <String, dynamic>{
                                    'text': 'Execute precision parry',
                                    'checked': false
                                  },
                                  <String, dynamic>{
                                    'text':
                                        'Cancel animation with Qinggong dodge',
                                    'checked': false
                                  },
                                ]))),
                        _buildPaletteBtn(
                            Icons.table_chart_outlined,
                            'Table',
                            () => onAddBlock(WikiBlockModel.table(
                                  <String>['Stat', 'Scaling', 'Effect'],
                                  <List<String>>[
                                    <String>[
                                      'Agility',
                                      'A+',
                                      'Increases fatality trigger rate'
                                    ],
                                    <String>[
                                      'Vitality',
                                      'B',
                                      'Extends maximum posture pool'
                                    ],
                                  ],
                                ))),
                        _buildPaletteBtn(
                            Icons.flash_on,
                            'Stat Hero Card',
                            () => onAddBlock(WikiBlockModel.statCard(
                                'Threat Level', 'Lethal',
                                color: '#EF4444'))),
                        _buildPaletteBtn(
                            Icons.sports_martial_arts,
                            'Martial Skill Card',
                            () => onAddBlock(WikiBlockModel.skillCard(
                                'Nine Winds Palm',
                                description:
                                    'Strikes foe 3 times breaking posture.'))),
                        _buildPaletteBtn(
                            Icons.shield_outlined,
                            'Build Profile',
                            () => onAddBlock(WikiBlockModel.buildCard(
                                'Swiftblade Duelist',
                                explanation:
                                    'High-agility evasion and fatality burst.'))),
                        _buildPaletteBtn(
                            Icons.image_outlined,
                            'Image / Asset',
                            () => onAddBlock(WikiBlockModel.image('',
                                caption: 'Encounter Map Diagram'))),
                        _buildPaletteBtn(
                            Icons.code,
                            'Code Snippet',
                            () => onAddBlock(WikiBlockModel.codeBlock(
                                '// Console / Bind Macro\nbind mouse4 "use_qinggong"',
                                language: 'c'))),
                        _buildPaletteBtn(
                            Icons.expand_more,
                            'Expandable',
                            () => onAddBlock(WikiBlockModel.accordion(
                                'Secret Hidden Chest Locations',
                                'Found beneath the waterfall cavern.'))),
                        _buildPaletteBtn(Icons.horizontal_rule, 'Divider',
                            () => onAddBlock(WikiBlockModel.divider())),
                      ],
                    ),
                  ),
                ),
                SizedBox(width: narrowCanvas ? 8 : 12),


                Expanded(
                  child: Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: AppColors.darkCard,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: AppColors.darkBorder),
                    ),
                    child: blocks.isEmpty
                        ? const Center(
                            child: Text(
                              'No blocks in this article yet.\nChoose a block from the palette on the left to begin authoring.',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                  color: AppColors.textMutedDark, fontSize: 13),
                            ),
                          )
                        : ListView.separated(
                            itemCount: blocks.length,
                            separatorBuilder: (_, __) =>
                                const SizedBox(height: 6),
                            itemBuilder: (context, index) {
                              final WikiBlockModel block = blocks[index];
                              final String previewText =
                                  blockPreviewText(block);

                              return Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 10, vertical: 8),
                                decoration: BoxDecoration(
                                  color: AppColors.darkSurface,
                                  borderRadius: BorderRadius.circular(6),
                                  border:
                                      Border.all(color: AppColors.darkBorder),
                                ),
                                child: Row(
                                  children: [

                                    Container(
                                      width: 24,
                                      height: 24,
                                      alignment: Alignment.center,
                                      decoration: BoxDecoration(
                                        color: AppColors.darkCardHover,
                                        borderRadius: BorderRadius.circular(4),
                                      ),
                                      child: Text('${index + 1}',
                                          style: const TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.bold,
                                              color:
                                                  AppColors.textSecondaryDark)),
                                    ),
                                    const SizedBox(width: 8),
                                    AppBadge(
                                        label: block.type
                                            .replaceAll('_', ' ')
                                            .toUpperCase(),
                                        variant: AppBadgeVariant.gold),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Text(
                                        previewText,
                                        style: const TextStyle(fontSize: 12.5),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    const SizedBox(width: 8),

                                    IconButton(
                                      icon: const Icon(Icons.arrow_upward,
                                          size: 15),
                                      tooltip: 'Move Up',
                                      constraints: const BoxConstraints(
                                          minWidth: 26, minHeight: 26),
                                      padding: EdgeInsets.zero,
                                      onPressed: index > 0
                                          ? () => onMoveBlock(index, -1)
                                          : null,
                                    ),
                                    IconButton(
                                      icon: const Icon(Icons.arrow_downward,
                                          size: 15),
                                      tooltip: 'Move Down',
                                      constraints: const BoxConstraints(
                                          minWidth: 26, minHeight: 26),
                                      padding: EdgeInsets.zero,
                                      onPressed: index < blocks.length - 1
                                          ? () => onMoveBlock(index, 1)
                                          : null,
                                    ),
                                    IconButton(
                                      icon: const Icon(Icons.edit,
                                          size: 15, color: AppColors.goldLight),
                                      tooltip: 'Edit Block Fields',
                                      constraints: const BoxConstraints(
                                          minWidth: 26, minHeight: 26),
                                      padding: EdgeInsets.zero,
                                      onPressed: () => onEditBlock(index),
                                    ),
                                    IconButton(
                                      icon: const Icon(Icons.copy,
                                          size: 15, color: AppColors.azure),
                                      tooltip: 'Duplicate Block',
                                      constraints: const BoxConstraints(
                                          minWidth: 26, minHeight: 26),
                                      padding: EdgeInsets.zero,
                                      onPressed: () => onDuplicateBlock(index),
                                    ),
                                    IconButton(
                                      icon: const Icon(Icons.delete_outline,
                                          size: 15, color: AppColors.crimson),
                                      tooltip: 'Delete Block',
                                      constraints: const BoxConstraints(
                                          minWidth: 26, minHeight: 26),
                                      padding: EdgeInsets.zero,
                                      onPressed: () => onRemoveBlock(index),
                                    ),
                                  ],
                                ),
                              );
                            },
                          ),
                  ),
                ),
              ],
            );
          },
        );
    }
  }

  Widget _buildPaletteBtn(IconData icon, String label, VoidCallback onTap) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(4),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: AppColors.darkCard,
            borderRadius: BorderRadius.circular(4),
            border:
                Border.all(color: AppColors.darkBorder.withValues(alpha: 0.6)),
          ),
          child: Row(
            children: [
              Icon(icon, size: 13, color: AppColors.goldLight),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(
                      fontSize: 11, fontWeight: FontWeight.w500),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
