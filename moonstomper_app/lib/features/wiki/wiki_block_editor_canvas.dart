import '../../core/utils/formatters.dart';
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
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.border),
          ),
          child: SingleChildScrollView(
            child: WikiBlockRenderer(blocks: blocks),
          ),
        );

      case 2:
        return Container(
          padding: AppSpacing.all12,
          decoration: BoxDecoration(
            color: AppColors.canvas,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.border),
          ),
          child: TextField(
            controller: rawJsonCtrl,
            maxLines: null,
            expands: true,
            style: const TextStyle(
                fontFamily: 'Courier',
                fontSize: 14,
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
            if (narrowCanvas) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Expanded(child: _blockList('Tap Add block to start.')),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Add block'),
                    onPressed: () => _pickBlock(context),
                  ),
                ],
              );
            }
            return Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  width: 176,
                  padding: AppSpacing.all10,
                  decoration: BoxDecoration(
                    color: AppColors.surface,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.border),
                  ),
                  child: SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text('Add content block',
                            style: TextStyle(
                                fontSize: 12,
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
                const SizedBox(width: 12),
                Expanded(
                  child: _blockList('Choose a block on the left to start.'),
                ),
              ],
            );
          },
        );
    }
  }

  Widget _blockList(String emptyText) => Container(
        padding: AppSpacing.all8,
        decoration: BoxDecoration(
          color: AppColors.card,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: AppColors.border),
        ),
        child: blocks.isEmpty
            ? Center(
                child: Text(
                  emptyText,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: AppColors.textMuted, fontSize: 14),
                ),
              )
            : ListView.separated(
                itemCount: blocks.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (BuildContext context, int index) =>
                    _EditorBlockCard(
                  block: blocks[index],
                  index: index,
                  canMoveUp: index > 0,
                  canMoveDown: index < blocks.length - 1,
                  onMove: (int delta) => onMoveBlock(index, delta),
                  onEdit: () => onEditBlock(index),
                  onDuplicate: () => onDuplicateBlock(index),
                  onRemove: () => onRemoveBlock(index),
                ),
              ),
      );

  /// On a phone the block types open in a sheet, so the guide keeps the
  /// full width.
  void _pickBlock(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (BuildContext ctx) => ListView(
        shrinkWrap: true,
        children: <Widget>[
          for (final entry in kWikiEditorBlockTypes)
            ListTile(
              leading: Icon(entry.icon, color: AppColors.goldLight),
              title: Text(entry.label),
              onTap: () {
                Navigator.pop(ctx);
                onAddBlock(wikiCreateEditorBlock(entry.type));
              },
            ),
        ],
      ),
    );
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
            color: AppColors.card,
            borderRadius: BorderRadius.circular(4),
            border:
                Border.all(color: AppColors.border.withValues(alpha: 0.6)),
          ),
          child: Row(
            children: [
              Icon(icon, size: 13, color: AppColors.goldLight),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w500),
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
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.border),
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
                color: AppColors.cardHover,
                borderRadius:
                    const BorderRadius.vertical(top: Radius.circular(7)),
                border: Border(
                    bottom: BorderSide(color: AppColors.border)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 20,
                    height: 20,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: AppColors.card,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text('${index + 1}',
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.bold,
                            color: AppColors.textSecondary)),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      Formatters.sentence(block.type.replaceAll('_', ' ')),
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.bold,
                          letterSpacing: 0.4,
                          color: AppColors.goldLight),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (MediaQuery.sizeOf(context).width >= 600) ...[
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
                  ] else
                    // A phone has no room for five buttons in this row.
                    PopupMenuButton<VoidCallback>(
                      tooltip: 'Block options',
                      onSelected: (VoidCallback action) => action(),
                      itemBuilder: (_) => <PopupMenuEntry<VoidCallback>>[
                        PopupMenuItem(value: onEdit, child: const Text('Edit')),
                        PopupMenuItem(
                            value: () => onMove(-1),
                            enabled: canMoveUp,
                            child: const Text('Move up')),
                        PopupMenuItem(
                            value: () => onMove(1),
                            enabled: canMoveDown,
                            child: const Text('Move down')),
                        PopupMenuItem(
                            value: onDuplicate, child: const Text('Duplicate')),
                        PopupMenuItem(
                            value: onRemove, child: const Text('Delete')),
                      ],
                    ),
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
