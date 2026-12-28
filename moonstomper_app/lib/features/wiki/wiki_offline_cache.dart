import 'dart:convert';

import '../../core/storage/local_storage.dart';

/// W8: persistent wiki pages and articles so an offline relaunch shows the
/// real cached guide instead of starter placeholder pages.
///
/// The snapshot is capped (LRU by save time), expires after seven days and is
/// stored in the existing LocalStorage file. Publish/Submit stay disabled
/// while offline; drafts remain local until the connection returns.
class WikiOfflineSnapshot {
  const WikiOfflineSnapshot({
    required this.pages,
    required this.cursor,
    required this.savedAt,
  });

  final List<Map<String, dynamic>> pages;
  final int cursor;
  final DateTime savedAt;
}

class WikiOfflineCache {
  WikiOfflineCache._();

  static const String snapshotKey = 'wiki_offline_snapshot_v1';
  static const String articlesKey = 'wiki_offline_articles_v1';
  static const int maxPages = 300;
  static const int maxArticles = 40;
  static const Duration maxAge = Duration(days: 7);

  /// Accepts `/api/wiki/pages` (a bare list) and `/api/wiki/sync`
  /// (`{ pages: [...] }`) shapes.
  static List<Map<String, dynamic>> normalizePages(dynamic response) {
    final dynamic rows = response is List<dynamic>
        ? response
        : (response is Map<dynamic, dynamic> ? response['pages'] : null);
    if (rows is! List<dynamic>) return <Map<String, dynamic>>[];
    return rows
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> page) => Map<String, dynamic>.from(page))
        .toList();
  }

  static WikiOfflineSnapshot? loadSnapshot({DateTime? now}) {
    return decodeSnapshot(
      LocalStorage.instance.getString(snapshotKey),
      now: now,
    );
  }

  static WikiOfflineSnapshot? decodeSnapshot(
    String? raw, {
    DateTime? now,
  }) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final dynamic parsed = jsonDecode(raw);
      if (parsed is! Map<String, dynamic>) return null;
      final int savedAtMs = (parsed['saved_at'] as num?)?.toInt() ?? 0;
      if (savedAtMs <= 0) return null;
      final DateTime savedAt =
          DateTime.fromMillisecondsSinceEpoch(savedAtMs);
      if ((now ?? DateTime.now()).difference(savedAt) > maxAge) return null;
      final List<Map<String, dynamic>> pages =
          normalizePages(parsed).take(maxPages).toList(growable: false);
      if (pages.isEmpty) return null;
      return WikiOfflineSnapshot(
        pages: pages,
        cursor: (parsed['cursor'] as num?)?.toInt() ?? 0,
        savedAt: savedAt,
      );
    } catch (_) {
      return null;
    }
  }

  static Future<void> saveSnapshot({
    required List<Map<String, dynamic>> pages,
    required int cursor,
    DateTime? savedAt,
  }) async {
    final List<Map<String, dynamic>> capped =
        pages.take(maxPages).toList(growable: false);
    if (capped.isEmpty) return;
    final Map<String, dynamic> payload = <String, dynamic>{
      'saved_at': (savedAt ?? DateTime.now()).millisecondsSinceEpoch,
      'cursor': cursor,
      'pages': capped,
    };
    await LocalStorage.instance.setString(snapshotKey, jsonEncode(payload));
  }

  static Map<String, dynamic>? loadArticle(
    String slug, {
    DateTime? now,
  }) {
    final Map<String, dynamic> articles = _readArticles();
    final dynamic entry = articles[slug];
    if (entry is! Map) return null;
    final int savedAtMs = (entry['saved_at'] as num?)?.toInt() ?? 0;
    if (savedAtMs <= 0) return null;
    final DateTime savedAt = DateTime.fromMillisecondsSinceEpoch(savedAtMs);
    if ((now ?? DateTime.now()).difference(savedAt) > maxAge) return null;
    final dynamic page = entry['page'];
    if (page is! Map) return null;
    return Map<String, dynamic>.from(page);
  }

  static Future<void> saveArticle(
    String slug,
    Map<String, dynamic> page, {
    DateTime? savedAt,
  }) async {
    if (slug.isEmpty) return;
    final Map<String, dynamic> articles = _readArticles();
    articles[slug] = <String, dynamic>{
      'saved_at': (savedAt ?? DateTime.now()).millisecondsSinceEpoch,
      'page': page,
    };
    final List<MapEntry<String, Map<String, dynamic>>> sorted = articles.entries
        .where((MapEntry<String, dynamic> entry) => entry.value is Map)
        .map((MapEntry<String, dynamic> entry) => MapEntry<String, Map<String, dynamic>>(
            entry.key, Map<String, dynamic>.from(entry.value as Map)))
        .toList()
      ..sort((MapEntry<String, Map<String, dynamic>> a,
              MapEntry<String, Map<String, dynamic>> b) =>
          ((b.value['saved_at'] as num?)?.toInt() ?? 0)
              .compareTo((a.value['saved_at'] as num?)?.toInt() ?? 0));
    final Map<String, dynamic> trimmed = <String, dynamic>{};
    for (final MapEntry<String, Map<String, dynamic>> entry
        in sorted.take(maxArticles)) {
      trimmed[entry.key] = entry.value;
    }
    await LocalStorage.instance.setString(articlesKey, jsonEncode(trimmed));
  }

  /// Size of the guides kept here, in bytes.
  static int get bytes => <String>[snapshotKey, articlesKey].fold(
      0,
      (int sum, String key) =>
          sum + utf8.encode(LocalStorage.instance.getString(key) ?? '').length);

  /// Guides older than [maxAge] are not shown any more, so they need no room.
  static Future<void> removeExpired({DateTime? now}) async {
    if (LocalStorage.instance.getString(snapshotKey) != null &&
        loadSnapshot(now: now) == null) {
      await LocalStorage.instance.remove(snapshotKey);
    }
    final Map<String, dynamic> articles = _readArticles();
    final int before = articles.length;
    for (final String slug in articles.keys.toList()) {
      if (loadArticle(slug, now: now) == null) articles.remove(slug);
    }
    if (articles.length != before) {
      await LocalStorage.instance.setString(articlesKey, jsonEncode(articles));
    }
  }

  static Future<void> clear() async {
    await LocalStorage.instance.remove(snapshotKey);
    await LocalStorage.instance.remove(articlesKey);
  }

  static String formatSavedTime(DateTime? savedAt) {
    if (savedAt == null) return '';
    final String hh = savedAt.hour.toString().padLeft(2, '0');
    final String mm = savedAt.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }

  static Map<String, dynamic> _readArticles() {
    final String? raw = LocalStorage.instance.getString(articlesKey);
    if (raw == null || raw.isEmpty) return <String, dynamic>{};
    try {
      final dynamic parsed = jsonDecode(raw);
      return parsed is Map<String, dynamic>
          ? Map<String, dynamic>.from(parsed)
          : <String, dynamic>{};
    } catch (_) {
      return <String, dynamic>{};
    }
  }
}
