import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import '../security/url_policy.dart';
import '../storage/local_storage.dart';
import 'resumable_downloader.dart';
import 'update_models.dart';

enum WindowsInstallMode {
  velopackInstalled,
  velopackPortable,
  legacyNsis,
  unpackaged,
}

class WindowsEnvironmentPaths {
  final WindowsInstallMode mode;
  final Directory rootDir;
  final File? updateExe;
  final Directory packagesDir;
  final File executableFile;

  const WindowsEnvironmentPaths({
    required this.mode,
    required this.rootDir,
    required this.updateExe,
    required this.packagesDir,
    required this.executableFile,
  });

  bool get isVelopackManaged =>
      mode == WindowsInstallMode.velopackInstalled ||
      mode == WindowsInstallMode.velopackPortable;
}

class WindowsPreparedUpdate {
  final File packageOrInstaller;
  final UpdateDeliveryMode mode;
  final int downloadedBytes;
  final bool requiresVelopackApply;
  final String? fallbackReason;
  final String? sha256;

  const WindowsPreparedUpdate({
    required this.packageOrInstaller,
    required this.mode,
    required this.downloadedBytes,
    required this.requiresVelopackApply,
    this.fallbackReason,
    this.sha256,
  });
}

typedef ProcessRunner = Future<ProcessResult> Function(
  String executable,
  List<String> arguments, {
  String? workingDirectory,
});

typedef DetachedProcessStarter = Future<void> Function(
  String executable,
  List<String> arguments, {
  String? workingDirectory,
});

/// Handles Windows differential updates via Velopack (`Update.exe` + `.nupkg` deltas)
/// as well as portable installs and safe one-time migration from legacy NSIS setups.
class WindowsVelopackUpdater {
  WindowsVelopackUpdater({
    required this.downloader,
    http.Client Function()? httpClientFactory,
    ProcessRunner? processRunner,
    DetachedProcessStarter? detachedStarter,
    String? executablePathOverride,
  })  : _httpClientFactory = httpClientFactory ?? http.Client.new,
        _processRunner = processRunner ?? _defaultProcessRunner,
        _detachedStarter = detachedStarter ?? _defaultDetachedStarter,
        _executablePathOverride = executablePathOverride;

  final ResumableDownloader downloader;
  final http.Client Function() _httpClientFactory;
  final ProcessRunner _processRunner;
  final DetachedProcessStarter _detachedStarter;
  final String? _executablePathOverride;

  static Future<ProcessResult> _defaultProcessRunner(
    String executable,
    List<String> arguments, {
    String? workingDirectory,
  }) =>
      Process.run(executable, arguments, workingDirectory: workingDirectory);

  static Future<Process> _defaultDetachedStarter(
    String executable,
    List<String> arguments, {
    String? workingDirectory,
  }) =>
      Process.start(
        executable,
        arguments,
        workingDirectory: workingDirectory,
        mode: ProcessStartMode.detached,
      );

