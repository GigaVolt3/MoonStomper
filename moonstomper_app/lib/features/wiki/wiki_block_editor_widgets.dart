import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import 'wiki_media_dialog.dart';
import '../../core/theme/app_typography.dart';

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
                ? 'New guide'
                : 'Edit: $editPageTitle',
            style: AppTypography.heading18Bold,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),

        PopupMenuButton<String>(
          tooltip: 'Load template',
          icon: Icon(Icons.dashboard_customize_outlined,
              size: 20, color: AppColors.goldLight),
          onSelected: onLoadTemplate,
          itemBuilder: (context) => [
            const PopupMenuItem(
                value: 'guide', child: Text('Standard guide template')),
            const PopupMenuItem(
                value: 'boss-guide', child: Text('Boss guide template')),
            const PopupMenuItem(
                value: 'weapon-db', child: Text('Weapon database template')),
            const PopupMenuItem(
                value: 'build-guide', child: Text('Build & rotation template')),
            const PopupMenuItem(
                value: 'patch-notes', child: Text('Patch notes & changelog')),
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

  /// Null for people who may not choose the status: the field is left out.
  final ValueChanged<String>? onStatusChanged;

  @override
  Widget build(BuildContext context) {
    final List<String> availableCats =
        categories.map((c) => c.name).toSet().toList();
    if (!availableCats.contains(selectedCategory)) {
      availableCats.add(selectedCategory);
    }

    final Widget title = AppTextField(
      controller: titleCtrl,
      hint: 'Guide title',
    );
    final Widget category = _select(
      label: 'Category',
      value: selectedCategory,
      items: <String, String>{for (final String c in availableCats) c: c},
      onChanged: onCategoryChanged,
    );
    final ValueChanged<String>? changeStatus = onStatusChanged;
    final Widget? status = changeStatus == null
        ? null
        : _select(
            label: 'Status',
            value: selectedStatus,
            items: <String, String>{
              'published': 'Published',
              'draft': 'Draft',
              // A page can also be archived, for example.
              if (selectedStatus != 'published' && selectedStatus != 'draft')
                selectedStatus: Formatters.sentence(selectedStatus),
            },
            onChanged: changeStatus,
          );
    final Widget version = AppTextField(
        controller: gameVerCtrl, hint: 'Game version, like 1.0.3');
    final Widget summary =
        AppTextField(controller: summaryCtrl, hint: 'Short summary');
    final Widget tags = AppTextField(
        controller: tagsCtrl, hint: 'Tags, separated by commas');

    if (MediaQuery.sizeOf(context).width < 600) {
      // Six fields do not fit above the guide on a phone. The title stays,
      // the rest opens in its own dialog.
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          title,
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              icon: const Icon(Icons.tune, size: 18),
              label: const Text('Category, tags and summary'),
              onPressed: () => showDialog<void>(
                context: context,
                builder: (BuildContext ctx) => AlertDialog(
                  title: const Text('Guide details'),
                  content: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        const SizedBox(height: 8),
                        for (final Widget field in <Widget>[
                          category,
                          if (status != null) status,
                          version,
                          summary,
                          tags,
                        ]) ...<Widget>[field, const SizedBox(height: 12)],
                      ],
                    ),
                  ),
                  actions: <Widget>[
                    TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Done'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      );
    }

    return Container(
      padding: AppSpacing.all12,
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Column(
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(flex: 4, child: title),
              const SizedBox(width: 8),
              Expanded(flex: 2, child: category),
              if (status != null) ...<Widget>[
                const SizedBox(width: 8),
                Expanded(flex: 2, child: status),
              ],
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: <Widget>[
              Expanded(flex: 2, child: version),
              const SizedBox(width: 8),
              Expanded(flex: 3, child: summary),
              const SizedBox(width: 8),
              Expanded(flex: 3, child: tags),
            ],
          ),
        ],
      ),
    );
  }

  Widget _select({
    required String label,
    required String value,
    required Map<String, String> items,
    required ValueChanged<String> onChanged,
  }) =>
      DropdownButtonFormField<String>(
        isExpanded: true,
        initialValue: value,
        dropdownColor: AppColors.surface,
        decoration: InputDecoration(
          labelText: label,
          contentPadding: AppSpacing.h10v8,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
          filled: true,
          fillColor: AppColors.surface,
        ),
        items: <DropdownMenuItem<String>>[
          for (final MapEntry<String, String> e in items.entries)
            DropdownMenuItem<String>(
              value: e.key,
              child: Text(e.value,
                  overflow: TextOverflow.ellipsis,
                  style: AppTypography.body125),
            ),
        ],
        onChanged: (String? v) {
          if (v != null) onChanged(v);
        },
      );
}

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
              0, Icons.view_stream, 'Edit ($blockCount)'),
          const SizedBox(width: 8),
          _buildTabButton(1, Icons.visibility, 'Preview'),
          const SizedBox(width: 8),
          _buildTabButton(2, Icons.code, 'JSON'),
          const SizedBox(width: 8),

          TextButton.icon(
            icon: Icon(Icons.perm_media_outlined,
                size: 15, color: AppColors.goldLight),
            label: Text('Media library',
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
        padding: AppSpacing.h14v8,
        decoration: BoxDecoration(
          color: isSelected ? AppColors.card : AppColors.surface,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: isSelected ? AppColors.gold : AppColors.border,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon,
                size: 14,
                color: isSelected
                    ? AppColors.goldLight
                    : AppColors.textSecondary),
            const SizedBox(width: 6),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
                color: isSelected
                    ? AppColors.goldLight
                    : AppColors.textSecondary,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class WikiEditorFooter extends StatelessWidget {
  const WikiEditorFooter({
    super.key,
    required this.isSaving,
    required this.isNew,
    required this.onCancel,
    required this.onSave,
    this.saveLabel,
  });

  final bool isSaving;
  final bool isNew;
  final VoidCallback onCancel;
  final VoidCallback onSave;
  final String? saveLabel;

  @override
  Widget build(BuildContext context) {
    return OverflowBar(
      alignment: MainAxisAlignment.end,
      spacing: 12,
      overflowSpacing: 8,
      overflowAlignment: OverflowBarAlignment.end,
      children: [
        TextButton(
          onPressed: isSaving ? null : onCancel,
          child: const Text('Cancel'),
        ),
        AppButton(
          label: isSaving
              ? 'Saving...'
              : (saveLabel ?? (isNew ? 'Publish' : 'Save changes')),
          icon: isNew ? Icons.publish : Icons.save,
          variant: AppButtonVariant.primary,
          isLoading: isSaving,
          onPressed: isSaving ? null : onSave,
        ),
      ],
    );
  }
}
