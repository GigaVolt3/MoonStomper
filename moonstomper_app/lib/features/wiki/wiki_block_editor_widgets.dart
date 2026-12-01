import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import 'wiki_media_dialog.dart';

/// Editor header: title, template menu and close action.
///
/// PRJ-87 slice 7: widget tree moved verbatim from
/// _WikiBlockEditorDialogState._buildHeader. Callbacks stay in the State.
class WikiEditorHeader extends StatelessWidget {
  const WikiEditorHeader({
    super.key,
    required this.isNew,
    required this.editPageTitle,
    required this.onLoadTemplate,
    required this.onClose,
  });

  final bool isNew;
  final String? editPageTitle;
  final ValueChanged<String> onLoadTemplate;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(
          isNew ? Icons.post_add : Icons.edit_note,
          color: AppColors.gold,
          size: 24,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            isNew
                ? 'Author Wuxia Guide (Block Editor)'
                : 'Edit Guide: $editPageTitle',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),

        PopupMenuButton<String>(
          icon: const Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.dashboard_customize_outlined,
                  size: 16, color: AppColors.goldLight),
              SizedBox(width: 4),
              Text('Load Template',
                  style: TextStyle(
                      fontSize: 12,
                      color: AppColors.goldLight,
                      fontWeight: FontWeight.bold)),
            ],
          ),
          onSelected: onLoadTemplate,
          itemBuilder: (context) => [
            const PopupMenuItem(
                value: 'guide', child: Text('Standard Guide Template')),
            const PopupMenuItem(
                value: 'boss-guide', child: Text('Boss Guide Template')),
            const PopupMenuItem(
                value: 'weapon-db', child: Text('Weapon Database Template')),
            const PopupMenuItem(
                value: 'build-guide', child: Text('Build & Rotation Template')),
            const PopupMenuItem(
                value: 'patch-notes', child: Text('Patch Notes & Changelog')),
          ],
        ),
        const SizedBox(width: 8),
        IconButton(
          icon: const Icon(Icons.close, size: 20),
          onPressed: onClose,
        ),
      ],
    );
  }
}

/// Editor metadata bar: title/category/status/version/summary/tags fields.
///
/// PRJ-87 slice 7: widget tree moved verbatim from
/// _WikiBlockEditorDialogState._buildMetadataBar. The text controllers remain
/// owned and disposed by the dialog State; they arrive here as parameters.
class WikiEditorMetadataBar extends StatelessWidget {
  const WikiEditorMetadataBar({
    super.key,
    required this.titleCtrl,
    required this.gameVerCtrl,
    required this.summaryCtrl,
    required this.tagsCtrl,
    required this.categories,
    required this.selectedCategory,
    required this.selectedStatus,
    required this.onCategoryChanged,
    required this.onStatusChanged,
  });

  final TextEditingController titleCtrl;
  final TextEditingController gameVerCtrl;
  final TextEditingController summaryCtrl;
  final TextEditingController tagsCtrl;
  final List<WikiCategoryModel> categories;
  final String selectedCategory;
  final String selectedStatus;
  final ValueChanged<String> onCategoryChanged;
  final ValueChanged<String> onStatusChanged;

