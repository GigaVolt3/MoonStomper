import '../../core/utils/formatters.dart';

class EventAdminParsers {
  EventAdminParsers._();

  static List<Map<String, dynamic>> rows(dynamic response, {String key = ''}) =>
      Formatters.rows(response, key: key);

  static String id(dynamic row, [String fallback = '']) =>
      text(row, 'id', fallback);

  static String userId(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return '';
    return (row['user_id'] ?? row['userId'] ?? row['id'] ?? '').toString();
  }

  static String text(dynamic row, String key, [String fallback = '—']) =>
      Formatters.text(row, key, fallback);

  static bool checkedIn(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return false;
    final dynamic value = row['check_in_time'] ?? row['checkedIn'];
    return value != null && value.toString().isNotEmpty && value != '0';
  }
}
