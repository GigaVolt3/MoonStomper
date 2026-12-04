import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';

import '../constants/app_version.dart';
import 'bsdiff_patcher.dart';
import 'resumable_downloader.dart';
import 'update_models.dart';

class InstalledAndroidAppInfo {
  final String packageName;
  final String versionName;
  final int versionCode;
  final String sourceApkPath;
  final int sourceApkSize;
  final List<String> signingCertSha256s;
  final bool canRequestPackageInstalls;
  final int availableBytes;

  const InstalledAndroidAppInfo({
    required this.packageName,
    required this.versionName,
    required this.versionCode,
    required this.sourceApkPath,
    required this.sourceApkSize,
    required this.signingCertSha256s,
    required this.canRequestPackageInstalls,
    required this.availableBytes,
  });

  factory InstalledAndroidAppInfo.fromMap(Map<dynamic, dynamic> map) {
    return InstalledAndroidAppInfo(
      packageName: map['packageName']?.toString() ?? 'com.moonstomper.chat',
      versionName: map['versionName']?.toString() ?? AppVersion.version,
      versionCode: (map['versionCode'] as num?)?.toInt() ?? AppVersion.buildNumber,
      sourceApkPath: map['sourceApkPath']?.toString() ?? '',
      sourceApkSize: (map['sourceApkSize'] as num?)?.toInt() ?? 0,
      signingCertSha256s: (map['signingCertSha256s'] as List<dynamic>?)
              ?.map((dynamic e) => e.toString().toLowerCase())
              .toList() ??
          const <String>[],
      canRequestPackageInstalls: map['canRequestPackageInstalls'] != false,
      availableBytes: (map['availableBytes'] as num?)?.toInt() ?? 0,
    );
  }
}

class AndroidApkVerificationResult {
  final bool valid;
  final String packageName;
  final String versionName;
  final int versionCode;
  final List<String> signingCertSha256s;

  const AndroidApkVerificationResult({
    required this.valid,
    required this.packageName,
    required this.versionName,
    required this.versionCode,
    required this.signingCertSha256s,
  });

  factory AndroidApkVerificationResult.fromMap(Map<dynamic, dynamic> map) {
    return AndroidApkVerificationResult(
      valid: map['valid'] == true,
      packageName: map['packageName']?.toString() ?? '',
      versionName: map['versionName']?.toString() ?? '',
      versionCode: (map['versionCode'] as num?)?.toInt() ?? 0,
      signingCertSha256s: (map['signingCertSha256s'] as List<dynamic>?)
              ?.map((dynamic e) => e.toString().toLowerCase())
              .toList() ??
          const <String>[],
    );
  }
}

abstract class AndroidInstallerBridge {
  Future<InstalledAndroidAppInfo> getInstalledAppInfo();
  Future<AndroidApkVerificationResult> verifyApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  });
  Future<bool> requestInstallPermission();
  Future<bool> installApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  });
  Stream<Map<String, dynamic>> get installEvents;
}

class MethodChannelAndroidInstallerBridge implements AndroidInstallerBridge {
  static const MethodChannel _channel =
      MethodChannel('com.moonstomper.chat/update_installer');
  static const EventChannel _events =
      EventChannel('com.moonstomper.chat/update_installer_events');

  @override
  Future<InstalledAndroidAppInfo> getInstalledAppInfo() async {
    final Map<dynamic, dynamic>? raw =
        await _channel.invokeMapMethod<dynamic, dynamic>('getInstalledAppInfo');
    if (raw == null) {
      throw PlatformException(
        code: 'APP_INFO_ERROR',
        message: 'Native Android bridge returned null app info.',
      );
    }
    return InstalledAndroidAppInfo.fromMap(raw);
  }

