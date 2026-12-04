import 'dart:io';

import '../constants/app_version.dart';

enum UpdateStatus {
  idle,
  checking,
  upToDate,
  updateAvailable,
  downloading,
  reconstructing,
  verifying,
  readyToInstall,
  installing,
  failed,
  cancelled,
}

enum UpdateDeliveryMode {
  none,
  differential,
  differentialChain,
  full,
  migration,
}

int compareSemanticVersions(String v1, String v2) {
  final String c1 = v1.replaceAll(RegExp(r'^(?:pc-|mobile-)?[vV]?'), '').split('+').first.trim();
  final String c2 = v2.replaceAll(RegExp(r'^(?:pc-|mobile-)?[vV]?'), '').split('+').first.trim();
  final List<int> p1 = c1.split('.').map((String s) => int.tryParse(s) ?? 0).toList();
  final List<int> p2 = c2.split('.').map((String s) => int.tryParse(s) ?? 0).toList();
  final int maxLen = p1.length > p2.length ? p1.length : p2.length;
  for (int i = 0; i < maxLen; i++) {
    final int n1 = i < p1.length ? p1[i] : 0;
    final int n2 = i < p2.length ? p2[i] : 0;
    if (n1 > n2) return 1;
    if (n1 < n2) return -1;
  }
  return 0;
}

class ReleaseNoteEntry {
  final String version;
  final String date;
  final String notes;

  const ReleaseNoteEntry({
    required this.version,
    required this.date,
    required this.notes,
  });

  factory ReleaseNoteEntry.fromJson(Map<String, dynamic> json) {
    return ReleaseNoteEntry(
      version: json['version']?.toString() ?? '',
      date: json['date']?.toString() ?? '',
      notes: json['notes']?.toString() ?? '',
    );
  }
}

class PatchArtifact {
  final String fromVersion;
  final String toVersion;
  final int? fromVersionCode;
  final int? toVersionCode;
  final String algorithm;
  final String fileName;
  final String url;
  final int size;
  final String? sha256;
  final String? targetSha256;
  final String? sourceSha256;

  const PatchArtifact({
    required this.fromVersion,
    required this.toVersion,
    this.fromVersionCode,
    this.toVersionCode,
    this.algorithm = 'bsdiff4',
    required this.fileName,
    required this.url,
    required this.size,
    this.sha256,
    this.targetSha256,
    this.sourceSha256,
  });

  factory PatchArtifact.fromJson(Map<String, dynamic> json) {
    return PatchArtifact(
      fromVersion: json['fromVersion']?.toString() ?? '',
      toVersion: json['toVersion']?.toString() ?? '',
      fromVersionCode: (json['fromVersionCode'] as num?)?.toInt(),
      toVersionCode: (json['toVersionCode'] as num?)?.toInt(),
      algorithm: json['algorithm']?.toString() ?? 'bsdiff4',
      fileName: json['fileName']?.toString() ?? json['name']?.toString() ?? '',
      url: json['url']?.toString() ?? '',
      size: (json['size'] as num?)?.toInt() ?? 0,
      sha256: json['sha256']?.toString(),
      targetSha256: json['targetSha256']?.toString(),
      sourceSha256: json['sourceSha256']?.toString(),
    );
  }
}

class VelopackAssetEntry {
  final String packageId;
  final String version;
  final String type; // 'Full' or 'Delta'
  final String fileName;
  final int size;
  final String? sha1;
  final String? sha256;
  final String url;

  const VelopackAssetEntry({
    required this.packageId,
    required this.version,
    required this.type,
    required this.fileName,
    required this.size,
    this.sha1,
    this.sha256,
    required this.url,
  });

  bool get isFull => type.toLowerCase() == 'full';
  bool get isDelta => type.toLowerCase() == 'delta';

