import 'package:flutter/material.dart';

import '../../core/constants/app_version.dart';
import '../../core/updates/update_service.dart';
import 'settings_updates_tab.dart';

/// Whether a newer version than the running one is known.
bool hasAppUpdate(UpdateService service) {
  final UpdateManifest? manifest = service.manifest;
  return manifest != null &&
      (manifest.updateAvailable ||
          UpdateService.compareVersions(
                  manifest.latestVersion, AppVersion.version) >
              0);
}

/// One line about the update, for the row that opens [UpdatesScreen].
String appUpdateSummary(UpdateService service) {
  final UpdateManifest? manifest = service.manifest;
  switch (service.status) {
    case UpdateStatus.checking:
      return 'Checking for updates';
    case UpdateStatus.downloading:
      return 'Downloading ${(service.downloadProgress * 100).round()}%';
    case UpdateStatus.reconstructing:
    case UpdateStatus.verifying:
      return 'Preparing the update';
    case UpdateStatus.readyToInstall:
      return 'Ready to install';
    case UpdateStatus.installing:
      return 'Installing';
    case UpdateStatus.failed:
      return 'The last update did not work';
    default:
      if (hasAppUpdate(service)) {
        return 'Version ${manifest!.latestVersion} is available';
      }
      // Without an answer from the server, do not claim that it is up to date.
      return manifest == null
          ? 'Version ${AppVersion.version}'
          : 'Version ${AppVersion.version}, up to date';
  }
}

/// Version, download and install, release notes and automatic updates.
class UpdatesScreen extends StatefulWidget {
  final UpdateService? service;

  const UpdatesScreen({super.key, this.service});

  @override
  State<UpdatesScreen> createState() => _UpdatesScreenState();
}

class _UpdatesScreenState extends State<UpdatesScreen> {
  late final UpdateService _service = widget.service ?? UpdateService.instance;

  @override
  void initState() {
    super.initState();
    if (_service.manifest != null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _service.checkForUpdates(isManual: false);
    });
  }

  @override
  Widget build(BuildContext context) => SafeArea(
        child: SettingsUpdatesTab(
          updateService: _service,
          onAutoCheckChanged: (bool v) => _service.autoCheck = v,
          onAutoDownloadChanged: (bool v) => _service.autoDownload = v,
        ),
      );
}