  @override
  Future<AndroidApkVerificationResult> verifyApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  }) async {
    final Map<dynamic, dynamic>? raw =
        await _channel.invokeMapMethod<dynamic, dynamic>('verifyApk', <String, dynamic>{
      'path': path,
      if (expectedPackageId != null) 'expectedPackageId': expectedPackageId,
      if (expectedVersionName != null) 'expectedVersionName': expectedVersionName,
      if (expectedCertSha256 != null) 'expectedCertSha256': expectedCertSha256,
    });
    if (raw == null) {
      throw PlatformException(
        code: 'VERIFY_FAILED',
        message: 'Native Android APK verification returned null.',
      );
    }
    return AndroidApkVerificationResult.fromMap(raw);
  }

  @override
  Future<bool> requestInstallPermission() async {
    final bool? ok = await _channel.invokeMethod<bool>('requestInstallPermission');
    return ok == true;
  }

  @override
  Future<bool> installApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  }) async {
    final bool? launched = await _channel.invokeMethod<bool>('installApk', <String, dynamic>{
      'path': path,
      if (expectedPackageId != null) 'expectedPackageId': expectedPackageId,
      if (expectedVersionName != null) 'expectedVersionName': expectedVersionName,
      if (expectedCertSha256 != null) 'expectedCertSha256': expectedCertSha256,
    });
    return launched == true;
  }

  @override
  Stream<Map<String, dynamic>> get installEvents =>
      _events.receiveBroadcastStream().map((dynamic event) {
        if (event is Map<dynamic, dynamic>) {
          return event.map((dynamic k, dynamic v) => MapEntry<String, dynamic>(k.toString(), v));
        }
        return <String, dynamic>{};
      });
}

class AndroidPreparedUpdate {
  final File apkFile;
  final UpdateDeliveryMode mode;
  final int downloadedBytes;
  final String? fallbackReason;

  const AndroidPreparedUpdate({
    required this.apkFile,
    required this.mode,
    required this.downloadedBytes,
    this.fallbackReason,
  });
}

/// Orchestrates differential (BSDIFF40) and full-APK updates on Android with
/// strict verification, resumable download, storage guards, and full fallback.
class AndroidUpdateEngine {
  AndroidUpdateEngine({
    required this.downloader,
    AndroidInstallerBridge? bridge,
    this.safetyMarginBytes = 32 * 1024 * 1024,
  }) : bridge = bridge ?? MethodChannelAndroidInstallerBridge();

  final ResumableDownloader downloader;
  final AndroidInstallerBridge bridge;
  final int safetyMarginBytes;

  static Future<void> applyBsdiffDefault({
    required File oldFile,
    required File patchFile,
    required File newFile,
    void Function(double progress, int written, int total)? onProgress,
    bool Function()? isCancelled,
  }) =>
      BsdiffPatcher.applyPatch(
        oldFile: oldFile,
        patchFile: patchFile,
        newFile: newFile,
        onProgress: onProgress,
        isCancelled: isCancelled,
      );

