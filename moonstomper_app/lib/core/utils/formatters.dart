import 'package:intl/intl.dart';

class Formatters {
  Formatters._();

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
}
