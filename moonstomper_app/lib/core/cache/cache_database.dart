import 'dart:convert';
import 'dart:io';

import '../storage/safe_json_file.dart';




class CacheDatabase {
  static CacheDatabase? _instance;
  static CacheDatabase get instance => _instance ??= CacheDatabase._();

  CacheDatabase._();

  SafeJsonFile? _file;
  bool _initialized = false;
  final Map<String, dynamic> _store = <String, dynamic>{
    'messages': <String, dynamic>{},
    'wiki_pages': <String, dynamic>{},
    'comments': <String, dynamic>{},
    'metadata': <String, dynamic>{},
    'outbox': <String, dynamic>{},
    'preferences': <String, dynamic>{},
    'redeem_codes': <String, dynamic>{},
    // When each channel, guide and comment list was last opened or changed.
    'last_used': <String, dynamic>{},
  };

  Future<void> init() async {
    if (_initialized) return;

    try {
      final Directory dir = await _resolveCacheDirectory();
      if (!dir.existsSync()) {
        dir.createSync(recursive: true);
      }
      final SafeJsonFile file = SafeJsonFile(
          File('${dir.path}${Platform.pathSeparator}moonstomper_cache_db.json'));
      final Map<String, dynamic>? saved = await file.read();
      if (saved != null) {
        for (final String key in _store.keys) {
          if (saved[key] is Map<String, dynamic>) {
            _store[key] = Map<String, dynamic>.from(saved[key] as Map);
          }
        }
      }
      _file = file;
    } catch (_) {

    } finally {
      _initialized = true;
    }
  }

  Future<Directory> _resolveCacheDirectory() async {
    if (isRunningInTest) {
      return Directory.systemTemp.createTempSync('moonstomper_cache_');
    }
    if (Platform.isAndroid) return androidDataDirectory('moonstomper_cache');
    if (Platform.isWindows) {
      final Directory? portableCache = _resolvePortableCacheDir();
      if (portableCache != null) return portableCache;
      final String? appData = Platform.environment['LOCALAPPDATA'] ?? Platform.environment['APPDATA'];
      if (appData != null && appData.isNotEmpty) {
        return Directory('$appData${Platform.pathSeparator}MoonStomperApp${Platform.pathSeparator}cache');
      }
    } else if (Platform.isLinux) {
      final String? home = Platform.environment['HOME'];
      if (home != null && home.isNotEmpty) {
        return Directory('$home${Platform.pathSeparator}.moonstomper_app${Platform.pathSeparator}cache');
      }
    }
    return Directory.systemTemp.createTempSync('moonstomper_cache_');
  }

  static Directory? _resolvePortableCacheDir() {
    try {
      final File exe = File(Platform.resolvedExecutable);
      final Directory exeDir = exe.parent;
      final Directory parentDir = exeDir.parent;
      final Directory candidateRoot =
          File('${parentDir.path}${Platform.pathSeparator}Update.exe').existsSync()
              ? parentDir
              : exeDir;
      final File portableMarker =
          File('${candidateRoot.path}${Platform.pathSeparator}.portable');
      final Directory portableData =
          Directory('${candidateRoot.path}${Platform.pathSeparator}portable_data');
      if (portableMarker.existsSync() && portableData.existsSync()) {
        return Directory('${portableData.path}${Platform.pathSeparator}cache');
      }
    } catch (_) {}
    return null;
  }

  Future<void> _persist() async => _file?.write(() => _store);

  void _touch(String kind, String id) =>
      _store['last_used']['$kind/$id'] = DateTime.now().millisecondsSinceEpoch;



