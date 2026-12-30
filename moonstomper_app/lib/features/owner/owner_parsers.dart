import '../../core/utils/formatters.dart';

class OwnerParsers {
  OwnerParsers._();

  static Map<String, dynamic> map(dynamic response) =>
      Formatters.mapRow(response);

  static List<Map<String, dynamic>> rows(
    dynamic response, {
    String key = '',
  }) =>
      Formatters.rows(response, key: key);

  static String text(dynamic row, String key, [String fallback = '—']) =>
      Formatters.text(row, key, fallback);

  /// The files a bulk delete kept, because something still uses them.
  static List<String> keptFileIds(dynamic response) {
    final dynamic kept = response is Map ? response['skippedReferenced'] : null;
    if (kept is! List) return const <String>[];
    return kept
        .map((dynamic item) => '${item is Map ? item['id'] : item}')
        .toList();
  }

  /// One database of the sync status answer, for example `memory`.
  static Map<String, dynamic> syncOf(
      Map<String, dynamic> syncStatus, String name) {
    final dynamic turso = syncStatus['turso'];
    final dynamic entry = turso is Map ? turso[name] : null;
    return entry is Map ? Map<String, dynamic>.from(entry) : <String, dynamic>{};
  }

  /// Failed commands of the last days, from the daily history.
  static int recentFailures(Map<String, dynamic> analytics) {
    final dynamic history = analytics['failuresHistory'];
    if (history is! List) return 0;
    int total = 0;
    for (final dynamic day in history) {
      if (day is Map && day['fails'] is num) total += (day['fails'] as num).toInt();
    }
    return total;
  }
}
