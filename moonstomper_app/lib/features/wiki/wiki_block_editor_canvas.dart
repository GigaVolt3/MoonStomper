import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/wiki_block_model.dart';
import 'wiki_block_editor_helpers.dart';
import 'wiki_block_renderer.dart';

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
          padding: AppSpacing.all16,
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
          padding: AppSpacing.all12,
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
                  width: narrowCanvas ? 132 : 176,
                  padding: AppSpacing.all10,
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
                        ...kWikiEditorBlockTypes.map((entry) =>
                            _buildPaletteBtn(
                                entry.icon,
                                entry.label,
                                () => onAddBlock(
                                    wikiCreateEditorBlock(entry.type)))),
                      ],
                    ),
                  ),
                ),
                SizedBox(width: narrowCanvas ? 8 : 12),
                Expanded(
                  child: Container(
                    padding: AppSpacing.all8,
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
                                const SizedBox(height: 10),
                            itemBuilder: (context, index) {
                              return _EditorBlockCard(
                                block: blocks[index],
                                index: index,
                                canMoveUp: index > 0,
                                canMoveDown: index < blocks.length - 1,
                                onMove: (delta) => onMoveBlock(index, delta),
                                onEdit: () => onEditBlock(index),
                                onDuplicate: () => onDuplicateBlock(index),
                                onRemove: () => onRemoveBlock(index),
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

// W4: the canvas paints through WikiBlockRenderer. The only editor-only
// chrome is the slim toolbar stacked above the rendered block, so view and
// edit cannot drift apart.
class _EditorBlockCard extends StatelessWidget {
  const _EditorBlockCard({
    required this.block,
    required this.index,
    required this.canMoveUp,
    required this.canMoveDown,
    required this.onMove,
    required this.onEdit,
    required this.onDuplicate,
    required this.onRemove,
  });

  final WikiBlockModel block;
  final int index;
  final bool canMoveUp;
  final bool canMoveDown;
  final ValueChanged<int> onMove;
  final VoidCallback onEdit;
  final VoidCallback onDuplicate;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.darkSurface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Stack(
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 30),
            child: Padding(
              padding: AppSpacing.all8,
              child: WikiBlockRenderer(blocks: <WikiBlockModel>[block]),
            ),
          ),
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: Container(
              height: 30,
              padding: const EdgeInsets.symmetric(horizontal: 6),
              decoration: BoxDecoration(
                color: AppColors.darkCardHover,
                borderRadius:
                    const BorderRadius.vertical(top: Radius.circular(7)),
                border: const Border(
                    bottom: BorderSide(color: AppColors.darkBorder)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 20,
                    height: 20,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: AppColors.darkCard,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text('${index + 1}',
                        style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.bold,
                            color: AppColors.textSecondaryDark)),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      block.type.replaceAll('_', ' ').toUpperCase(),
                      style: const TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.bold,
                          letterSpacing: 0.4,
                          color: AppColors.goldLight),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  _toolButton(Icons.arrow_upward, 'Move block up',
                      canMoveUp ? () => onMove(-1) : null),
                  _toolButton(Icons.arrow_downward, 'Move block down',
                      canMoveDown ? () => onMove(1) : null),
                  _toolButton(Icons.edit, 'Edit block fields', onEdit,
                      AppColors.goldLight),
                  _toolButton(Icons.copy, 'Duplicate block', onDuplicate,
                      AppColors.azure),
                  _toolButton(Icons.delete_outline, 'Delete block', onRemove,
                      AppColors.crimson),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _toolButton(IconData icon, String tooltip, VoidCallback? onPressed,
      [Color? color]) {
    return IconButton(
      icon: Icon(icon, size: 15, color: color),
      tooltip: tooltip,
      constraints: const BoxConstraints(minWidth: 26, minHeight: 26),
      padding: EdgeInsets.zero,
      onPressed: onPressed,
    );
  }
}
