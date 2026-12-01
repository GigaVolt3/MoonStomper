import '../../core/utils/formatters.dart';

class WikiAdminParsers {
  WikiAdminParsers._();

  static Map<String, dynamic> stats(dynamic response) =>
      Formatters.mapRow(response);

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
  }) =>
      Formatters.rows(response, key: key);

  static String text(dynamic row, String key, [String fallback = '']) =>
      Formatters.text(row, key, fallback);

  static double confidence(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return 0.9;
    final dynamic value = row['ai_confidence'] ?? row['confidence'];
    if (value is num) return value.toDouble();
    if (value is String) return double.tryParse(value) ?? 0.9;
    return 0.9;
  }
}
