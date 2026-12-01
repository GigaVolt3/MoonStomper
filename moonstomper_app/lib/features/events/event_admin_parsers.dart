class EventAdminParsers {
  EventAdminParsers._();

  static List<Map<String, dynamic>> rows(dynamic response, {String key = ''}) {
    final dynamic source = key.isEmpty
        ? response
        : (response is Map<dynamic, dynamic> ? response[key] : null);
    if (source is! List<dynamic>) return <Map<String, dynamic>>[];
    return source
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> row) => Map<String, dynamic>.from(row))
        .toList();
  }

  static String id(dynamic row, [String fallback = '']) =>
      text(row, 'id', fallback);

  static String userId(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return '';
    return (row['user_id'] ?? row['userId'] ?? row['id'] ?? '').toString();
  }

  static String text(dynamic row, String key, [String fallback = '—']) {
    if (row is! Map<dynamic, dynamic>) return fallback;
    final dynamic value = row[key];
    return value == null || value.toString().isEmpty ? fallback : value.toString();
  }

  static bool checkedIn(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return false;
    final dynamic value = row['check_in_time'] ?? row['checkedIn'];
    return value != null && value.toString().isNotEmpty && value != '0';
  }
}
