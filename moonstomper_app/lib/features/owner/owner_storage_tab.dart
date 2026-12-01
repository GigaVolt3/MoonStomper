import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/empty_state.dart';

/// Storage & media tab: quota card, provider table, filters and media grid.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildStorageTab. All data and destructive-action
/// callbacks are passed in; the owning State keeps every API call, so the
/// owner-only endpoints stay on the same call path.
class OwnerStorageTab extends StatelessWidget {
  const OwnerStorageTab({
    super.key,
    required this.storageOverview,
    required this.mediaFiles,
    required this.selectedFileIds,
    required this.isLoadingStorage,
    required this.isReconciling,
    required this.selectedFolder,
    required this.isGridView,
    required this.onReconcile,
    required this.onBulkDelete,
    required this.onDeleteFile,
    required this.onSearchChanged,
    required this.onToggleView,
    required this.onRefresh,
    required this.onFolderSelected,
    required this.onSelectionChanged,
  });

  final Map<String, dynamic>? storageOverview;
  final List<dynamic> mediaFiles;
  final Set<String> selectedFileIds;
  final bool isLoadingStorage;
  final bool isReconciling;
  final String? selectedFolder;
  final bool isGridView;
  final VoidCallback onReconcile;
  final VoidCallback onBulkDelete;
  final void Function(String id, String filename) onDeleteFile;
  final ValueChanged<String> onSearchChanged;
  final VoidCallback onToggleView;
  final VoidCallback onRefresh;
  final ValueChanged<String?> onFolderSelected;
  final void Function(String id, bool selected) onSelectionChanged;