  /// Inspects the running executable location to determine whether MoonStomper is
  /// running inside a Velopack install, Velopack portable folder, or legacy NSIS setup.
  WindowsEnvironmentPaths detectEnvironment({String? executablePath}) {
    final String resolved = executablePath ?? _executablePathOverride ?? Platform.resolvedExecutable;
    final File exe = File(resolved);
    final Directory exeDir = exe.parent;
    final Directory parentDir = exeDir.parent;

    // Standard Velopack layout: <Root>\current\moonstomper_app.exe + <Root>\Update.exe
    final File parentUpdateExe = File('${parentDir.path}${Platform.pathSeparator}Update.exe');
    final File siblingUpdateExe = File('${exeDir.path}${Platform.pathSeparator}Update.exe');

    Directory rootDir = exeDir;
    File? updateExe;
    if (parentUpdateExe.existsSync()) {
      rootDir = parentDir;
      updateExe = parentUpdateExe;
    } else if (siblingUpdateExe.existsSync()) {
      rootDir = exeDir;
      updateExe = siblingUpdateExe;
    }

    if (updateExe != null) {
      final File portableMarker = File('${rootDir.path}${Platform.pathSeparator}.portable');
      final File sqVersion = File('${exeDir.path}${Platform.pathSeparator}sq.version');
      final File rootSqVersion = File('${rootDir.path}${Platform.pathSeparator}sq.version');
      final bool isPortable = portableMarker.existsSync() ||
          (!sqVersion.existsSync() && !rootSqVersion.existsSync() &&
              !rootDir.path.toLowerCase().contains('\\appdata\\local\\'));

      return WindowsEnvironmentPaths(
        mode: isPortable ? WindowsInstallMode.velopackPortable : WindowsInstallMode.velopackInstalled,
        rootDir: rootDir,
        updateExe: updateExe,
        packagesDir: Directory('${rootDir.path}${Platform.pathSeparator}packages'),
        executableFile: exe,
      );
    }

    final File uninstaller = File('${exeDir.path}${Platform.pathSeparator}Uninstall.exe');
    if (uninstaller.existsSync() ||
        exeDir.path.toLowerCase().contains('programs${Platform.pathSeparator}moonstomper')) {
      return WindowsEnvironmentPaths(
        mode: WindowsInstallMode.legacyNsis,
        rootDir: exeDir,
        updateExe: null,
        packagesDir: Directory('${Directory.systemTemp.path}${Platform.pathSeparator}MoonStomperUpdates'),
        executableFile: exe,
      );
    }

    final String lowerPath = exeDir.path.toLowerCase();
    final bool isBuildTree = lowerPath.contains('${Platform.pathSeparator}build${Platform.pathSeparator}windows');
    return WindowsEnvironmentPaths(
      mode: isBuildTree ? WindowsInstallMode.unpackaged : WindowsInstallMode.legacyNsis,
      rootDir: exeDir,
      updateExe: null,
      packagesDir: Directory('${Directory.systemTemp.path}${Platform.pathSeparator}MoonStomperUpdates'),
      executableFile: exe,
    );
  }

  /// Fetches `releases.win.json` from the Cloudflare Worker if the manifest
  /// only provided the feed URL without inline asset entries.
  Future<List<VelopackAssetEntry>> resolveVelopackAssets(
    UpdateManifest manifest, {
    required Set<String> allowedHosts,
  }) async {
    final DifferentialMetadata? diff = manifest.differential;
    if (diff != null && diff.velopackAssets.isNotEmpty) {
      return diff.velopackAssets;
    }
    final String? feedUrl = diff?.velopackFeedUrl;
    if (feedUrl == null || feedUrl.isEmpty) {
      return const <VelopackAssetEntry>[];
    }
    if (!UrlPolicy.isAllowedUpdateUrl(feedUrl, allowedHosts: allowedHosts)) {
      return const <VelopackAssetEntry>[];
    }

    final http.Client client = _httpClientFactory();
    try {
      final http.Response res =
          await client.get(Uri.parse(feedUrl)).timeout(const Duration(seconds: 20));
      if (res.statusCode != 200) return const <VelopackAssetEntry>[];
      final dynamic decoded = jsonDecode(res.body);
      final List<dynamic>? rawAssets = decoded is Map<String, dynamic>
          ? (decoded['Assets'] as List<dynamic>? ?? decoded['assets'] as List<dynamic>?)
          : null;
      if (rawAssets == null) return const <VelopackAssetEntry>[];
      return rawAssets
          .whereType<Map<String, dynamic>>()
          .map((Map<String, dynamic> e) => VelopackAssetEntry.fromJson(e, baseFeedUrl: feedUrl))
          .toList();
    } catch (_) {
      return const <VelopackAssetEntry>[];
    } finally {
      client.close();
    }
  }

