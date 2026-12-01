import 'dart:io';

import 'package:flutter/material.dart';
import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../core/updates/update_service.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/markdown_viewer.dart';

/// Updates tab: version cards, download/install controls and release notes.
///
/// PRJ-87 slice 2: widget tree moved verbatim from
/// _SettingsScreenState._buildUpdatesTab. The UpdateService and the two
/// auto-toggle setters are passed in so no screen state is referenced from
/// here.
class SettingsUpdatesTab extends StatelessWidget {
  const SettingsUpdatesTab({
    super.key,
    required this.updateService,
    required this.onAutoCheckChanged,
    required this.onAutoDownloadChanged,
  });

  final UpdateService updateService;
  final ValueChanged<bool> onAutoCheckChanged;
  final ValueChanged<bool> onAutoDownloadChanged;

  @override
  Widget build(BuildContext context) {
    final UpdateStatus status = updateService.status;
    final UpdateManifest? manifest = updateService.manifest;
    final String installedVersion = AppVersion.version;
    final String latestVersion = manifest?.latestVersion ?? AppVersion.version;
    final bool isUpdateAvailable = status == UpdateStatus.updateAvailable ||
        status == UpdateStatus.readyToInstall ||
        UpdateService.compareVersions(latestVersion, installedVersion) > 0;

    String statusBadgeLabel = 'UP TO DATE';
    AppBadgeVariant statusBadgeVariant = AppBadgeVariant.jade;

    if (status == UpdateStatus.checking) {
      statusBadgeLabel = 'CHECKING...';
      statusBadgeVariant = AppBadgeVariant.azure;
    } else if (status == UpdateStatus.downloading) {
      statusBadgeLabel = 'DOWNLOADING';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.readyToInstall) {
      statusBadgeLabel = 'READY TO INSTALL';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.failed) {
      statusBadgeLabel = 'UPDATE ERROR';
      statusBadgeVariant = AppBadgeVariant.crimson;
    } else if (isUpdateAvailable) {
      statusBadgeLabel = 'UPDATE AVAILABLE';
      statusBadgeVariant = AppBadgeVariant.gold;
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Application Updates & Version Control',
                          style: TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 16),
                        ),
                        AppBadge(
                          label: statusBadgeLabel,
                          variant: statusBadgeVariant,
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),


