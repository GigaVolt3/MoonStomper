import '../notifications/date_sort.dart';

class OwnerToolsParsers {
  OwnerToolsParsers._();

  static List<String> columns(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <String>[];
    final dynamic raw = response['columns'];
    if (raw is! List<dynamic>) return <String>[];
    return raw.map((dynamic c) => c.toString()).toList();
  }

  static List<Map<String, dynamic>> rows(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <Map<String, dynamic>>[];
    final dynamic raw = response['rows'];
    if (raw is! List<dynamic>) return <Map<String, dynamic>>[];
    return raw
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> r) => Map<String, dynamic>.from(r))
        .toList();
  }

  static int page(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return 1;
    final dynamic value = response['page'];
    return value is num ? value.toInt() : 1;
  }

  static int totalPages(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return 1;
    final dynamic value = response['totalPages'];
    return value is num && value > 0 ? value.toInt() : 1;
  }


  static List<String> nodeIds(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <String>[];
    final dynamic raw = response['nodes'];
    if (raw is List<dynamic>) {
      return raw
          .map((dynamic n) => n is Map<dynamic, dynamic>
              ? (n['id'] ?? n['name'] ?? '').toString()
              : n.toString())
          .where((String id) => id.isNotEmpty)
          .toList();
    }
    if (raw is Map<dynamic, dynamic>) {
      return raw.keys.map((dynamic k) => k.toString()).toList();
    }
    return <String>[];
  }

  static List<String> logLines(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <String>[];
    final dynamic raw = response['logs'];
    if (raw is! List<dynamic>) return <String>[];
    final List<Map<dynamic, dynamic>> sorted = sortByDateDesc<
        Map<dynamic, dynamic>>(
      raw.whereType<Map<dynamic, dynamic>>(),
      date: (Map<dynamic, dynamic> l) => l['timestamp'],
      id: (Map<dynamic, dynamic> l) => l['id'],
    );
    return sorted.map((Map<dynamic, dynamic> l) {
      final String message = (l['message'] ?? '').toString();
      final String time = (l['timestamp'] ?? '').toString();
      final String shortTime =
          time.length >= 19 ? time.substring(11, 19) : '';
      return shortTime.isEmpty ? message : '$shortTime $message';
    }).toList();
  }
}