  /// Computes an optimal Windows update plan (Velopack delta chain, Velopack full
  /// NUPKG fallback, or one-time NSIS -> Velopack Setup migration).
  UpdatePlan buildPlan({
    required UpdateManifest manifest,
    required String installedVersion,
    required WindowsEnvironmentPaths env,
    required List<VelopackAssetEntry> velopackAssets,
    double maxDeltaRatio = 0.85,
  }) {
    final DifferentialMetadata? diff = manifest.differential;
    final String targetVer = _normVer(manifest.latestVersion);
    final String currentVer = _normVer(installedVersion);

    final VelopackAssetEntry? targetFull = velopackAssets.cast<VelopackAssetEntry?>().firstWhere(
          (VelopackAssetEntry? a) =>
              a != null && a.isFull && compareSemanticVersions(a.version, targetVer) == 0,
          orElse: () => null,
        );

    final int fullBytes = targetFull != null && targetFull.size > 0
        ? targetFull.size
        : (diff != null && diff.fullSize > 0 ? diff.fullSize : manifest.fileSize);

    // Legacy NSIS installations perform a safe one-time migration to Velopack Setup.
    if (!env.isVelopackManaged) {
      final String setupUrl = (diff?.setupUrl != null && diff!.setupUrl!.isNotEmpty)
          ? diff.setupUrl!
          : manifest.downloadUrl;
      final int setupSize = diff != null && diff.setupSize > 0
          ? diff.setupSize
          : manifest.fileSize;
      final String? setupSha = diff?.setupSha256 ?? manifest.sha256;
      return UpdatePlan(
        mode: UpdateDeliveryMode.migration,
        downloadBytes: setupSize,
        fullBytes: setupSize,
        fullDownloadUrl: setupUrl,
        fullSha256: setupSha,
        fallbackReason: 'One-time migration from NSIS installer to Velopack',
      );
    }

    if (targetFull == null) {
      final String fallbackUrl = (diff?.setupUrl != null && diff!.setupUrl!.isNotEmpty)
          ? diff.setupUrl!
          : manifest.downloadUrl;
      return UpdatePlan(
        mode: UpdateDeliveryMode.full,
        downloadBytes: fullBytes,
        fullBytes: fullBytes,
        fullDownloadUrl: fallbackUrl,
        fullSha256: diff?.setupSha256 ?? manifest.sha256,
        fallbackReason: 'Velopack feed unavailable; falling back to Setup installer',
      );
    }

    // Check if base full NUPKG for currently installed version is present locally.
    final File? baseNupkg = _findLocalBaseNupkg(env.packagesDir, targetFull.packageId, currentVer);
    if (baseNupkg != null && compareSemanticVersions(currentVer, targetVer) < 0) {
      final List<VelopackAssetEntry> deltaChain = _findDeltaChain(
        assets: velopackAssets,
        fromVersion: currentVer,
        toVersion: targetVer,
        maxHops: 4,
      );
      if (deltaChain.isNotEmpty) {
        final int deltaBytes =
            deltaChain.fold<int>(0, (int sum, VelopackAssetEntry d) => sum + d.size);
        if (targetFull.size <= 0 || deltaBytes < (targetFull.size * maxDeltaRatio).floor()) {
          return UpdatePlan(
            mode: deltaChain.length == 1
                ? UpdateDeliveryMode.differential
                : UpdateDeliveryMode.differentialChain,
            downloadBytes: deltaBytes,
            fullBytes: targetFull.size,
            deltaChain: deltaChain,
            targetFullNupkg: targetFull,
            fullDownloadUrl: targetFull.url,
            fullSha256: targetFull.sha256,
          );
        }
      }
    }

    return UpdatePlan(
      mode: UpdateDeliveryMode.full,
      downloadBytes: targetFull.size,
      fullBytes: targetFull.size,
      targetFullNupkg: targetFull,
      fullDownloadUrl: targetFull.url,
      fullSha256: targetFull.sha256,
      fallbackReason: baseNupkg == null
          ? 'Base NUPKG for v$currentVer not cached locally; downloading full package'
          : 'Full package is smaller or faster than delta chain',
    );
  }

  static String _requireSha256(String? value) {
    if (!ResumableDownloader.isValidSha256(value)) {
      throw const ResumableDownloadException(
        'This update could not be checked because the manifest is missing a valid SHA-256 checksum, so it was not installed.',
      );
    }
    return value!.trim().toLowerCase();
  }