  /// Computes the best download plan (direct BSDIFF, short multi-hop BSDIFF, or full APK).
  UpdatePlan buildPlan({
    required UpdateManifest manifest,
    required InstalledAndroidAppInfo installed,
  }) {
    final DifferentialMetadata? diff = manifest.differential;
    final int fullBytes = (diff != null && diff.fullSize > 0)
        ? diff.fullSize
        : manifest.fileSize;
    final String fullUrl = (diff?.fullUrl != null && diff!.fullUrl!.isNotEmpty)
        ? diff.fullUrl!
        : manifest.downloadUrl;
    final String? fullSha256 = diff?.fullSha256 ?? manifest.sha256;

    if (diff == null || diff.patches.isEmpty) {
      return UpdatePlan(
        mode: UpdateDeliveryMode.full,
        downloadBytes: fullBytes,
        fullBytes: fullBytes,
        fullDownloadUrl: fullUrl,
        fullSha256: fullSha256,
        fallbackReason: 'No differential patches listed in manifest',
      );
    }

    if (diff.packageId != null &&
        diff.packageId!.isNotEmpty &&
        diff.packageId != installed.packageName) {
      return UpdatePlan(
        mode: UpdateDeliveryMode.full,
        downloadBytes: fullBytes,
        fullBytes: fullBytes,
        fullDownloadUrl: fullUrl,
        fullSha256: fullSha256,
        fallbackReason: 'Manifest packageId mismatch',
      );
    }

    if (diff.signingCertSha256 != null &&
        diff.signingCertSha256!.isNotEmpty &&
        installed.signingCertSha256s.isNotEmpty) {
      final String manifestCert =
          diff.signingCertSha256!.trim().toLowerCase().replaceAll(':', '');
      if (!installed.signingCertSha256s.contains(manifestCert)) {
        return UpdatePlan(
          mode: UpdateDeliveryMode.full,
          downloadBytes: fullBytes,
          fullBytes: fullBytes,
          fullDownloadUrl: fullUrl,
          fullSha256: fullSha256,
          fallbackReason: 'Installed APK signing certificate differs from release certificate',
        );
      }
    }

    final File baseApk = File(installed.sourceApkPath);
    if (installed.sourceApkPath.isEmpty || !baseApk.existsSync()) {
      return UpdatePlan(
        mode: UpdateDeliveryMode.full,
        downloadBytes: fullBytes,
        fullBytes: fullBytes,
        fullDownloadUrl: fullUrl,
        fullSha256: fullSha256,
        fallbackReason: 'Base APK is inaccessible on device',
      );
    }

    final List<PatchArtifact> chain = PatchChainPlanner.findBestPatchChain(
      installedVersion: installed.versionName.isNotEmpty
          ? installed.versionName
          : manifest.currentVersion,
      targetVersion: manifest.latestVersion,
      patches: diff.patches,
      fullSize: fullBytes,
    );

    if (chain.isEmpty) {
      return UpdatePlan(
        mode: UpdateDeliveryMode.full,
        downloadBytes: fullBytes,
        fullBytes: fullBytes,
        fullDownloadUrl: fullUrl,
        fullSha256: fullSha256,
        fallbackReason: 'No smaller patch path available for v${installed.versionName}',
      );
    }

    final int totalPatchBytes =
        chain.fold<int>(0, (int sum, PatchArtifact p) => sum + p.size);

    return UpdatePlan(
      mode: chain.length == 1
          ? UpdateDeliveryMode.differential
          : UpdateDeliveryMode.differentialChain,
      downloadBytes: totalPatchBytes,
      fullBytes: fullBytes,
      patchChain: chain,
      fullDownloadUrl: fullUrl,
      fullSha256: fullSha256,
    );
  }

  /// Downloads and reconstructs (if differential) or downloads full APK,
  /// verifying SHA-256, package ID, version, and signing certificate.
  Future<AndroidPreparedUpdate> prepareUpdate({
    required UpdateManifest manifest,
    required Directory workDir,
    required Set<String> allowedHosts,
    required CancellationToken cancelToken,
    void Function(UpdateStatus phase, double progress, int processed, int total)?
        onProgress,
    Future<void> Function({
      required File oldFile,
      required File patchFile,
      required File newFile,
      void Function(double progress, int written, int total)? onProgress,
      bool Function()? isCancelled,
    })? patchApplier,
  }) async {
    final InstalledAndroidAppInfo installed = await bridge.getInstalledAppInfo();
    final UpdatePlan plan = buildPlan(manifest: manifest, installed: installed);

    final int expectedOutputSize =
        plan.fullBytes > 0 ? plan.fullBytes : installed.sourceApkSize;
    final int requiredBytes =
        plan.downloadBytes + expectedOutputSize + safetyMarginBytes;
    if (installed.availableBytes > 0 && installed.availableBytes < requiredBytes) {
      throw Exception(
        'Insufficient storage space. Free at least '
        '${(requiredBytes / (1024 * 1024)).ceil()} MB to update.',
      );
    }

    if (!workDir.existsSync()) {
      await workDir.create(recursive: true);
    }

    final File finalApk =
        File('${workDir.path}${Platform.pathSeparator}MoonStomper-${manifest.latestVersion}.apk');

    if (plan.isDifferential) {
      try {
        final File reconstructed = await _downloadAndApplyPatchChain(
          manifest: manifest,
          installed: installed,
          plan: plan,
          workDir: workDir,
          targetApk: finalApk,
          allowedHosts: allowedHosts,
          cancelToken: cancelToken,
          onProgress: onProgress,
          patchApplier: patchApplier ?? applyBsdiffDefault,
        );
        return AndroidPreparedUpdate(
          apkFile: reconstructed,
          mode: plan.mode,
          downloadedBytes: plan.downloadBytes,
        );
      } on ResumableDownloadException catch (e) {
        if (e.isCancelled) rethrow;
        // Patch download failed cleanly — try full APK fallback below.
        return _downloadFullFallback(
          manifest: manifest,
          plan: plan,
          installed: installed,
          targetApk: finalApk,
          allowedHosts: allowedHosts,
          cancelToken: cancelToken,
          onProgress: onProgress,
          fallbackReason: 'Patch download failed ($e); falling back to full APK',
        );
      } catch (e) {
        if (cancelToken.isCancelled) {
          throw const ResumableDownloadException('Update cancelled', isCancelled: true);
        }
        await _cleanupPatchFiles(workDir);
        return _downloadFullFallback(
          manifest: manifest,
          plan: plan,
          installed: installed,
          targetApk: finalApk,
          allowedHosts: allowedHosts,
          cancelToken: cancelToken,
          onProgress: onProgress,
          fallbackReason: 'Differential reconstruction failed ($e); falling back to full APK',
        );
      }
    }

    return _downloadFullFallback(
      manifest: manifest,
      plan: plan,
      installed: installed,
      targetApk: finalApk,
      allowedHosts: allowedHosts,
      cancelToken: cancelToken,
      onProgress: onProgress,
      fallbackReason: plan.fallbackReason,
    );
  }

