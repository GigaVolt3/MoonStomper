import 'package:intl/intl.dart';

class Formatters {
  Formatters._();

  /// Server values such as `in_progress` or `TRUSTED_EDITOR` as plain words.
  static String sentence(String value) {
    final String s = value.replaceAll('_', ' ').trim();
    if (s.isEmpty) return s;
    final String rest = s == s.toUpperCase() ? s.substring(1).toLowerCase() : s.substring(1);
    return s[0].toUpperCase() + rest;
  }

  static String timeAgo(DateTime? dateTime) {
    if (dateTime == null) return '—';
    final Duration diff = DateTime.now().difference(dateTime);
    if (diff.inSeconds < 45) return 'just now';
    if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
    if (diff.inHours < 24) return '${diff.inHours}h ago';
    if (diff.inDays < 30) return '${diff.inDays}d ago';
    return DateFormat('MMM d, y').format(dateTime);
  }

  static String formatBytes(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1048576) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    if (bytes < 1073741824) return '${(bytes / 1048576).toStringAsFixed(1)} MB';
    return '${(bytes / 1073741824).toStringAsFixed(2)} GB';
  }

  static String formatUptime(int seconds) {
    final int hours = seconds ~/ 3600;
    final int minutes = (seconds % 3600) ~/ 60;
    return '${hours}h ${minutes}m';
  }

  static String formatEventDate(DateTime? dateTime) {
    if (dateTime == null) return 'TBD';
    return DateFormat('EEE, MMM d, y • h:mm a').format(dateTime.toLocal());
  }

  static String formatShortNumber(int number) {
    return NumberFormat.compact().format(number);
  }

  static Map<String, dynamic> mapRow(dynamic response) =>
      response is Map<dynamic, dynamic>
          ? Map<String, dynamic>.from(response)
          : <String, dynamic>{};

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

  static String text(dynamic row, String key, [String fallback = '—']) {
    if (row is! Map<dynamic, dynamic>) return fallback;
    final dynamic value = row[key];
    return value == null || value.toString().isEmpty ? fallback : value.toString();
  }
}
