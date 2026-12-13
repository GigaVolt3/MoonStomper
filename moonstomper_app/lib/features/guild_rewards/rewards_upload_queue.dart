import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:path_provider/path_provider.dart';

import '../../core/storage/local_storage.dart';

/// A report id saved the moment the server accepts a screenshot, so the
/// checking/result state can be restored after leaving the screen (G9).
class PendingReport {
  const PendingReport({
    required this.guildId,
    required this.reportId,
    required this.savedAt,
  });

  final String guildId;
  final String reportId;
  final DateTime savedAt;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'guildId': guildId,
        'reportId': reportId,
        'savedAt': savedAt.millisecondsSinceEpoch,
      };

  static PendingReport? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    final guildId = '${raw['guildId'] ?? ''}'.trim();
    final reportId = '${raw['reportId'] ?? ''}'.trim();
    final savedAt = (raw['savedAt'] as num?)?.toInt();
    if (guildId.isEmpty || reportId.isEmpty || savedAt == null) return null;
    return PendingReport(
      guildId: guildId,
      reportId: reportId,
      savedAt: DateTime.fromMillisecondsSinceEpoch(savedAt),
    );
  }
}

/// A picked screenshot waiting for the connection to come back (G11).
class QueuedUpload {
  const QueuedUpload({
    required this.id,
    required this.guildId,
    required this.filename,
    required this.bytes,
    required this.addedAt,
  });

  final String id;
  final String guildId;
  final String filename;
  final List<int> bytes;
  final DateTime addedAt;
}

class PendingDraft {
  const PendingDraft({required this.filename, required this.bytes});

  final String filename;
  final List<int> bytes;
}

/// Local persistence for the rewards upload flow.
///
/// The report id is tiny and lives in [LocalStorage]. Screenshot bytes live as
/// files under the app-support directory (path_provider), one draft plus one
/// file per queued upload. Every method degrades to a no-op when the disk is
/// unavailable, so an upload never fails because persistence did.
class RewardsUploadQueue {
  static RewardsUploadQueue? _instance;
  static RewardsUploadQueue get instance => _instance ??= RewardsUploadQueue._();

  RewardsUploadQueue._();

  static const String _pendingKey = 'gr_pending_report_v1';
  static const String _folder = 'rewards_upload_queue';
  static const Duration maxAge = Duration(days: 8);

  /// Test hook: point persistence at a temporary directory.
  static Future<Directory> Function()? debugDirectoryOverride;

  Future<Directory?> _dir() async {
    try {
      final base = await (debugDirectoryOverride?.call() ??
          getApplicationSupportDirectory());
      final dir = Directory('${base.path}${Platform.pathSeparator}$_folder');
      if (!await dir.exists()) await dir.create(recursive: true);
      return dir;
    } catch (_) {
      return null;
    }
  }

  String _path(Directory dir, String name) =>
      '${dir.path}${Platform.pathSeparator}$name';

  // -------------------------------------------------------------------------
  // Pending report id
  // -------------------------------------------------------------------------

  Future<void> savePendingReport({
    required String guildId,
    required String reportId,
  }) async {
    if (guildId.isEmpty || reportId.isEmpty) return;
    final entry = PendingReport(
      guildId: guildId,
      reportId: reportId,
      savedAt: DateTime.now(),
    );
    try {
      await LocalStorage.instance.setString(_pendingKey, jsonEncode(entry.toJson()));
    } catch (_) {}
  }

  PendingReport? readPendingReport(String guildId) {
    try {
      final raw = LocalStorage.instance.getString(_pendingKey);
      if (raw == null || raw.isEmpty) return null;
      final entry = PendingReport.fromJson(jsonDecode(raw));
      if (entry == null) return null;
      if (entry.guildId != guildId) return null;
      if (DateTime.now().difference(entry.savedAt) > maxAge) {
        unawaited(clearPendingReport());
        return null;
      }
      return entry;
    } catch (_) {
      return null;
    }
  }