  Future<File> _downloadAndApplyPatchChain({
    required UpdateManifest manifest,
    required InstalledAndroidAppInfo installed,
    required UpdatePlan plan,
    required Directory workDir,
    required File targetApk,
    required Set<String> allowedHosts,
    required CancellationToken cancelToken,
    void Function(UpdateStatus phase, double progress, int processed, int total)?
        onProgress,
    required Future<void> Function({
      required File oldFile,
      required File patchFile,
      required File newFile,
      void Function(double progress, int written, int total)? onProgress,
      bool Function()? isCancelled,
    }) patchApplier,
  }) async {
    final List<PatchArtifact> chain = plan.patchChain;
    final int totalDownloadBytes = plan.downloadBytes;
    int completedDownloadBytes = 0;

    final List<File> patchFiles = <File>[];
    for (int i = 0; i < chain.length; i++) {
      final PatchArtifact step = chain[i];
      final File patchFile = File(
        '${workDir.path}${Platform.pathSeparator}${step.fileName}',
      );
      await downloader.download(
        url: step.url,
        destination: patchFile,
        allowedHosts: allowedHosts,
        expectedSize: step.size > 0 ? step.size : null,
        expectedSha256: step.sha256,
        cancelToken: cancelToken,
        onProgress: (int received, int total) {
          final int agg = completedDownloadBytes + received;
          final int denom = totalDownloadBytes > 0 ? totalDownloadBytes : total;
          final double frac = denom > 0 ? (agg / denom).clamp(0.0, 1.0) : 0.0;
          onProgress?.call(UpdateStatus.downloading, frac, agg, denom);
        },
      );
      completedDownloadBytes += step.size;
      patchFiles.add(patchFile);
    }

    File currentBase = File(installed.sourceApkPath);
    final List<File> intermediateApks = <File>[];

    try {
      for (int i = 0; i < chain.length; i++) {
        if (cancelToken.isCancelled) {
          throw const ResumableDownloadException('Update cancelled', isCancelled: true);
        }
        final PatchArtifact step = chain[i];
        final bool isFinalStep = i == chain.length - 1;
        final File nextOutput = isFinalStep
            ? targetApk
            : File('${workDir.path}${Platform.pathSeparator}step_${step.toVersion}.apk');

        onProgress?.call(UpdateStatus.reconstructing, i / chain.length, i, chain.length);

        await patchApplier(
          oldFile: currentBase,
          patchFile: patchFiles[i],
          newFile: nextOutput,
          isCancelled: () => cancelToken.isCancelled,
          onProgress: (double stepPct, int written, int total) {
            final double overall = ((i + stepPct) / chain.length).clamp(0.0, 1.0);
            onProgress?.call(UpdateStatus.reconstructing, overall, written, total);
          },
        );

        onProgress?.call(UpdateStatus.verifying, 1.0, 1, 1);

        final String? expectedStepSha =
            step.targetSha256 ?? (isFinalStep ? plan.fullSha256 : null);
        if (expectedStepSha != null && expectedStepSha.isNotEmpty) {
          final String actualSha = await ResumableDownloader.computeFileSha256(nextOutput);
          if (actualSha != expectedStepSha.trim().toLowerCase()) {
            throw Exception(
              'Reconstructed APK SHA-256 mismatch at step v${step.toVersion}',
            );
          }
        }

        if (!isFinalStep) {
          intermediateApks.add(nextOutput);
        }
        currentBase = nextOutput;
      }

      // Verify Android package ID, version, and signing certificate natively
      // WITHOUT modifying the reconstructed signed APK!
      await bridge.verifyApk(
        path: targetApk.path,
        expectedPackageId: manifest.differential?.packageId ?? installed.packageName,
        expectedVersionName: manifest.latestVersion,
        expectedCertSha256: manifest.differential?.signingCertSha256,
      );

      return targetApk;
    } finally {
      for (final File f in patchFiles) {
        try {
          if (await f.exists()) await f.delete();
        } catch (_) {}
      }
      for (final File f in intermediateApks) {
        try {
          if (await f.exists()) await f.delete();
        } catch (_) {}
      }
    }
  }

