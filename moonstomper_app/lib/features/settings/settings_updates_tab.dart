import 'package:flutter/material.dart';

import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/updates/update_service.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/markdown_viewer.dart';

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
    return ListenableBuilder(
      listenable: updateService,
      builder: (BuildContext context, _) {
        final UpdateStatus status = updateService.status;
        final UpdateManifest? manifest = updateService.manifest;
        final String installedVersion = AppVersion.version;
        final String latestVersion = manifest?.latestVersion ?? AppVersion.version;
        final bool isMandatory = manifest?.effectiveMandatory == true;
        final bool isUpdateAvailable = status == UpdateStatus.updateAvailable ||
            status == UpdateStatus.readyToInstall ||
            status == UpdateStatus.reconstructing ||
            status == UpdateStatus.verifying ||
            status == UpdateStatus.installing ||
            UpdateService.compareVersions(latestVersion, installedVersion) > 0;

    final int dlBytes = updateService.plannedDownloadBytes;
    final int fullBytes = updateService.fullPackageBytes;
    final int savedBytes = updateService.estimatedBytesSaved;

    String statusBadgeLabel = 'UP TO DATE';
    AppBadgeVariant statusBadgeVariant = AppBadgeVariant.jade;

    if (status == UpdateStatus.checking) {
      statusBadgeLabel = 'CHECKING...';
      statusBadgeVariant = AppBadgeVariant.azure;
    } else if (status == UpdateStatus.downloading) {
      statusBadgeLabel = 'DOWNLOADING';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.reconstructing) {
      statusBadgeLabel = 'RECONSTRUCTING';
      statusBadgeVariant = AppBadgeVariant.cyan;
    } else if (status == UpdateStatus.verifying) {
      statusBadgeLabel = 'VERIFYING';
      statusBadgeVariant = AppBadgeVariant.azure;
    } else if (status == UpdateStatus.readyToInstall) {
      statusBadgeLabel = 'READY TO INSTALL';
      statusBadgeVariant = AppBadgeVariant.jade;
    } else if (status == UpdateStatus.installing) {
      statusBadgeLabel = 'INSTALLING';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.failed) {
      statusBadgeLabel = 'UPDATE ERROR';
      statusBadgeVariant = AppBadgeVariant.crimson;
    } else if (isUpdateAvailable) {
      statusBadgeLabel = isMandatory ? 'REQUIRED UPDATE' : 'UPDATE AVAILABLE';
      statusBadgeVariant = isMandatory ? AppBadgeVariant.crimson : AppBadgeVariant.gold;
    }

    return SingleChildScrollView(
      padding: AppSpacing.all24,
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
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        const Text(
                          'Application Updates & Version Control',
                          style: AppTypography.heading16Bold,
                        ),
                        Wrap(
                          spacing: 8,
                          children: [
                            if (updateService.deliveryMode != UpdateDeliveryMode.none)
                              AppBadge(
                                label: _deliveryBadgeLabel(updateService.deliveryMode),
                                variant: updateService.deliveryMode == UpdateDeliveryMode.full
                                    ? AppBadgeVariant.azure
                                    : AppBadgeVariant.cyan,
                              ),
                            AppBadge(
                              label: statusBadgeLabel,
                              variant: statusBadgeVariant,
                            ),
                          ],
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: Container(
                            padding: AppSpacing.all14,
                            decoration: BoxDecoration(
                              color: AppColors.darkCardHover,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: AppColors.darkBorder),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Icon(
                                      updateService.isAndroidPlatform
                                          ? Icons.android
                                          : Icons.desktop_windows,
                                      size: 16,
                                      color: AppColors.azure,
                                    ),
                                    const SizedBox(width: 6),
                                    const Text(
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
                                  style: AppTypography.caption11Muted,
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Container(
                            padding: AppSpacing.all14,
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
                                      ? _sizeSummaryText(dlBytes, fullBytes, savedBytes)
                                      : 'Up to date with MoonStomper Releases',
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: isUpdateAvailable
                                        ? AppColors.gold
                                        : AppColors.textMutedDark,
                                  ),
                                ),
                                if (isUpdateAvailable &&
                                    updateService.deliveryMode ==
                                        UpdateDeliveryMode.migration) ...[
                                  const SizedBox(height: 4),
                                  const Text(
                                    'One-time switch to the faster update system. This download is larger than usual — future updates will be small patches.',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark,
                                      height: 1.35,
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    if (status == UpdateStatus.downloading ||
                        status == UpdateStatus.reconstructing ||
                        status == UpdateStatus.verifying) ...[
                      Container(
                        padding: AppSpacing.all12,
                        decoration: BoxDecoration(
                          color: AppColors.darkCardHover,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppColors.gold.withValues(alpha: 0.3),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  status == UpdateStatus.downloading
                                      ? '1. Downloading v$latestVersion (${_deliveryShortLabel(updateService.deliveryMode)})'
                                      : '1. Download Complete',
                                  style: AppTypography.label13SemiBold,
                                ),
                                Text(
                                  '${(updateService.downloadProgress * 100).toStringAsFixed(0)}%',
                                  style: const TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                    color: AppColors.gold,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            LinearProgressIndicator(
                              value: updateService.downloadProgress,
                              backgroundColor: AppColors.darkBackground,
                              color: AppColors.gold,
                              minHeight: 6,
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${Formatters.formatBytes(updateService.downloadedBytes)} / '
                              '${Formatters.formatBytes(updateService.totalBytes > 0 ? updateService.totalBytes : dlBytes)}',
                              style: const TextStyle(
                                fontSize: 11,
                                color: AppColors.textSecondaryDark,
                              ),
                            ),
                            if (status == UpdateStatus.reconstructing ||
                                status == UpdateStatus.verifying) ...[
                              const SizedBox(height: 12),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Text(
                                    status == UpdateStatus.verifying
                                        ? '2. Verifying SHA-256 & Signatures...'
                                        : '2. Reconstructing Target Package...',
                                    style: AppTypography.label13SemiBold,
                                  ),
                                  Text(
                                    '${(updateService.reconstructionProgress * 100).toStringAsFixed(0)}%',
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.cyan,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 6),
                              LinearProgressIndicator(
                                value: status == UpdateStatus.verifying
                                    ? null
                                    : updateService.reconstructionProgress,
                                backgroundColor: AppColors.darkBackground,
                                color: AppColors.cyan,
                                minHeight: 6,
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.readyToInstall) ...[
                      Container(
                        padding: AppSpacing.all14,
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppColors.jade.withValues(alpha: 0.4),
                          ),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.check_circle, color: AppColors.jade, size: 24),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Update v$latestVersion Verified & Ready',
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.jade,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    updateService.needsInstallPermission
                                        ? 'Grant "Install unknown apps" permission for MoonStomper, then tap Install Update.'
                                        : (updateService.isAndroidPlatform
                                            ? 'Tap "Install Update" and confirm the system installer prompt.'
                                            : (updateService.installOnRestart
                                                ? 'Tap "Stage Update" to apply cleanly without restarting immediately.'
                                                : 'Click "Install & Restart Now" to apply the update cleanly.')),
                                    style: AppTypography.caption12Secondary,
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.installing) ...[
                      Container(
                        padding: AppSpacing.all14,
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppColors.gold.withValues(alpha: 0.35),
                          ),
                        ),
                        child: Row(
                          children: [
                            const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                                color: AppColors.gold,
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                'Launching installer for v$latestVersion...',
                                style: const TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.gold,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.failed) ...[
                      Container(
                        padding: AppSpacing.all12,
                        decoration: BoxDecoration(
                          color: AppColors.crimson.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppColors.crimson.withValues(alpha: 0.4),
                          ),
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
                                style: AppTypography.caption12Crimson,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (isUpdateAvailable) ...[
                      Container(
                        padding: AppSpacing.all14,
                        decoration: BoxDecoration(
                          color: (isMandatory ? AppColors.crimson : AppColors.gold)
                              .withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: (isMandatory ? AppColors.crimson : AppColors.gold)
                                .withValues(alpha: 0.35),
                          ),
                        ),
                        child: Row(
                          children: [
                            Icon(
                              isMandatory ? Icons.warning_amber_rounded : Icons.info_outline,
                              color: isMandatory ? AppColors.crimson : AppColors.gold,
                              size: 22,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    isMandatory
                                        ? 'Mandatory Update v$latestVersion Required'
                                        : 'New Version v$latestVersion is Available!',
                                    style: TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: isMandatory
                                          ? AppColors.crimson
                                          : AppColors.gold,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    savedBytes > 0
                                        ? 'Differential update ready (${Formatters.formatBytes(dlBytes)} instead of ${Formatters.formatBytes(fullBytes)}).'
                                        : 'Click "Download Update" to retrieve the verified package (${Formatters.formatBytes(dlBytes)}).',
                                    style: AppTypography.caption12Secondary,
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ],
                    if (updateService.installDeferredForCriticalOp ||
                        (status == UpdateStatus.readyToInstall &&
                            updateService.isCriticalOperationActive)) ...[
                      Container(
                        margin: const EdgeInsets.only(bottom: 16),
                        padding: AppSpacing.all12,
                        decoration: BoxDecoration(
                          color: AppColors.azure.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppColors.azure.withValues(alpha: 0.35),
                          ),
                        ),
                        child: const Row(
                          children: [
                            Icon(Icons.headset_mic, color: AppColors.azure, size: 18),
                            SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                'Voice call active — automatic restart is paused so your call is not interrupted.',
                                style: AppTypography.caption12Secondary,
                              ),
                            ),
                          ],
                        ),
                      ),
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
                          onPressed: (updateService.canCancel ||
                                  status == UpdateStatus.checking ||
                                  status == UpdateStatus.installing)
                              ? null
                              : () => updateService.checkForUpdates(isManual: true),
                        ),
                        if (updateService.canCancel) ...[
                          AppButton(
                            label: 'Cancel',
                            icon: Icons.close,
                            variant: AppButtonVariant.danger,
                            onPressed: updateService.cancelUpdate,
                          ),
                        ] else if (status == UpdateStatus.installing) ...[
                          const AppButton(
                            label: 'Installing...',
                            icon: Icons.system_update_alt,
                            variant: AppButtonVariant.primary,
                            isLoading: true,
                            onPressed: null,
                          ),
                        ] else if (status == UpdateStatus.readyToInstall) ...[
                          if (updateService.needsInstallPermission)
                            AppButton(
                              label: 'Allow Unknown Apps',
                              icon: Icons.admin_panel_settings,
                              variant: AppButtonVariant.secondary,
                              onPressed: updateService.openInstallPermissionSettings,
                            ),
                          AppButton(
                            label: updateService.isAndroidPlatform
                                ? 'Install Update'
                                : (updateService.installOnRestart
                                    ? 'Stage Update'
                                    : 'Install & Restart Now'),
                            icon: Icons.system_update_alt,
                            variant: AppButtonVariant.primary,
                            onPressed: () => updateService.installUpdate(
                              forceDuringCriticalOperation: false,
                            ),
                          ),
                          if (!updateService.isAndroidPlatform)
                            AppButton(
                              label: 'Open Folder',
                              icon: Icons.folder_open,
                              variant: AppButtonVariant.secondary,
                              onPressed: updateService.openInstallerLocation,
                            ),
                        ] else if (isUpdateAvailable) ...[
                          AppButton(
                            label: dlBytes > 0
                                ? 'Download Update (${Formatters.formatBytes(dlBytes)})'
                                : 'Download Update (v$latestVersion)',
                            icon: Icons.download,
                            variant: AppButtonVariant.primary,
                            onPressed: updateService.downloadUpdate,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 16),
                    const Divider(),
                    SwitchListTile(
                      title: const Text('Automatically Check for Updates'),
                      subtitle: const Text(
                        'Runs lightweight background checks on startup without delaying launch.',
                      ),
                      value: updateService.autoCheck,
                      activeThumbColor: AppColors.gold,
                      onChanged: onAutoCheckChanged,
                    ),
                    SwitchListTile(
                      title: const Text('Automatically Download Updates'),
                      subtitle: const Text(
                        'Pre-downloads compatible delta patches or packages in the background.',
                      ),
                      value: updateService.autoDownload,
                      activeThumbColor: AppColors.gold,
                      onChanged: onAutoDownloadChanged,
                    ),
                    if (updateService.isWindowsPlatform)
                      SwitchListTile(
                        title: const Text('Apply Update Without Immediate Restart'),
                        subtitle: const Text(
                          'Stages the update silently via Velopack without immediately relaunching.',
                        ),
                        value: updateService.installOnRestart,
                        activeThumbColor: AppColors.gold,
                        onChanged: (bool v) => updateService.installOnRestart = v,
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
                              Icon(Icons.history_edu, size: 18, color: AppColors.gold),
                              SizedBox(width: 8),
                              Text(
                                'Release Notes & Version History',
                                style: AppTypography.heading16Bold,
                              ),
                            ],
                          ),
                          AppBadge(label: 'CHANGELOG', variant: AppBadgeVariant.gold),
                        ],
                      ),
                      const SizedBox(height: 14),
                      if (manifest.history.isNotEmpty) ...[
                        Container(
                          padding: AppSpacing.all14,
                          decoration: BoxDecoration(
                            color: AppColors.gold.withValues(alpha: 0.05),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3),
                            ),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.stars, color: AppColors.gold, size: 18),
                                  const SizedBox(width: 8),
                                  Text(
                                    'v${manifest.history.first.version} (Latest)',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 15,
                                      color: AppColors.gold,
                                    ),
                                  ),
                                  if (manifest.history.first.date.isNotEmpty) ...[
                                    const SizedBox(width: 8),
                                    Text(
                                      '• ${manifest.history.first.date}',
                                      style: AppTypography.caption12Muted,
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 12),
                              MarkdownViewer(markdown: manifest.history.first.notes),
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
                              color: AppColors.textSecondaryDark,
                            ),
                          ),
                          const SizedBox(height: 8),
                          for (final ReleaseNoteEntry past in manifest.history.skip(1))
                            Container(
                              margin: AppSpacing.bottom8,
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
                                  leading: const Icon(
                                    Icons.bookmark_outline,
                                    size: 18,
                                    color: AppColors.azure,
                                  ),
                                  title: Text(
                                    'v${past.version}${past.date.isNotEmpty ? ' • ${past.date}' : ''}',
                                    style: AppTypography.label13SemiBold,
                                  ),
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                                      child: MarkdownViewer(markdown: past.notes),
                                    ),
                                  ],
                                ),
                              ),
                            ),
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
      },
    );
  }

  static String _deliveryBadgeLabel(UpdateDeliveryMode mode) {
    switch (mode) {
      case UpdateDeliveryMode.differential:
        return 'DELTA PATCH';
      case UpdateDeliveryMode.differentialChain:
        return 'DELTA CHAIN';
      case UpdateDeliveryMode.migration:
        return 'MIGRATION';
      case UpdateDeliveryMode.full:
        return 'FULL PACKAGE';
      case UpdateDeliveryMode.none:
        return '';
    }
  }

  static String _deliveryShortLabel(UpdateDeliveryMode mode) {
    switch (mode) {
      case UpdateDeliveryMode.differential:
        return 'Delta';
      case UpdateDeliveryMode.differentialChain:
        return 'Delta Chain';
      case UpdateDeliveryMode.migration:
        return 'Migration Setup';
      case UpdateDeliveryMode.full:
      case UpdateDeliveryMode.none:
        return 'Full Package';
    }
  }

  static String _sizeSummaryText(int dlBytes, int fullBytes, int savedBytes) {
    if (dlBytes <= 0) return 'Update ready to download';
    if (savedBytes > 0 && fullBytes > 0) {
      final int pct = ((savedBytes * 100) / fullBytes).round();
      return '${Formatters.formatBytes(dlBytes)} patch (saves $pct% vs ${Formatters.formatBytes(fullBytes)})';
    }
    return '${Formatters.formatBytes(dlBytes)} download';
  }
}
