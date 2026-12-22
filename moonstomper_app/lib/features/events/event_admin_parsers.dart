import '../../core/utils/formatters.dart';
import 'date_sort.dart';

class EventAdminParsers {
  EventAdminParsers._();

  static DateTime? _eventDate(Map<String, dynamic> row) => parseSortDate(
        row['start_time'] ??
            row['startTime'] ??
            row['timestamp'] ??
            row['created_at'] ??
            row['createdAt'],
      );

  static bool _isPastEvent(Map<String, dynamic> row, DateTime now) {
    final String status = text(row, 'status', '').toLowerCase();
    if (status == 'completed' ||
        status == 'cancelled' ||
        status == 'deleted' ||
        status == 'ended') {
      return true;
    }
    if (status == 'paused') return false;
    final DateTime? date = _eventDate(row);
    return date != null && date.isBefore(now);
  }

  /// Manage > Events list: upcoming first (soonest first), then past events
  /// (newest first), with id tie-break.
  static List<Map<String, dynamic>> sortedEvents(
    List<Map<String, dynamic>> rows, {
    DateTime? now,
  }) {
    final DateTime reference = now ?? DateTime.now();
    final List<Map<String, dynamic>> result =
        List<Map<String, dynamic>>.from(rows);
    sortMixedByDate<Map<String, dynamic>>(
      result,
      dateOf: _eventDate,
      isPast: (Map<String, dynamic> row) => _isPastEvent(row, reference),
      idOf: (Map<String, dynamic> row) => id(row),
    );
    return result;
  }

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

  /// Inline validation error for a template name, or null when valid.
  static String? templateNameError(String name) =>
      name.trim().isEmpty ? 'Template name is required.' : null;

  static bool checkedIn(dynamic row) {
    if (row is! Map<dynamic, dynamic>) return false;
    final dynamic value = row['check_in_time'] ?? row['checkedIn'];
    return value != null && value.toString().isNotEmpty && value != '0';
  }
}