  Future<void> clearPendingReport() async {
    try {
      await LocalStorage.instance.remove(_pendingKey);
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // Draft (picked, not sent)
  // -------------------------------------------------------------------------

  Future<void> saveDraft({
    required String guildId,
    required List<int> bytes,
    required String filename,
  }) async {
    if (guildId.isEmpty || bytes.isEmpty) return;
    final dir = await _dir();
    if (dir == null) return;
    try {
      await File(_path(dir, 'draft.bin')).writeAsBytes(bytes, flush: true);
      await File(_path(dir, 'draft.json')).writeAsString(
        jsonEncode(<String, dynamic>{
          'guildId': guildId,
          'filename': filename,
          'addedAt': DateTime.now().millisecondsSinceEpoch,
        }),
        flush: true,
      );
    } catch (_) {}
  }

  Future<PendingDraft?> readDraft(String guildId) async {
    final dir = await _dir();
    if (dir == null) return null;
    try {
      final metaFile = File(_path(dir, 'draft.json'));
      final dataFile = File(_path(dir, 'draft.bin'));
      if (!await metaFile.exists() || !await dataFile.exists()) return null;
      final meta = jsonDecode(await metaFile.readAsString());
      if (meta is! Map || '${meta['guildId'] ?? ''}' != guildId) return null;
      final bytes = await dataFile.readAsBytes();
      if (bytes.isEmpty) return null;
      return PendingDraft(
        filename: '${meta['filename'] ?? 'screenshot.png'}',
        bytes: bytes,
      );
    } catch (_) {
      return null;
    }
  }

  Future<void> deleteDraft() async {
    final dir = await _dir();
    if (dir == null) return;
    for (final name in const <String>['draft.bin', 'draft.json']) {
      try {
        final f = File(_path(dir, name));
        if (await f.exists()) await f.delete();
      } catch (_) {}
    }
  }

  // -------------------------------------------------------------------------
  // Offline queue
  // -------------------------------------------------------------------------

  Future<QueuedUpload?> enqueue({
    required String guildId,
    required List<int> bytes,
    required String filename,
  }) async {
    if (guildId.isEmpty || bytes.isEmpty) return null;
    final dir = await _dir();
    if (dir == null) return null;
    final id = 'q_${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(1 << 20)}';
    try {
      await File(_path(dir, '$id.bin')).writeAsBytes(bytes, flush: true);
      await File(_path(dir, '$id.json')).writeAsString(
        jsonEncode(<String, dynamic>{
          'id': id,
          'guildId': guildId,
          'filename': filename,
          'addedAt': DateTime.now().millisecondsSinceEpoch,
        }),
        flush: true,
      );
      return QueuedUpload(
        id: id,
        guildId: guildId,
        filename: filename,
        bytes: bytes,
        addedAt: DateTime.now(),
      );
    } catch (_) {
      return null;
    }
  }

  Future<List<QueuedUpload>> listQueued(String guildId) async {
    final dir = await _dir();
    if (dir == null) return <QueuedUpload>[];
    final out = <QueuedUpload>[];
    try {
      await for (final entity in dir.list()) {
        if (entity is! File || !entity.path.endsWith('.json')) continue;
        if (entity.path.endsWith('draft.json')) continue;
        try {
          final meta = jsonDecode(await entity.readAsString());
          if (meta is! Map || '${meta['guildId'] ?? ''}' != guildId) continue;
          final id = '${meta['id'] ?? ''}';
          if (id.isEmpty) continue;
          final dataFile = File(_path(dir, '$id.bin'));
          if (!await dataFile.exists()) continue;
          final bytes = await dataFile.readAsBytes();
          if (bytes.isEmpty) continue;
          out.add(QueuedUpload(
            id: id,
            guildId: guildId,
            filename: '${meta['filename'] ?? 'screenshot.png'}',
            bytes: bytes,
            addedAt: DateTime.fromMillisecondsSinceEpoch(
              (meta['addedAt'] as num?)?.toInt() ?? 0,
            ),
          ));
        } catch (_) {}
      }
    } catch (_) {
      return <QueuedUpload>[];
    }
    out.sort((a, b) => a.addedAt.compareTo(b.addedAt));
    return out;
  }

  Future<void> removeQueued(String id) async {
    if (id.isEmpty) return;
    final dir = await _dir();
    if (dir == null) return;
    for (final ext in const <String>['bin', 'json']) {
      try {
        final f = File(_path(dir, '$id.$ext'));
        if (await f.exists()) await f.delete();
      } catch (_) {}
    }
  }
}
