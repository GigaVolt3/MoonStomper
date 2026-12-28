import 'dart:async';
import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../../features/wiki/wiki_sync_parser.dart';
import 'cache_database.dart';




class SyncService {
  static SyncService? _instance;
  static SyncService get instance => _instance ??= SyncService._();

  SyncService._();

  final CacheDatabase _cache = CacheDatabase.instance;
  bool _isProcessingOutbox = false;
  Timer? _outboxTimer;

  void startOutboxWorker() {
    _outboxTimer?.cancel();
    _outboxTimer = Timer.periodic(const Duration(seconds: 10), (_) => processOutbox());
  }

  void stopOutboxWorker() {
    _outboxTimer?.cancel();
  }



  Future<List<Map<String, dynamic>>> syncMessages(String guildId, String channelId) async {
    await _cache.init();
    final List<Map<String, dynamic>> cached = _cache.getCachedMessages(channelId);
    final String? lastId = _cache.getLastMessageId(channelId);

    try {

      final String url = lastId != null
          ? ApiEndpoints.betaMessages(guildId, channelId, limit: 50, after: lastId)
          : ApiEndpoints.betaMessages(guildId, channelId, limit: 50);

      final dynamic res = await ApiClient.instance.get(url, useCache: false);
      if (res is List) {
        final List<Map<String, dynamic>> incoming = res
            .whereType<Map<String, dynamic>>()
            .toList();

        if (incoming.isEmpty) {
          return cached;
        }


        final Map<String, Map<String, dynamic>> mergedMap = <String, Map<String, dynamic>>{};
        for (final Map<String, dynamic> msg in cached) {
          final String id = msg['message_id']?.toString() ?? msg['id']?.toString() ?? '';
          if (id.isNotEmpty) mergedMap[id] = msg;
        }
        for (final Map<String, dynamic> msg in incoming) {
          final String id = msg['message_id']?.toString() ?? msg['id']?.toString() ?? '';
          if (id.isNotEmpty) mergedMap[id] = msg;
        }

        final List<Map<String, dynamic>> result = mergedMap.values.toList();
        result.sort((a, b) {
          final int tA = (a['created_at'] as num?)?.toInt() ?? 0;
          final int tB = (b['created_at'] as num?)?.toInt() ?? 0;
          return tA.compareTo(tB);
        });

        await _cache.saveCachedMessages(channelId, result);
        await _cache.setLastSyncTime('messages_$channelId', DateTime.now().millisecondsSinceEpoch);
        return result;
      }
    } catch (_) {

    }

    return cached;
  }



  Future<List<Map<String, dynamic>>> syncWikiPages({bool throwOnError = false}) async {
    await _cache.init();
    final List<Map<String, dynamic>> cached = _cache.getAllCachedWikiPages();

    try {


      final int since = _cache.getLastSyncTime('wiki_cursor');
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.wikiSync(since),
        useCache: false,
      );
      final List<Map<String, dynamic>> incoming = WikiSyncParser.pages(res);
      final Set<String>? listed = WikiSyncParser.listedSlugs(res);
      final List<String> gone = <String>[
        for (final Map<String, dynamic> page in cached)
          if (listed != null && !listed.contains(page['slug']?.toString()))
            page['slug']?.toString() ?? '',
      ];
      for (final String slug in gone) {
        await _cache.removeCachedWikiPage(slug);
      }
      if (incoming.isNotEmpty || gone.isNotEmpty || since == 0) {
        final List<Map<String, dynamic>> merged = WikiSyncParser.merge(
          cached,
          incoming,
          fullRefresh: since == 0,
          listed: listed,
        );
        for (final Map<String, dynamic> page in merged) {
          final String slug = page['slug']?.toString() ?? '';
          if (slug.isNotEmpty) {
            await _cache.saveCachedWikiPage(slug, page);
          }
        }
        final int cursor = WikiSyncParser.serverTime(res);
        await _cache.setLastSyncTime(
          'wiki_cursor',
          cursor > 0 ? cursor : DateTime.now().millisecondsSinceEpoch,
        );
        await _cache.setLastSyncTime(
          'wiki',
          DateTime.now().millisecondsSinceEpoch,
        );
        return merged;
      }
    } catch (_) {
      if (throwOnError) rethrow;
    }

    return cached;
  }



  Future<Map<String, dynamic>> sendMessage({
    required String guildId,
    required String channelId,
    required String content,
    String? replyTo,
  }) async {
    await _cache.init();
    final String clientId = 'cl_${DateTime.now().millisecondsSinceEpoch}_${DateTime.now().microsecondsSinceEpoch % 10000}';


    await _cache.queueOutgoingMessage(
      clientId: clientId,
      guildId: guildId,
      channelId: channelId,
      content: content,
      replyTo: replyTo,
    );

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.betaMessages(guildId, channelId),
        body: <String, dynamic>{
          'content': content,
          'reply_to': replyTo,
          'client_id': clientId,
        },
      );

      if (res is Map<String, dynamic>) {
        await _cache.updateOutboxStatus(clientId, 'sent');
        return res;
      }
    } catch (_) {
      await _cache.updateOutboxStatus(clientId, 'failed');
    }

    return <String, dynamic>{
      'client_id': clientId,
      'content': content,
      'status': 'queued_offline',
      'created_at': DateTime.now().millisecondsSinceEpoch,
    };
  }

  Future<void> processOutbox({bool throwOnError = false}) async {
    if (_isProcessingOutbox) return;
    _isProcessingOutbox = true;
    bool failed = false;

    try {
      await _cache.init();
      final List<Map<String, dynamic>> pending = _cache.getPendingOutboxMessages();

      for (final Map<String, dynamic> item in pending) {
        final String clientId = item['clientId']?.toString() ?? '';
        final String guildId = item['guildId']?.toString() ?? '';
        final String channelId = item['channelId']?.toString() ?? '';
        final String content = item['content']?.toString() ?? '';
        final String? replyTo = item['replyTo']?.toString();
        final int retryCount = (item['retryCount'] as num?)?.toInt() ?? 0;

        try {
          await _cache.updateOutboxStatus(clientId, 'sending');
          final dynamic res = await ApiClient.instance.post(
            ApiEndpoints.betaMessages(guildId, channelId),
            body: <String, dynamic>{
              'content': content,
              'reply_to': replyTo,
              'client_id': clientId,
            },
          );

          if (res is Map<String, dynamic>) {
            await _cache.updateOutboxStatus(clientId, 'sent');
          } else {
            failed = true;
            await _cache.updateOutboxStatus(clientId, 'failed', retryCount: retryCount + 1);
          }
        } catch (_) {
          failed = true;
          await _cache.updateOutboxStatus(clientId, 'failed', retryCount: retryCount + 1);
        }
      }
    } finally {
      _isProcessingOutbox = false;
    }
    if (failed && throwOnError) {
      throw Exception('Could not send queued messages. Check your connection and try again.');
    }
  }
}