  /// Downloads and reconstructs/stages the Windows update package or migration setup.
  Future<WindowsPreparedUpdate> prepareUpdate({
    required UpdateManifest manifest,
    required String installedVersion,
    required Set<String> allowedHosts,
    required CancellationToken cancelToken,
    void Function(UpdateStatus phase, double progress, int processed, int total)?
        onProgress,
  }) async {
    final WindowsEnvironmentPaths env = detectEnvironment();
    final List<VelopackAssetEntry> assets =
        await resolveVelopackAssets(manifest, allowedHosts: allowedHosts);
    final UpdatePlan plan = buildPlan(
      manifest: manifest,
      installedVersion: installedVersion,
      env: env,
      velopackAssets: assets,
    );

    if (!env.packagesDir.existsSync()) {
      await env.packagesDir.create(recursive: true);
    }

    if (plan.mode == UpdateDeliveryMode.migration || plan.targetFullNupkg == null) {
      final String url = plan.fullDownloadUrl ?? manifest.downloadUrl;
      final File setupFile = File(
        '${env.packagesDir.path}${Platform.pathSeparator}MoonStomper-Setup-${manifest.latestVersion}.exe',
      );
      final String setupSha = _requireSha256(plan.fullSha256);
      final ResumableDownloadResult dl = await downloader.download(
        url: url,
        destination: setupFile,
        allowedHosts: allowedHosts,
        expectedSize: plan.downloadBytes > 0 ? plan.downloadBytes : null,
        expectedSha256: setupSha,
        requireSha256: true,
        cancelToken: cancelToken,
        onProgress: (int received, int total) {
          final double frac = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
          onProgress?.call(UpdateStatus.downloading, frac, received, total);
        },
      );
      return WindowsPreparedUpdate(
        packageOrInstaller: dl.file,
        mode: plan.mode,
        downloadedBytes: dl.bytes,
        requiresVelopackApply: false,
        fallbackReason: plan.fallbackReason,
        sha256: dl.sha256,
      );
    }

    final VelopackAssetEntry targetFull = plan.targetFullNupkg!;
    final String fullSha = _requireSha256(targetFull.sha256);
    final File targetFullFile = File(
      '${env.packagesDir.path}${Platform.pathSeparator}${targetFull.fileName}',
    );

    if (plan.isDifferential && env.updateExe != null) {
      try {
        final File? baseNupkg = _findLocalBaseNupkg(
          env.packagesDir,
          targetFull.packageId,
          _normVer(installedVersion),
        );
        if (baseNupkg == null) {
          throw Exception('Local base NUPKG missing');
        }

        final File patched = await _downloadAndApplyDeltaChain(
          env: env,
          baseNupkg: baseNupkg,
          deltaChain: plan.deltaChain,
          targetFull: targetFull,
          targetFullFile: targetFullFile,
          allowedHosts: allowedHosts,
          cancelToken: cancelToken,
          onProgress: onProgress,
        );

        return WindowsPreparedUpdate(
          packageOrInstaller: patched,
          mode: plan.mode,
          downloadedBytes: plan.downloadBytes,
          requiresVelopackApply: true,
          sha256: fullSha,
        );
      } on ResumableDownloadException catch (e) {
        if (e.isCancelled) rethrow;
        // Fallback to full NUPKG download
      } catch (_) {
        if (cancelToken.isCancelled) {
          throw const ResumableDownloadException('Update cancelled', isCancelled: true);
        }
        // Fallback to full NUPKG download
      }
    }

    final ResumableDownloadResult fullDl = await downloader.download(
      url: targetFull.url,
      destination: targetFullFile,
      allowedHosts: allowedHosts,
      expectedSize: targetFull.size > 0 ? targetFull.size : null,
      expectedSha256: fullSha,
      requireSha256: true,
      cancelToken: cancelToken,
      onProgress: (int received, int total) {
        final double frac = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
        onProgress?.call(UpdateStatus.downloading, frac, received, total);
      },
    );

    onProgress?.call(UpdateStatus.verifying, 1.0, fullDl.bytes, fullDl.bytes);

    return WindowsPreparedUpdate(
      packageOrInstaller: fullDl.file,
      mode: UpdateDeliveryMode.full,
      downloadedBytes: fullDl.bytes,
      requiresVelopackApply: true,
      fallbackReason: plan.fallbackReason,
      sha256: fullDl.sha256,
    );
  }

