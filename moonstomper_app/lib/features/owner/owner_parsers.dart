class OwnerParsers {
  OwnerParsers._();

  static Map<String, dynamic> map(dynamic response) =>
      response is Map<dynamic, dynamic>
          ? Map<String, dynamic>.from(response)
          : <String, dynamic>{};

  static List<Map<String, dynamic>> rows(
    dynamic response, {
    String key = '',
  }) {
    final dynamic source =
        key.isEmpty ? response : (response is Map<dynamic, dynamic> ? response[key] : null);
    if (source is! List<dynamic>) return <Map<String, dynamic>>[];
    return source
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> row) => Map<String, dynamic>.from(row))
        .toList();
  }

  static String text(dynamic row, String key, [String fallback = '—']) {
    if (row is! Map<dynamic, dynamic>) return fallback;
    final dynamic value = row[key];
    return value == null || value.toString().isEmpty ? fallback : value.toString();
  }
}