  factory VelopackAssetEntry.fromJson(
    Map<String, dynamic> json, {
    String baseFeedUrl = '',
  }) {
    final String fileName =
        json['FileName']?.toString() ?? json['fileName']?.toString() ?? '';
    String resolvedUrl = json['url']?.toString() ?? '';
    if (resolvedUrl.isEmpty && baseFeedUrl.isNotEmpty && fileName.isNotEmpty) {
      final String trimmedBase = baseFeedUrl.replaceAll(RegExp(r'/[^/]*\.json$'), '').replaceAll(RegExp(r'/+$'), '');
      resolvedUrl = '$trimmedBase/packages/$fileName';
    }
    return VelopackAssetEntry(
      packageId: json['PackageId']?.toString() ?? json['packageId']?.toString() ?? 'MoonStomper',
      version: json['Version']?.toString() ?? json['version']?.toString() ?? '',
      type: json['Type']?.toString() ?? json['type']?.toString() ?? '',
      fileName: fileName,
      size: (json['Size'] as num?)?.toInt() ?? (json['size'] as num?)?.toInt() ?? 0,
      sha1: json['SHA1']?.toString() ?? json['sha1']?.toString(),
      sha256: (json['SHA256'] ?? json['sha256'])?.toString().toLowerCase(),
      url: resolvedUrl,
    );
  }
}

class DifferentialMetadata {
  final String engine; // 'bsdiff4' | 'velopack' | 'full'
  final String? manifestUrl;
  final String? packageId;
  final String? signingCertSha256;
  final int? targetVersionCode;
  final String? fullUrl;
  final String? fullFileName;
  final int fullSize;
  final String? fullSha256;
  final List<PatchArtifact> patches;
  final String? velopackFeedUrl;
  final String? setupUrl;
  final int setupSize;
  final String? setupSha256;
  final String? portableUrl;
  final List<VelopackAssetEntry> velopackAssets;

  const DifferentialMetadata({
    this.engine = 'full',
    this.manifestUrl,
    this.packageId,
    this.signingCertSha256,
    this.targetVersionCode,
    this.fullUrl,
    this.fullFileName,
    this.fullSize = 0,
    this.fullSha256,
    this.patches = const <PatchArtifact>[],
    this.velopackFeedUrl,
    this.setupUrl,
    this.setupSize = 0,
    this.setupSha256,
    this.portableUrl,
    this.velopackAssets = const <VelopackAssetEntry>[],
  });

  factory DifferentialMetadata.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? fullMap = json['full'] is Map<String, dynamic>
        ? json['full'] as Map<String, dynamic>
        : (json['fullPackage'] is Map<String, dynamic>
            ? json['fullPackage'] as Map<String, dynamic>
            : null);

    final String feedUrl =
        json['velopackFeedUrl']?.toString() ?? json['feedUrl']?.toString() ?? '';

    final List<PatchArtifact> patchList = (json['patches'] as List<dynamic>?)
            ?.whereType<Map<String, dynamic>>()
            .map(PatchArtifact.fromJson)
            .toList() ??
        <PatchArtifact>[];

    final List<VelopackAssetEntry> veloAssets = (json['velopackAssets'] as List<dynamic>?)
            ?.whereType<Map<String, dynamic>>()
            .map((Map<String, dynamic> e) => VelopackAssetEntry.fromJson(e, baseFeedUrl: feedUrl))
            .toList() ??
        <VelopackAssetEntry>[];

    return DifferentialMetadata(
      engine: json['engine']?.toString() ?? 'full',
      manifestUrl: json['manifestUrl']?.toString(),
      packageId: json['packageId']?.toString(),
      signingCertSha256: json['signingCertSha256']?.toString(),
      targetVersionCode: (json['targetVersionCode'] as num?)?.toInt() ??
          (fullMap?['versionCode'] as num?)?.toInt(),
      fullUrl: fullMap?['url']?.toString() ?? json['fullUrl']?.toString(),
      fullFileName: fullMap?['fileName']?.toString(),
      fullSize: (fullMap?['size'] as num?)?.toInt() ?? 0,
      fullSha256: fullMap?['sha256']?.toString(),
      patches: patchList,
      velopackFeedUrl: feedUrl.isNotEmpty ? feedUrl : null,
      setupUrl: json['setupUrl']?.toString(),
      setupSize: (json['setupSize'] as num?)?.toInt() ?? 0,
      setupSha256: json['setupSha256']?.toString(),
      portableUrl: json['portableUrl']?.toString(),
      velopackAssets: veloAssets,
    );
  }
}