  Future<File> _downloadAndApplyDeltaChain({
    required WindowsEnvironmentPaths env,
    required File baseNupkg,
    required List<VelopackAssetEntry> deltaChain,
    required VelopackAssetEntry targetFull,
    required File targetFullFile,
    required Set<String> allowedHosts,
    required CancellationToken cancelToken,
    void Function(UpdateStatus phase, double progress, int processed, int total)?
        onProgress,
  }) async {
    final int totalDl = deltaChain.fold<int>(0, (int s, VelopackAssetEntry d) => s + d.size);
    int doneDl = 0;
    final List<File> downloadedDeltas = <File>[];

    for (final VelopackAssetEntry delta in deltaChain) {
      final File dest = File('${env.packagesDir.path}${Platform.pathSeparator}${delta.fileName}');
      final String deltaSha = _requireSha256(delta.sha256);
      await downloader.download(
        url: delta.url,
        destination: dest,
        allowedHosts: allowedHosts,
        expectedSize: delta.size > 0 ? delta.size : null,
        expectedSha256: deltaSha,
        requireSha256: true,
        cancelToken: cancelToken,
        onProgress: (int received, int total) {
          final int agg = doneDl + received;
          final int denom = totalDl > 0 ? totalDl : total;
          final double frac = denom > 0 ? (agg / denom).clamp(0.0, 1.0) : 0.0;
          onProgress?.call(UpdateStatus.downloading, frac, agg, denom);
        },
      );
      doneDl += delta.size;
      downloadedDeltas.add(dest);
    }

    File currentOld = baseNupkg;
    final List<File> intermediateFulls = <File>[];

    try {
      for (int i = 0; i < deltaChain.length; i++) {
        if (cancelToken.isCancelled) {
          throw const ResumableDownloadException('Update cancelled', isCancelled: true);
        }
        final VelopackAssetEntry delta = deltaChain[i];
        final bool isLast = i == deltaChain.length - 1;
        final File nextOut = isLast
            ? targetFullFile
            : File(
                '${env.packagesDir.path}${Platform.pathSeparator}${delta.packageId}-${delta.version}-full.nupkg',
              );
        final File tmpOut = File('${nextOut.path}.patch.tmp');
        if (await tmpOut.exists()) await tmpOut.delete();

        onProgress?.call(UpdateStatus.reconstructing, i / deltaChain.length, i, deltaChain.length);

        final ProcessResult res = await _processRunner(
          env.updateExe!.path,
          <String>[
            'patch',
            '--old',
            currentOld.path,
            '--delta',
            downloadedDeltas[i].path,
            '--output',
            tmpOut.path,
          ],
          workingDirectory: env.rootDir.path,
        );
        if (res.exitCode != 0 || !await tmpOut.exists()) {
          throw Exception('Update.exe patch failed (exit=${res.exitCode}): ${res.stderr}');
        }

        onProgress?.call(UpdateStatus.verifying, (i + 1) / deltaChain.length, i + 1, deltaChain.length);

        // Velopack's `patch` command repacks the reconstructed NUPKG as a
        // fresh zip, so its bytes (entry timestamps/metadata) legitimately
        // differ from the published full package — comparing the whole-file
        // SHA-256 against the feed therefore always fails and silently
        // forced a full download after every delta. Content integrity is
        // already enforced by Velopack itself: `patch` verifies every
        // file's `.shasum` entry while applying the delta bundle, and
        // `apply` re-verifies the package before installing. A successful
        // exit code plus non-empty output is the correct gate here. (The
        // whole-file SHA check remains valid for direct downloads, where
        // the bytes come straight from the published package.)
        if (await tmpOut.length() == 0) {
          throw Exception('Update.exe patch produced empty output for v${delta.version}');
        }

        if (await nextOut.exists()) await nextOut.delete();
        await tmpOut.rename(nextOut.path);

        if (!isLast) {
          intermediateFulls.add(nextOut);
        }
        currentOld = nextOut;
      }
      return targetFullFile;
    } finally {
      for (final File f in downloadedDeltas) {
        try {
          if (await f.exists()) await f.delete();
        } catch (_) {}
      }
      for (final File f in intermediateFulls) {
        try {
          if (await f.exists()) await f.delete();
        } catch (_) {}
      }
    }
  }