  @override
  Widget build(BuildContext context) {
    final List<String> availableCats =
        categories.map((c) => c.name).toSet().toList();
    if (!availableCats.contains(selectedCategory)) {
      availableCats.add(selectedCategory);
    }

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                flex: 4,
                child: AppTextField(
                  controller: titleCtrl,
                  hint:
                      'Enter Guide Title (e.g. Master Sword Deflection Timing)',
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: DropdownButtonFormField<String>(
                  initialValue: selectedCategory,
                  dropdownColor: AppColors.darkSurface,
                  decoration: InputDecoration(
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(8)),
                    filled: true,
                    fillColor: AppColors.darkSurface,
                  ),
                  items: availableCats
                      .map((cat) => DropdownMenuItem(
                          value: cat,
                          child: Text(cat,
                              style: const TextStyle(fontSize: 12.5))))
                      .toList(),
                  onChanged: (val) {
                    if (val != null) onCategoryChanged(val);
                  },
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: DropdownButtonFormField<String>(
                  initialValue: selectedStatus,
                  dropdownColor: AppColors.darkSurface,
                  decoration: InputDecoration(
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(8)),
                    filled: true,
                    fillColor: AppColors.darkSurface,
                  ),
                  items: const [
                    DropdownMenuItem(
                        value: 'published',
                        child: Text('Published',
                            style: TextStyle(fontSize: 12.5))),
                    DropdownMenuItem(
                        value: 'draft',
                        child: Text('Draft', style: TextStyle(fontSize: 12.5))),
                  ],
                  onChanged: (val) {
                    if (val != null) onStatusChanged(val);
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                flex: 2,
                child: AppTextField(
                  controller: gameVerCtrl,
                  hint: 'Game Version (v1.0.3)',
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 3,
                child: AppTextField(
                  controller: summaryCtrl,
                  hint: 'Brief summary / excerpt for search cards...',
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 3,
                child: AppTextField(
                  controller: tagsCtrl,
                  hint: 'Tags (e.g. combat, parry, boss)',
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Editor tab bar: canvas/preview/JSON switch plus media library action.
///
/// PRJ-87 slice 7: widget tree moved verbatim from
/// _WikiBlockEditorDialogState._buildTabBar (including _buildTabButton).
class WikiEditorTabBar extends StatelessWidget {
  const WikiEditorTabBar({
    super.key,
    required this.activeTab,
    required this.blockCount,
    required this.onTabSelected,
    required this.onMediaSelected,
  });

  final int activeTab;
  final int blockCount;
  final ValueChanged<int> onTabSelected;
  final void Function(String url, String filename) onMediaSelected;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          _buildTabButton(
              0, Icons.view_stream, 'Block Canvas ($blockCount)'),
          const SizedBox(width: 8),
          _buildTabButton(1, Icons.visibility, 'Live Preview'),
          const SizedBox(width: 8),
          _buildTabButton(2, Icons.code, 'Raw Blocks JSON'),
          const SizedBox(width: 8),

          TextButton.icon(
            icon: const Icon(Icons.perm_media_outlined,
                size: 15, color: AppColors.goldLight),
            label: const Text('Media Library',
                style: TextStyle(fontSize: 12, color: AppColors.goldLight)),
            onPressed: () {
              showDialog(
                context: context,
                builder: (_) => WikiMediaDialog(
                  onSelectMedia: (url, filename) {
                    onMediaSelected(url, filename);
                  },
                ),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildTabButton(int index, IconData icon, String label) {
    final bool isSelected = activeTab == index;
    return InkWell(
      onTap: () => onTabSelected(index),
      borderRadius: BorderRadius.circular(6),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? AppColors.darkCard : AppColors.darkSurface,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: isSelected ? AppColors.gold : AppColors.darkBorder,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon,
                size: 14,
                color: isSelected
                    ? AppColors.goldLight
                    : AppColors.textSecondaryDark),
            const SizedBox(width: 6),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
                color: isSelected
                    ? AppColors.goldLight
                    : AppColors.textSecondaryDark,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Editor footer: cancel and publish/save-revisions actions.
///
/// PRJ-87 slice 7: widget tree moved verbatim from
/// _WikiBlockEditorDialogState._buildFooter. Actions stay in the State.
class WikiEditorFooter extends StatelessWidget {
  const WikiEditorFooter({
    super.key,
    required this.isSaving,
    required this.isNew,
    required this.onCancel,
    required this.onSave,
  });

  final bool isSaving;
  final bool isNew;
  final VoidCallback onCancel;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        TextButton(
          onPressed: isSaving ? null : onCancel,
          child: const Text('Cancel'),
        ),
        const SizedBox(width: 12),
        AppButton(
          label: isSaving
              ? 'Saving Article...'
              : (isNew ? 'Publish Article' : 'Save Revisions'),
          icon: isNew ? Icons.publish : Icons.save,
          variant: AppButtonVariant.primary,
          isLoading: isSaving,
          onPressed: isSaving ? null : onSave,
        ),
      ],
    );
  }
}
