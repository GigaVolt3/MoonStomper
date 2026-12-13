import 'dart:convert';
import 'dart:io';




class CacheDatabase {
  static CacheDatabase? _instance;
  static CacheDatabase get instance => _instance ??= CacheDatabase._();

  CacheDatabase._();

  File? _file;
  bool _initialized = false;
  final Map<String, dynamic> _store = <String, dynamic>{
    'messages': <String, dynamic>{},
    'wiki_pages': <String, dynamic>{},
    'comments': <String, dynamic>{},
    'metadata': <String, dynamic>{},
    'outbox': <String, dynamic>{},
    'preferences': <String, dynamic>{},
    'redeem_codes': <String, dynamic>{},
  };

  Future<void> init() async {
    if (_initialized) return;

    try {
      final Directory dir = _resolveCacheDirectory();
      if (!dir.existsSync()) {
        dir.createSync(recursive: true);
      }
      _file = File('${dir.path}${Platform.pathSeparator}moonstomper_cache_db.json');

      if (_file!.existsSync()) {
        final String raw = await _file!.readAsString();
        if (raw.isNotEmpty) {
          final dynamic parsed = jsonDecode(raw);
          if (parsed is Map<String, dynamic>) {
            for (final String key in _store.keys) {
              if (parsed[key] is Map<String, dynamic>) {
                _store[key] = Map<String, dynamic>.from(parsed[key] as Map);
              }
            }
          }
        }
      }
    } catch (_) {

    } finally {
      _initialized = true;
    }
  }

  Directory _resolveCacheDirectory() {
    if (Platform.isWindows) {
      final Directory? portableCache = _resolvePortableCacheDir();
      if (portableCache != null) return portableCache;
      final String? appData = Platform.environment['LOCALAPPDATA'] ?? Platform.environment['APPDATA'];
      if (appData != null && appData.isNotEmpty) {
        return Directory('$appData${Platform.pathSeparator}MoonStomperApp${Platform.pathSeparator}cache');
      }
    } else if (Platform.isAndroid || Platform.isLinux) {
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

  Future<void> _persist() async {
    if (_file == null) return;
    try {
      final String encoded = jsonEncode(_store);
      await _file!.writeAsString(encoded, flush: true);
    } catch (_) {}
  }



  List<Map<String, dynamic>> getCachedMessages(String channelId) {
    final dynamic list = _store['messages'][channelId];
    if (list is List) {
      return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return <Map<String, dynamic>>[];
  }

  Future<void> saveCachedMessages(String channelId, List<Map<String, dynamic>> messages, {int maxMessages = 200}) async {

    final List<Map<String, dynamic>> bounded = messages.length > maxMessages
        ? messages.sublist(messages.length - maxMessages)
        : messages;
    _store['messages'][channelId] = bounded;
    await _persist();
  }

  String? getLastMessageId(String channelId) {
    final List<Map<String, dynamic>> list = getCachedMessages(channelId);
    if (list.isEmpty) return null;
    return list.last['id']?.toString() ?? list.last['message_id']?.toString();
  }



  Map<String, dynamic>? getCachedWikiPage(String slug) {
    final dynamic page = _store['wiki_pages'][slug];
    if (page is Map) return Map<String, dynamic>.from(page);
    return null;
  }

  List<Map<String, dynamic>> getAllCachedWikiPages() {
    final Map<String, dynamic> pages = _store['wiki_pages'];
    return pages.values.map((p) => Map<String, dynamic>.from(p as Map)).toList();
  }

  Future<void> saveCachedWikiPage(String slug, Map<String, dynamic> data) async {
    _store['wiki_pages'][slug] = data;
    await _persist();
  }

  Future<void> removeCachedWikiPage(String slug) async {
    _store['wiki_pages'].remove(slug);
    await _persist();
  }



  List<Map<String, dynamic>> getCachedComments(String pageId) {
    final dynamic list = _store['comments'][pageId];
    if (list is List) {
      return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return <Map<String, dynamic>>[];
  }

  Future<void> saveCachedComments(String pageId, List<Map<String, dynamic>> comments) async {
    _store['comments'][pageId] = comments;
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



  int getCacheSizeBytes() {
    if (_file != null && _file!.existsSync()) {
      return _file!.lengthSync();
    }
    return utf8.encode(jsonEncode(_store)).length;
  }

  Future<void> clearMessageCache() async {
    _store['messages'].clear();
    await _persist();
  }

  Future<void> clearWikiCache() async {
    _store['wiki_pages'].clear();
    _store['comments'].clear();
    await _persist();
  }

  Future<void> clearAllCache() async {
    for (final String key in _store.keys) {
      if (key != 'preferences') {
        _store[key].clear();
      }
    }
    await _persist();
  }
}