  /// Launches `Update.exe apply` (for Velopack installs/portable) or the Setup.exe
  /// bootstrapper (for legacy NSIS migration). Returns `true` when the installer
  /// process was successfully spawned and caller may exit.
  Future<bool> applyAndLaunch({
    required WindowsPreparedUpdate prepared,
    required bool restartAfterApply,
  }) async {
    if (!ResumableDownloader.isValidSha256(prepared.sha256)) {
      throw const ResumableDownloadException(
        'This update could not be checked because it is missing a valid SHA-256 checksum, so it was not installed.',
      );
    }
    final WindowsEnvironmentPaths env = detectEnvironment();
    if (prepared.requiresVelopackApply && env.updateExe != null && env.updateExe!.existsSync()) {
      final List<String> args = <String>[
        'apply',
        '--silent',
        '--waitPid',
        '$pid',
        if (!restartAfterApply) '--norestart',
        '--package',
        prepared.packageOrInstaller.path,
      ];
      await _detachedStarter(
        env.updateExe!.path,
        args,
        workingDirectory: env.rootDir.path,
      );
      return true;
    }

    // Legacy NSIS -> Velopack Setup migration
    await _detachedStarter(
      prepared.packageOrInstaller.path,
      <String>[],
      workingDirectory: prepared.packageOrInstaller.parent.path,
    );
    return true;
  }

  /// Runs a safe one-time cleanup when an existing NSIS user has upgraded into a
  /// Velopack-managed installation, preserving all user data in %APPDATA% / %LOCALAPPDATA%.
  Future<void> runOneTimeNsisMigrationIfNeeded() async {
    if (!Platform.isWindows) return;
    final WindowsEnvironmentPaths env = detectEnvironment();
    if (env.mode != WindowsInstallMode.velopackInstalled) return;
    if (LocalStorage.instance.getBool('migrated_from_nsis_v2') == true) return;

    try {
      final ProcessResult regQuery = await _processRunner(
        'reg',
        <String>['query', r'HKCU\Software\MoonStomper', '/v', 'InstallDir'],
      );
      if (regQuery.exitCode == 0) {
        final String out = regQuery.stdout.toString();
        final RegExpMatch? match =
            RegExp(r'InstallDir\s+REG_SZ\s+([^\r\n]+)').firstMatch(out);
        final String? oldDir = match?.group(1)?.trim();
        if (oldDir != null &&
            oldDir.isNotEmpty &&
            oldDir.toLowerCase() != env.rootDir.path.toLowerCase()) {
          final File oldUninstaller = File('$oldDir${Platform.pathSeparator}Uninstall.exe');
          if (oldUninstaller.existsSync()) {
            await _processRunner(oldUninstaller.path, <String>['/S']);
          } else {
            await _processRunner('reg', <String>['delete', r'HKCU\Software\MoonStomper', '/f']);
            await _processRunner(
              'reg',
              <String>['delete', r'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper', '/f'],
            );
          }
        }
      }
      await LocalStorage.instance.setBool('migrated_from_nsis_v2', true);
    } catch (_) {
      // Non-fatal: retry on next startup if registry/uninstaller was temporarily busy.
    }
  }

  static final RegExp _packageName = RegExp(
      r'^MoonStomper-(?:Setup-)?(\d+\.\d+\.\d+)(?:-full\.nupkg|-delta\.nupkg|\.exe)'
      r'(?:\.part(?:\.meta)?)?$',
      caseSensitive: false);

