class WikiAdminParsers {
  WikiAdminParsers._();

  static Map<String, dynamic> stats(dynamic response) =>
      response is Map<dynamic, dynamic>
          ? Map<String, dynamic>.from(response)
          : <String, dynamic>{};

  static int stat(dynamic stats, String key) {
    if (stats is! Map<dynamic, dynamic>) return 0;
    final dynamic value = stats[key];
    if (value is num) return value.toInt();
    if (value is String) return int.tryParse(value) ?? 0;
    return 0;
  }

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

  static String text(dynamic row, String key, [String fallback = '']) {
    if (row is! Map<dynamic, dynamic>) return fallback;
    final dynamic value = row[key];
    return value == null || value.toString().isEmpty ? fallback : value.toString();
  }

  static double confidence(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return 0.9;
    final dynamic value = row['ai_confidence'] ?? row['confidence'];
    if (value is num) return value.toDouble();
    if (value is String) return double.tryParse(value) ?? 0.9;
    return 0.9;
  }
}
