import 'package:flutter/painting.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart' show InAppWebViewController;

import '../../features/wiki/wiki_offline_cache.dart';
import '../api/api_client.dart';
import '../storage/local_storage.dart';
import '../updates/update_service.dart';
import 'cache_database.dart';

/// What the app keeps on this device, in bytes.
class AppStorageUsage {
  final int messages;
  final int guides;
  final int codes;
  final int oldUpdates;

  /// Messages and code marks that the server does not have yet.
  final int unsent;

  const AppStorageUsage({
    this.messages = 0,
    this.guides = 0,
    this.codes = 0,
    this.oldUpdates = 0,
    this.unsent = 0,
  });

  int get total => messages + guides + codes + oldUpdates;
}

/// Decides what stays on this device.
///
/// Everything that is counted and removed here also exists on the server and
/// comes back when it is opened. Unsent messages, code marks that still wait,
/// drafts, waiting uploads and settings are never touched.
class AppStorage {
  static final AppStorage instance = AppStorage();

  static const int _mb = 1024 * 1024;
  static const String _limitKey = 'storage_limit_mb';
  static const List<int> limitChoices = <int>[10, 25, 50, 100];
  static const int defaultLimit = 25;

  final CacheDatabase _cache;
  final UpdateService _updates;

  AppStorage({CacheDatabase? cache, UpdateService? updates})
      : _cache = cache ?? CacheDatabase.instance,
        _updates = updates ?? UpdateService.instance;

  int get limitMb {
    final int? saved = LocalStorage.instance.getInt(_limitKey);
    return limitChoices.contains(saved) ? saved! : defaultLimit;
  }

  Future<void> setLimitMb(int value) async {
    await LocalStorage.instance.setInt(_limitKey, value);
    await cleanUp();
  }

  Future<AppStorageUsage> measure() async {
    await _cache.init();
    return AppStorageUsage(
      messages: _cache.messageBytes,
      guides: _cache.guideBytes + WikiOfflineCache.bytes,
      codes: _cache.codeBytes,
      oldUpdates: await _updates.oldUpdateFilesBytes(),
      unsent: _cache.unsentCount,
    );
  }

  /// Runs by itself after each start, and when the limit changes.
  Future<void> cleanUp({DateTime? now}) async {
    await _cache.init();
    await _updates.removeOldUpdateFiles();
    await WikiOfflineCache.removeExpired(now: now);
    final int others = WikiOfflineCache.bytes + _cache.codeBytes;
    final int room = limitMb * _mb - others;
    await _cache.trim(maxBytes: room < 0 ? 0 : room, now: now);
  }

  /// The button: removes every copy at once.
  Future<void> clear() async {
    await _cache.init();
    await _updates.removeOldUpdateFiles();
    await WikiOfflineCache.clear();
    await _cache.clearCopies();
    ApiClient.instance.clearCache();
    try {
      // Pages and pictures of the game calculator, not the sign-in for it.
      // Windows has no such call. There every app update replaces the folder.
      await InAppWebViewController.clearAllCache();
    } catch (_) {}
    PaintingBinding.instance.imageCache.clear();
  }
}