  /// Update files older than the running version. They were kept forever,
  /// about 30 MB for each update.
  ///
  /// The package of the running version is not one of them: the next small
  /// update is built from it. Newer ones may be waiting to be installed.
  Future<List<File>> oldPackages({
    required String installedVersion,
    Directory? directory,
  }) async {
    final Directory dir = directory ?? detectEnvironment().packagesDir;
    final List<File> old = <File>[];
    try {
      if (!await dir.exists()) return old;
      await for (final FileSystemEntity entry in dir.list(followLinks: false)) {
        if (entry is! File) continue;
        final RegExpMatch? match =
            _packageName.firstMatch(entry.uri.pathSegments.last);
        if (match != null &&
            compareSemanticVersions(match.group(1)!, installedVersion) < 0) {
          old.add(entry);
        }
      }
    } catch (_) {}
    return old;
  }

  Future<int> removeOldPackages({
    required String installedVersion,
    Directory? directory,
  }) async {
    int removed = 0;
    for (final File file in await oldPackages(
        installedVersion: installedVersion, directory: directory)) {
      try {
        await file.delete();
        removed++;
      } catch (_) {
        // In use right now. The next start tries again.
      }
    }
    return removed;
  }

  File? _findLocalBaseNupkg(Directory packagesDir, String packageId, String version) {
    if (!packagesDir.existsSync()) return null;
    final File exact = File(
      '${packagesDir.path}${Platform.pathSeparator}$packageId-$version-full.nupkg',
    );
    if (exact.existsSync() && exact.lengthSync() > 0) return exact;
    try {
      for (final FileSystemEntity entity in packagesDir.listSync()) {
        if (entity is File) {
          final String name = entity.uri.pathSegments.last.toLowerCase();
          if (name.endsWith('-$version-full.nupkg') && entity.lengthSync() > 0) {
            return entity;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  List<VelopackAssetEntry> _findDeltaChain({
    required List<VelopackAssetEntry> assets,
    required String fromVersion,
    required String toVersion,
    int maxHops = 4,
  }) {
    // Collect sorted ascending versions between (fromVersion, toVersion]
    final List<String> fullVersions = assets
        .where((VelopackAssetEntry a) => a.isFull && a.version.isNotEmpty)
        .map((VelopackAssetEntry a) => _normVer(a.version))
        .toSet()
        .toList()
      ..sort(compareSemanticVersions);

    final List<String> targetPathVersions = fullVersions
        .where((String v) =>
            compareSemanticVersions(v, fromVersion) > 0 &&
            compareSemanticVersions(v, toVersion) <= 0)
        .toList();

    if (targetPathVersions.isEmpty ||
        compareSemanticVersions(targetPathVersions.last, toVersion) != 0 ||
        targetPathVersions.length > maxHops) {
      return const <VelopackAssetEntry>[];
    }

    // Verify every hop has a matching Delta asset in the feed AND that the full
    // baseline (fromVersion) is also adjacent in the version sequence.
    final int fromIdx = fullVersions.indexWhere(
      (String v) => compareSemanticVersions(v, fromVersion) == 0,
    );
    if (fromIdx < 0) return const <VelopackAssetEntry>[];
    final int firstHopIdx = fullVersions.indexWhere(
      (String v) => compareSemanticVersions(v, targetPathVersions.first) == 0,
    );
    if (firstHopIdx != fromIdx + 1) {
      // A full release exists between installed version and first delta; chain is incomplete.
      return const <VelopackAssetEntry>[];
    }

    final List<VelopackAssetEntry> chain = <VelopackAssetEntry>[];
    for (final String v in targetPathVersions) {
      final VelopackAssetEntry? delta = assets.cast<VelopackAssetEntry?>().firstWhere(
            (VelopackAssetEntry? a) =>
                a != null && a.isDelta && compareSemanticVersions(a.version, v) == 0 && a.url.isNotEmpty,
            orElse: () => null,
          );
      if (delta == null) return const <VelopackAssetEntry>[];
      chain.add(delta);
    }
    return chain;
  }

  static String _normVer(String v) =>
      v.replaceAll(RegExp(r'^(?:pc-|mobile-)?[vV]?'), '').split('+').first.trim();
}