class UpdatePlan {
  final UpdateDeliveryMode mode;
  final int downloadBytes;
  final int fullBytes;
  final List<PatchArtifact> patchChain;
  final List<VelopackAssetEntry> deltaChain;
  final VelopackAssetEntry? targetFullNupkg;
  final String? fullDownloadUrl;
  final String? fullSha256;
  final String? fallbackReason;

  const UpdatePlan({
    required this.mode,
    required this.downloadBytes,
    required this.fullBytes,
    this.patchChain = const <PatchArtifact>[],
    this.deltaChain = const <VelopackAssetEntry>[],
    this.targetFullNupkg,
    this.fullDownloadUrl,
    this.fullSha256,
    this.fallbackReason,
  });

  int get bytesSaved {
    if (fullBytes <= 0 || downloadBytes <= 0 || downloadBytes >= fullBytes) return 0;
    return fullBytes - downloadBytes;
  }

  double get savingsRatio {
    if (fullBytes <= 0 || bytesSaved <= 0) return 0.0;
    return bytesSaved / fullBytes;
  }

  bool get isDifferential =>
      mode == UpdateDeliveryMode.differential || mode == UpdateDeliveryMode.differentialChain;
}

class UpdateManifest {
  final String currentVersion;
  final String latestVersion;
  final String minSupportedVersion;
  final String platform;
  final String arch;
  final String releaseNotes;
  final String releaseDate;
  final String downloadUrl;
  final int fileSize;
  final String? sha256;
  final bool isMandatory;
  final bool updateAvailable;
  final List<ReleaseNoteEntry> history;
  final DifferentialMetadata? differential;

  const UpdateManifest({
    required this.currentVersion,
    required this.latestVersion,
    this.minSupportedVersion = '0.1.0',
    this.platform = 'windows',
    this.arch = 'x64',
    this.releaseNotes = '',
    this.releaseDate = '',
    required this.downloadUrl,
    this.fileSize = 0,
    this.sha256,
    this.isMandatory = false,
    this.updateAvailable = false,
    this.history = const <ReleaseNoteEntry>[],
    this.differential,
  });

  bool get effectiveMandatory =>
      isMandatory ||
      compareSemanticVersions(currentVersion, minSupportedVersion) < 0;

  factory UpdateManifest.fromJson(Map<String, dynamic> json) {
    final String current = json['installedVersion']?.toString() ??
        json['currentVersion']?.toString() ??
        AppVersion.version;
    final String latest = json['latestVersion']?.toString() ?? AppVersion.version;
    final bool isAvailable = json['updateAvailable'] == true ||
        compareSemanticVersions(latest, AppVersion.version) > 0;

    final List<ReleaseNoteEntry> hist = (json['history'] as List<dynamic>?)
            ?.whereType<Map<String, dynamic>>()
            .map((Map<String, dynamic> h) => ReleaseNoteEntry.fromJson(h))
            .toList() ??
        <ReleaseNoteEntry>[];

    final DifferentialMetadata? diff = json['differential'] is Map<String, dynamic>
        ? DifferentialMetadata.fromJson(json['differential'] as Map<String, dynamic>)
        : null;

    return UpdateManifest(
      currentVersion: current,
      latestVersion: latest,
      minSupportedVersion: json['minSupportedVersion']?.toString() ?? '0.1.0',
      platform: json['platform']?.toString() ?? (Platform.isWindows ? 'windows' : 'android'),
      arch: json['arch']?.toString() ?? 'x64',
      releaseNotes: json['releaseNotes']?.toString() ?? '',
      releaseDate: json['releaseDate']?.toString() ?? '',
      downloadUrl: json['downloadUrl']?.toString() ?? '',
      fileSize: (json['fileSize'] as num?)?.toInt() ?? 0,
      sha256: json['sha256']?.toString(),
      isMandatory: json['isMandatory'] == true,
      updateAvailable: isAvailable,
      history: hist,
      differential: diff,
    );
  }
}