  @override
  Widget build(BuildContext context) {
    final Map<String, dynamic>? quota =
        storageOverview?['quota'] as Map<String, dynamic>?;
    final int usedBytes = (quota?['usedBytes'] as num?)?.toInt() ?? 0;
    final int limitBytes =
        (quota?['limitBytes'] as num?)?.toInt() ?? 8000000000;
    final double usagePercent = ((quota?['usagePercent'] as num?)?.toDouble() ??
            (usedBytes / limitBytes * 100))
        .clamp(0.0, 100.0);
    final String alertLevel = quota?['alertLevel']?.toString() ?? 'normal';
    final List<dynamic> providers =
        (storageOverview?['providers'] as List<dynamic>?) ?? <dynamic>[];

    final List<String> folders = <String>[
      'All',
      'Images/User Uploads',
      'Images/Guild Images',
      'Images/Wiki Images',
      'Videos/User Videos',
      'Videos/Shared Videos',
      'Audio',
      'Documents',
      'Other'
    ];

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 960),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              AppCard(
                borderColor: alertLevel == 'full_100'
                    ? AppColors.crimson
                    : (alertLevel.startsWith('warn') ? AppColors.gold : null),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Global 8 GB Persistent Storage Cap',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16)),
                            SizedBox(height: 4),
                            Text(
                                'Strict application-level limit enforced across all GitHub Release assets and managed binaries.',
                                style: TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondaryDark)),
                          ],
                        ),
                        AppBadge(
                          label: alertLevel == 'full_100'
                              ? 'QUOTA FULL'
                              : (alertLevel == 'normal'
                                  ? 'HEALTHY'
                                  : 'WARNING'),
                          variant: alertLevel == 'full_100'
                              ? AppBadgeVariant.crimson
                              : (alertLevel == 'normal'
                                  ? AppBadgeVariant.jade
                                  : AppBadgeVariant.gold),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    LinearProgressIndicator(
                      value: usagePercent / 100.0,
                      backgroundColor: AppColors.darkCardHover,
                      color: alertLevel == 'full_100'
                          ? AppColors.crimson
                          : (alertLevel.startsWith('warn')
                              ? AppColors.gold
                              : AppColors.jade),
                      minHeight: 8,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          '${Formatters.formatBytes(usedBytes)} used (${usagePercent.toStringAsFixed(1)}%)',
                          style: const TextStyle(
                              fontWeight: FontWeight.w600, fontSize: 13),
                        ),
                        Text(
                          '${Formatters.formatBytes(limitBytes - usedBytes)} available of 8.00 GB',
                          style: const TextStyle(
                              fontSize: 12, color: AppColors.textMutedDark),
                        ),
                      ],
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 16),


              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('Detected Storage Locations',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 15)),
                        AppButton(
                          label: 'Reconcile GitHub Storage',
                          icon: Icons.sync,
                          variant: AppButtonVariant.outline,
                          isLoading: isReconciling,
                          onPressed: onReconcile,
                        ),
                        if (selectedFileIds.isNotEmpty)
                          AppButton(
                            label: 'Delete ${selectedFileIds.length} selected',
                            icon: Icons.delete_sweep,
                            variant: AppButtonVariant.danger,
                            onPressed: onBulkDelete,
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Table(
                      columnWidths: const {
                        0: FlexColumnWidth(2.5),
                        1: FlexColumnWidth(2.5),
                        2: FlexColumnWidth(1.5),
                        3: FlexColumnWidth(1.2),
                      },
                      children: [
                        const TableRow(
                          decoration: BoxDecoration(
                              border: Border(
                                  bottom:
                                      BorderSide(color: AppColors.darkBorder))),
                          children: [
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Provider',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Repository / Target',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Usage',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Status',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                          ],
                        ),
                        for (final p in providers) ...[
                          TableRow(
                            children: [
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(p['name']?.toString() ?? '',
                                      style: const TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w500))),
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(
                                      p['repository']?.toString() ??
                                          'Ephemeral',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.azure))),
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(
                                      Formatters.formatBytes(
                                          (p['usedBytes'] as num?)?.toInt() ??
                                              0),
                                      style: const TextStyle(fontSize: 13))),
                              Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 10),
                                child: Text(p['status']?.toString() ?? 'Active',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.jade,
                                        fontWeight: FontWeight.w600)),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 20),


              Row(
                children: [
                  Expanded(
                    child: AppTextField(
                      hint: 'Search by file name or uploader...',
                      prefixIcon: const Icon(Icons.search, size: 18),
                      onChanged: onSearchChanged,
                    ),
                  ),
                  const SizedBox(width: 12),
                  IconButton(
                    icon: Icon(isGridView ? Icons.view_list : Icons.grid_view,
                        color: AppColors.gold),
                    tooltip: isGridView
                        ? 'Switch to List View'
                        : 'Switch to Grid View',
                    onPressed: onToggleView,
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    icon: const Icon(Icons.refresh,
                        color: AppColors.textSecondaryDark),
                    tooltip: 'Refresh Inventory',
                    onPressed: onRefresh,
                  ),
                ],
              ),

              const SizedBox(height: 12),


              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (final String f in folders) ...[
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(f, style: const TextStyle(fontSize: 12)),
                          selected: (selectedFolder == null && f == 'All') ||
                              selectedFolder == f,
                          selectedColor: AppColors.goldGlow,
                          backgroundColor: AppColors.darkCard,
                          labelStyle: TextStyle(
                            color: ((selectedFolder == null && f == 'All') ||
                                    selectedFolder == f)
                                ? AppColors.gold
                                : AppColors.textSecondaryDark,
                            fontWeight: FontWeight.w600,
                          ),
                          onSelected: (selected) {
                            onFolderSelected((f == 'All') ? null : f);
                          },
                        ),
                      ),
                    ],
                  ],
                ),
              ),

              const SizedBox(height: 16),


              if (isLoadingStorage) ...[
                const Center(
                    child: Padding(
                        padding: EdgeInsets.all(32),
                        child: CircularProgressIndicator())),
              ] else if (mediaFiles.isEmpty) ...[
                const EmptyState(
                  icon: Icons.folder_open,
                  title: 'No Media Files Found',
                  message:
                      'No persistent media files match the selected folder and search filters.',
                ),
              ] else if (isGridView) ...[
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    crossAxisSpacing: 12,
                    mainAxisSpacing: 12,
                    childAspectRatio: 0.85,
                  ),
                  itemCount: mediaFiles.length,
                  itemBuilder: (context, idx) {
                    final dynamic file = mediaFiles[idx];
                    final String id = file['id']?.toString() ?? '';
                    final String filename =
                        file['original_filename']?.toString() ??
                            file['asset_filename']?.toString() ??
                            'Asset';
                    final int size = (file['file_size'] as num?)?.toInt() ?? 0;
                    final String mime = file['mime_type']?.toString() ?? '';
                    final String url = file['url']?.toString() ?? '';
                    final String folder =
                        file['logical_folder']?.toString() ?? 'Other';

                    return AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Container(
                              width: double.infinity,
                              decoration: BoxDecoration(
                                color: AppColors.darkCardHover,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: mime.startsWith('image/') && url.isNotEmpty
                                  ? ClipRRect(
                                      borderRadius: BorderRadius.circular(6),
                                      child: Image.network(
                                        url,
                                        fit: BoxFit.cover,
                                        errorBuilder: (_, __, ___) =>
                                            const Icon(Icons.image,
                                                size: 36,
                                                color: AppColors.textMutedDark),
                                      ),
                                    )
                                  : Center(
                                      child: Icon(
                                        mime.startsWith('video/')
                                            ? Icons.videocam
                                            : (mime.startsWith('audio/')
                                                ? Icons.audiotrack
                                                : Icons.insert_drive_file),
                                        size: 36,
                                        color: AppColors.gold,
                                      ),
                                    ),
                            ),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: <Widget>[
                              Checkbox(
                                value: selectedFileIds.contains(id),
                                onChanged: (bool? value) =>
                                    onSelectionChanged(id, value == true),
                              ),
                              Expanded(
                                child: Text(
                                  filename,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 13),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 2),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(Formatters.formatBytes(size),
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark)),
                              Text(folder.split('/').last,
                                  style: const TextStyle(
                                      fontSize: 11, color: AppColors.azure)),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.end,
                            children: [
                              IconButton(
                                icon: const Icon(Icons.delete_outline,
                                    size: 18, color: AppColors.crimson),
                                tooltip: 'Delete asset',
                                onPressed: () => onDeleteFile(id, filename),
                              ),
                            ],
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ] else ...[
                ListView.separated(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: mediaFiles.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final dynamic file = mediaFiles[idx];
                    final String id = file['id']?.toString() ?? '';
                    final String filename =
                        file['original_filename']?.toString() ?? 'Asset';
                    final int size = (file['file_size'] as num?)?.toInt() ?? 0;
                    final String folder =
                        file['logical_folder']?.toString() ?? 'Other';

                    return AppCard(
                      child: ListTile(
                        leading: Checkbox(
                          value: selectedFileIds.contains(id),
                          onChanged: (bool? value) =>
                              onSelectionChanged(id, value == true),
                        ),
                        title: Text(filename,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        subtitle: Text(
                            'Folder: $folder • Size: ${Formatters.formatBytes(size)} • ID: $id',
                            style: const TextStyle(
                                fontSize: 12, color: AppColors.textMutedDark)),
                        trailing: IconButton(
                          icon: const Icon(Icons.delete_outline,
                              color: AppColors.crimson),
                          tooltip: 'Delete asset from GitHub',
                          onPressed: () => onDeleteFile(id, filename),
                        ),
                      ),
                    );
                  },
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