                    Row(
                      children: [
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppColors.darkCardHover,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: AppColors.darkBorder),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Row(
                                  children: [
                                    Icon(Icons.desktop_windows,
                                        size: 16, color: AppColors.azure),
                                    SizedBox(width: 6),
                                    Text(
                                      'Installed Version',
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textSecondaryDark,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  'v$installedVersion',
                                  style: const TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.textPrimaryDark,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'Build #${AppVersion.buildNumber} • Running',
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: isUpdateAvailable
                                  ? AppColors.gold.withValues(alpha: 0.08)
                                  : AppColors.darkCardHover,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(
                                color: isUpdateAvailable
                                    ? AppColors.gold.withValues(alpha: 0.4)
                                    : AppColors.darkBorder,
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Icon(
                                      isUpdateAvailable
                                          ? Icons.new_releases
                                          : Icons.cloud_done,
                                      size: 16,
                                      color: isUpdateAvailable
                                          ? AppColors.gold
                                          : AppColors.jade,
                                    ),
                                    const SizedBox(width: 6),
                                    const Text(
                                      'Latest Available',
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textSecondaryDark,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  'v$latestVersion',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                    color: isUpdateAvailable
                                        ? AppColors.gold
                                        : AppColors.textPrimaryDark,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  isUpdateAvailable
                                      ? 'Update ready to download'
                                      : 'Up to date with GitHub Releases',
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: isUpdateAvailable
                                        ? AppColors.gold
                                        : AppColors.textMutedDark,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),

                    const SizedBox(height: 16),


                    if (status == UpdateStatus.downloading) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.darkCardHover,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  'Downloading v$latestVersion...',
                                  style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600),
                                ),
                                Text(
                                  '${(updateService.downloadProgress * 100).toStringAsFixed(0)}%',
                                  style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.gold),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            LinearProgressIndicator(
                              value: updateService.downloadProgress,
                              backgroundColor: AppColors.darkBackground,
                              color: AppColors.gold,
                              minHeight: 6,
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${Formatters.formatBytes(updateService.downloadedBytes)} / ${Formatters.formatBytes(updateService.totalBytes)}',
                              style: const TextStyle(
                                  fontSize: 11,
                                  color: AppColors.textSecondaryDark),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.readyToInstall) ...[
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.4)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.check_circle,
                                color: AppColors.jade, size: 24),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Update v$latestVersion is Ready to Install',
                                    style: const TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.jade),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    Platform.isAndroid
                                        ? 'Tap "Install Update", then approve the Android prompt. Enable "Install unknown apps" if asked.'
                                        : 'Click "Install & Restart Now" to apply the update immediately.',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.textSecondaryDark),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.failed) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.crimson.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.crimson.withValues(alpha: 0.4)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.error_outline,
                                color: AppColors.crimson, size: 20),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                updateService.errorMessage ??
                                    'Update process encountered an error.',
                                style: const TextStyle(
                                    fontSize: 12, color: AppColors.crimson),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (isUpdateAvailable) ...[
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.info_outline,
                                color: AppColors.gold, size: 22),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'New Version v$latestVersion is Available!',
                                    style: const TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.gold),
                                  ),
                                  const SizedBox(height: 2),
                                  const Text(
                                    'A new update is ready on GitHub. Click "Download Update" to retrieve the installer.',
                                    style: TextStyle(
                                        fontSize: 12,
                                        color: AppColors.textSecondaryDark),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ],


                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        AppButton(
                          label: 'Check for Updates Now',
                          icon: Icons.sync,
                          variant: (isUpdateAvailable ||
                                  status == UpdateStatus.readyToInstall)
                              ? AppButtonVariant.secondary
                              : AppButtonVariant.primary,
                          isLoading: status == UpdateStatus.checking,
                          onPressed: () =>
                              updateService.checkForUpdates(isManual: true),
                        ),
                        if (status == UpdateStatus.readyToInstall) ...[
                          AppButton(
                            label: Platform.isAndroid
                                ? 'Install Update'
                                : 'Install & Restart Now',
                            icon: Icons.system_update_alt,
                            variant: AppButtonVariant.primary,
                            onPressed: () => updateService.installUpdate(),
                          ),
                          if (!Platform.isAndroid)
                            AppButton(
                              label: 'Open Folder',
                              icon: Icons.folder_open,
                              variant: AppButtonVariant.secondary,
                              onPressed: () =>
                                  updateService.openInstallerLocation(),
                            ),
                        ] else if (isUpdateAvailable &&
                            status != UpdateStatus.downloading) ...[
                          AppButton(
                            label: 'Download Update (v$latestVersion)',
                            icon: Icons.download,
                            variant: AppButtonVariant.primary,
                            onPressed: () => updateService.downloadUpdate(),
                          ),
                        ],
                      ],
                    ),

                    const SizedBox(height: 16),
                    const Divider(),
                    SwitchListTile(
                      title: const Text('Automatically Check for Updates'),
                      subtitle: const Text(
                          'Runs silent background checks on startup without delaying launch.'),
                      value: updateService.autoCheck,
                      activeThumbColor: AppColors.gold,
                      onChanged: onAutoCheckChanged,
                    ),
                    SwitchListTile(
                      title: const Text('Automatically Download Updates'),
                      subtitle: const Text(
                          'Pre-downloads compatible installers when available.'),
                      value: updateService.autoDownload,
                      activeThumbColor: AppColors.gold,
                      onChanged: onAutoDownloadChanged,
                    ),
                  ],
                ),
              ),
              if (manifest != null &&
                  (manifest.history.isNotEmpty ||
                      manifest.releaseNotes.isNotEmpty)) ...[
                const SizedBox(height: 16),
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Row(
                            children: [
                              Icon(Icons.history_edu,
                                  size: 18, color: AppColors.gold),
                              SizedBox(width: 8),
                              Text(
                                'Release Notes & Version History',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16),
                              ),
                            ],
                          ),
                          AppBadge(
                              label: 'CHANGELOG',
                              variant: AppBadgeVariant.gold),
                        ],
                      ),
                      const SizedBox(height: 14),


                      if (manifest.history.isNotEmpty) ...[

                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AppColors.gold.withValues(alpha: 0.05),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                                color: AppColors.gold.withValues(alpha: 0.3)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.stars,
                                      color: AppColors.gold, size: 18),
                                  const SizedBox(width: 8),
                                  Text(
                                    'v${manifest.history.first.version} (Latest)',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 15,
                                        color: AppColors.gold),
                                  ),
                                  if (manifest
                                      .history.first.date.isNotEmpty) ...[
                                    const SizedBox(width: 8),
                                    Text(
                                      '• ${manifest.history.first.date}',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textMutedDark),
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 12),
                              MarkdownViewer(
                                  markdown: manifest.history.first.notes),
                            ],
                          ),
                        ),


                        if (manifest.history.length > 1) ...[
                          const SizedBox(height: 16),
                          const Text(
                            'Previous Releases',
                            style: TextStyle(
                                fontWeight: FontWeight.w600,
                                fontSize: 13,
                                color: AppColors.textSecondaryDark),
                          ),
                          const SizedBox(height: 8),
                          for (final ReleaseNoteEntry past
                              in manifest.history.skip(1)) ...[
                            Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              decoration: BoxDecoration(
                                color: AppColors.darkCardHover,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: AppColors.darkBorder),
                              ),
                              child: Theme(
                                data: Theme.of(context)
                                    .copyWith(dividerColor: Colors.transparent),
                                child: ExpansionTile(
                                  initiallyExpanded: false,
                                  leading: const Icon(Icons.bookmark_outline,
                                      size: 18, color: AppColors.azure),
                                  title: Text(
                                    'v${past.version}${past.date.isNotEmpty ? ' • ${past.date}' : ''}',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 13),
                                  ),
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.fromLTRB(
                                          16, 0, 16, 16),
                                      child:
                                          MarkdownViewer(markdown: past.notes),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ],
                      ] else ...[

                        MarkdownViewer(markdown: manifest.releaseNotes),
                      ],
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