  List<Map<String, dynamic>> getCachedMessages(String channelId) {
    final dynamic list = _store['messages'][channelId];
    if (list is List) {
      _touch('messages', channelId);
      return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return <Map<String, dynamic>>[];
  }

  Future<void> saveCachedMessages(String channelId, List<Map<String, dynamic>> messages, {int maxMessages = 200}) async {

    final List<Map<String, dynamic>> bounded = messages.length > maxMessages
        ? messages.sublist(messages.length - maxMessages)
        : messages;
    _store['messages'][channelId] = bounded;
    _touch('messages', channelId);
    await _persist();
  }

  String? getLastMessageId(String channelId) {
    final List<Map<String, dynamic>> list = getCachedMessages(channelId);
    if (list.isEmpty) return null;
    return list.last['id']?.toString() ?? list.last['message_id']?.toString();
  }



  Map<String, dynamic>? getCachedWikiPage(String slug) {
    final dynamic page = _store['wiki_pages'][slug];
    if (page is! Map) return null;
    _touch('wiki_pages', slug);
    return Map<String, dynamic>.from(page);
  }

  List<Map<String, dynamic>> getAllCachedWikiPages() {
    final Map<String, dynamic> pages = _store['wiki_pages'];
    return pages.values.map((p) => Map<String, dynamic>.from(p as Map)).toList();
  }

  Future<void> saveCachedWikiPage(String slug, Map<String, dynamic> data) async {
    _store['wiki_pages'][slug] = data;
    _touch('wiki_pages', slug);
    await _persist();
  }

  Future<void> removeCachedWikiPage(String slug) async {
    _store['wiki_pages'].remove(slug);
    await _persist();
  }



  List<Map<String, dynamic>> getCachedComments(String pageId) {
    final dynamic list = _store['comments'][pageId];
    if (list is List) {
      _touch('comments', pageId);
      return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return <Map<String, dynamic>>[];
  }

  Future<void> saveCachedComments(String pageId, List<Map<String, dynamic>> comments) async {
    _store['comments'][pageId] = comments;
    _touch('comments', pageId);
    await _persist();
  }



  List<Map<String, dynamic>> getPendingOutboxMessages() {
    final Map<String, dynamic> outbox = _store['outbox'];
    return outbox.values
        .map((m) => Map<String, dynamic>.from(m as Map))
        .where((m) => m['status'] == 'pending' || m['status'] == 'failed')
        .toList();
  }

  Future<void> queueOutgoingMessage({
    required String clientId,
    required String guildId,
    required String channelId,
    required String content,
    String? replyTo,
  }) async {
    _store['outbox'][clientId] = <String, dynamic>{
      'clientId': clientId,
      'guildId': guildId,
      'channelId': channelId,
      'content': content,
      'replyTo': replyTo,
      'status': 'pending',
      'createdAt': DateTime.now().millisecondsSinceEpoch,
      'retryCount': 0,
    };
    await _persist();
  }

  Future<void> updateOutboxStatus(String clientId, String status, {int? retryCount}) async {
    if (_store['outbox'].containsKey(clientId)) {
      _store['outbox'][clientId]['status'] = status;
      if (retryCount != null) {
        _store['outbox'][clientId]['retryCount'] = retryCount;
      }
      if (status == 'sent') {
        _store['outbox'].remove(clientId);
      }
      await _persist();
    }
  }



  int getLastSyncTime(String key) {
    final dynamic val = _store['metadata']['sync_$key'];
    return val is num ? val.toInt() : 0;
  }

  Future<void> setLastSyncTime(String key, int timestamp) async {
    _store['metadata']['sync_$key'] = timestamp;
    await _persist();
  }

  Map<String, dynamic>? getCachedCodesPayload(String scope) {
    final dynamic raw = _store['redeem_codes']['payload_$scope'];
    if (raw is Map) return Map<String, dynamic>.from(raw);
    return null;
  }

  Future<void> saveCachedCodesPayload(String scope, Map<String, dynamic> payload) async {
    _store['redeem_codes']['payload_$scope'] = payload;
    await _persist();
  }

  int getCodesLastVisit(String scope) {
    final dynamic val = _store['redeem_codes']['last_visit_$scope'];
    return val is num ? val.toInt() : 0;
  }

  Future<void> setCodesLastVisit(String scope, int timestamp) async {
    _store['redeem_codes']['last_visit_$scope'] = timestamp;
    await _persist();
  }

  List<Map<String, dynamic>> getPendingCodeActions(String scope) {
    final dynamic raw = _store['redeem_codes']['queue_$scope'];
    if (raw is List) {
      return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    return <Map<String, dynamic>>[];
  }

  Future<void> savePendingCodeActions(String scope, List<Map<String, dynamic>> actions) async {
    _store['redeem_codes']['queue_$scope'] = actions;
    await _persist();
  }



  /// Copies of what the server has. Everything else in here exists only on this
  /// device: unsent messages, code marks that still wait, and preferences.
  static const List<String> _copies = <String>['messages', 'wiki_pages', 'comments'];

  static int _bytes(Object? value) => utf8.encode(jsonEncode(value)).length;

  static int _size(Object? part) => part is Map && part.isEmpty ? 0 : _bytes(part);

  int get messageBytes => _size(_store['messages']);
  int get guideBytes => _size(_store['wiki_pages']) + _size(_store['comments']);
  int get codeBytes => _size(<String, dynamic>{
        for (final MapEntry<String, dynamic> e in (_store['redeem_codes'] as Map<String, dynamic>).entries)
          if (e.key.startsWith('payload_')) e.key: e.value,
      });

  /// Messages and code marks that the server does not have yet.
  int get unsentCount {
    int count = getPendingOutboxMessages().length;
    for (final MapEntry<String, dynamic> e
        in (_store['redeem_codes'] as Map<String, dynamic>).entries) {
      if (e.key.startsWith('queue_') && e.value is List) {
        count += (e.value as List<dynamic>).length;
      }
    }
    return count;
  }

  /// Removes copies that were not opened for [maxUnused], and then the least
  /// recently opened ones until the rest fits into [maxBytes].
  Future<void> trim({
    required int maxBytes,
    Duration maxUnused = const Duration(days: 30),
    DateTime? now,
  }) async {
    final int today = (now ?? DateTime.now()).millisecondsSinceEpoch;
    final Map<String, dynamic> lastUsed = _store['last_used'] as Map<String, dynamic>;
    final List<({String kind, String id, int used, int bytes})> entries =
        <({String kind, String id, int used, int bytes})>[];
    bool changed = false;
    for (final String kind in _copies) {
      for (final MapEntry<String, dynamic> e in (_store[kind] as Map<String, dynamic>).entries) {
        final dynamic used = lastUsed['$kind/${e.key}'];
        if (used is! int) {
          // From a version that did not write it down. Its time starts now.
          lastUsed['$kind/${e.key}'] = today;
          changed = true;
        }
        entries.add((
          kind: kind,
          id: e.key,
          used: used is int ? used : today,
          bytes: _bytes(e.key) + _bytes(e.value) + 2,
        ));
      }
    }
    entries.sort((a, b) => a.used.compareTo(b.used));
    int total = entries.fold(0, (int sum, e) => sum + e.bytes);
    bool guidesRemoved = false;
    for (final e in entries) {
      final bool tooOld = today - e.used > maxUnused.inMilliseconds;
      if (!tooOld && total <= maxBytes) break;
      (_store[e.kind] as Map<String, dynamic>).remove(e.id);
      lastUsed.remove('${e.kind}/${e.id}');
      total -= e.bytes;
      changed = true;
      if (e.kind == 'wiki_pages') guidesRemoved = true;
    }
    if (guidesRemoved) _forgetGuideSync();
    if (changed) await _persist();
  }

  /// Without this the next sync asks only for guides that changed since the
  /// last one, and the removed guides would never come back.
  void _forgetGuideSync() {
    _store['metadata'].remove('sync_wiki_cursor');
    _store['metadata'].remove('sync_wiki');
  }

  /// Removes every copy of what the server has. Unsent things stay.
  Future<void> clearCopies() async {
    for (final String kind in _copies) {
      _store[kind].clear();
    }
    _store['last_used'].clear();
    (_store['redeem_codes'] as Map<String, dynamic>)
        .removeWhere((String key, dynamic _) => key.startsWith('payload_'));
    _forgetGuideSync();
    await _persist();
  }

  /// For another account or a sign-out: nothing of the person may stay.
  Future<void> clearAllCache() async {
    for (final String key in _store.keys) {
      if (key != 'preferences') {
        _store[key].clear();
      }
    }
    await _persist();
  }
}