  Future<AndroidPreparedUpdate> _downloadFullFallback({
    required UpdateManifest manifest,
    required UpdatePlan plan,
    required InstalledAndroidAppInfo installed,
    required File targetApk,
    required Set<String> allowedHosts,
    required CancellationToken cancelToken,
    void Function(UpdateStatus phase, double progress, int processed, int total)?
        onProgress,
    String? fallbackReason,
  }) async {
    final String? url = plan.fullDownloadUrl;
    if (url == null || url.isEmpty) {
      throw Exception('No APK download URL available');
    }

    final ResumableDownloadResult dl = await downloader.download(
      url: url,
      destination: targetApk,
      allowedHosts: allowedHosts,
      expectedSize: plan.fullBytes > 0 ? plan.fullBytes : null,
      expectedSha256: plan.fullSha256,
      cancelToken: cancelToken,
      onProgress: (int received, int total) {
        final double frac = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
        onProgress?.call(UpdateStatus.downloading, frac, received, total);
      },
    );

    onProgress?.call(UpdateStatus.verifying, 1.0, dl.bytes, dl.bytes);

    await bridge.verifyApk(
      path: targetApk.path,
      expectedPackageId: manifest.differential?.packageId ?? installed.packageName,
      expectedVersionName: manifest.latestVersion,
      expectedCertSha256: manifest.differential?.signingCertSha256,
    );

    return AndroidPreparedUpdate(
      apkFile: targetApk,
      mode: UpdateDeliveryMode.full,
      downloadedBytes: dl.bytes,
      fallbackReason: fallbackReason,
    );
  }

  static Future<void> cleanupWorkDir(Directory workDir) async {
    try {
      if (!await workDir.exists()) return;
      await for (final FileSystemEntity entity in workDir.list()) {
        try {
          await entity.delete(recursive: true);
        } catch (_) {}
      }
    } catch (_) {}
  }

  Future<void> _cleanupPatchFiles(Directory workDir) async {
    try {
      if (!await workDir.exists()) return;
      await for (final FileSystemEntity entity in workDir.list()) {
        final String name = entity.uri.pathSegments.isNotEmpty
            ? entity.uri.pathSegments.last
            : '';
        if (name.endsWith('.bsdiff') ||
            name.endsWith('.reconstruct.tmp') ||
            name.startsWith('step_')) {
          try {
            await entity.delete();
          } catch (_) {}
        }
      }
    } catch (_) {}
  }
}
