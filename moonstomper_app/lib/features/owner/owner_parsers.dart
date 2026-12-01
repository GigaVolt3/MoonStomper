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
}