/// Plans optimal differential vs full-package download given available patches
/// (either direct or short multi-hop chain) and enforces a size efficiency threshold.
class PatchChainPlanner {
  PatchChainPlanner._();

  static const double defaultMaxPatchRatio = 0.85;
  static const int defaultMaxHops = 3;

  /// Selects the smallest valid path from [installedVersion] to [targetVersion]
  /// across [patches]. Returns an empty list if no path exists or if the total
  /// patch size exceeds `fullSize * maxRatio`.
  static List<PatchArtifact> findBestPatchChain({
    required String installedVersion,
    required String targetVersion,
    required List<PatchArtifact> patches,
    required int fullSize,
    double maxRatio = defaultMaxPatchRatio,
    int maxHops = defaultMaxHops,
  }) {
    if (compareSemanticVersions(installedVersion, targetVersion) >= 0) {
      return const <PatchArtifact>[];
    }

    final Map<String, List<PatchArtifact>> adj = <String, List<PatchArtifact>>{};
    for (final PatchArtifact p in patches) {
      if (p.url.isEmpty || p.size <= 0) continue;
      if (compareSemanticVersions(p.toVersion, p.fromVersion) <= 0) continue;
      if (compareSemanticVersions(p.toVersion, targetVersion) > 0) continue;
      adj.putIfAbsent(_norm(p.fromVersion), () => <PatchArtifact>[]).add(p);
    }

    final String start = _norm(installedVersion);
    final String goal = _norm(targetVersion);

    // Best (totalBytes, hops, path) per version node using bounded Dijkstra.
    final Map<String, ({int bytes, List<PatchArtifact> path})> best =
        <String, ({int bytes, List<PatchArtifact> path})>{
      start: (bytes: 0, path: const <PatchArtifact>[]),
    };
    final List<String> queue = <String>[start];

    while (queue.isNotEmpty) {
      queue.sort((String a, String b) => best[a]!.bytes.compareTo(best[b]!.bytes));
      final String curr = queue.removeAt(0);
      final ({int bytes, List<PatchArtifact> path}) currState = best[curr]!;
      if (curr == goal) {
        break;
      }
      if (currState.path.length >= maxHops) continue;

      for (final PatchArtifact edge in adj[curr] ?? const <PatchArtifact>[]) {
        final String next = _norm(edge.toVersion);
        final int nextBytes = currState.bytes + edge.size;
        if (fullSize > 0 && nextBytes >= (fullSize * maxRatio).floor()) {
          continue;
        }
        final ({int bytes, List<PatchArtifact> path})? prevBest = best[next];
        if (prevBest == null ||
            nextBytes < prevBest.bytes ||
            (nextBytes == prevBest.bytes && currState.path.length + 1 < prevBest.path.length)) {
          best[next] = (
            bytes: nextBytes,
            path: <PatchArtifact>[...currState.path, edge],
          );
          if (!queue.contains(next)) {
            queue.add(next);
          }
        }
      }
    }

    final ({int bytes, List<PatchArtifact> path})? goalState = best[goal];
    if (goalState == null || goalState.path.isEmpty) {
      return const <PatchArtifact>[];
    }
    if (fullSize > 0 && goalState.bytes >= (fullSize * maxRatio).floor()) {
      return const <PatchArtifact>[];
    }
    return goalState.path;
  }

  static String _norm(String v) =>
      v.replaceAll(RegExp(r'^(?:pc-|mobile-)?[vV]?'), '').split('+').first.trim();
}
