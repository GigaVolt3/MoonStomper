class NotificationParsers {
  NotificationParsers._();

  static int unreadCount(dynamic response) {
    if (response is Map<dynamic, dynamic>) {
      dynamic value = response['unread'] ?? response['unreadCount'];
      if (value is Map) value = value['total'];
      if (value is num) return value.toInt();
      if (value is String) return int.tryParse(value) ?? 0;
    }
    return 0;
  }

  static List<Map<String, String>> channelRows(
    dynamic response,
    String key, {
    String levelKey = 'level',
  }) {
    if (response is! Map<dynamic, dynamic>) return <Map<String, String>>[];
    final dynamic rows = response[key];
    if (rows is! List<dynamic>) return <Map<String, String>>[];
    return rows.whereType<Map<dynamic, dynamic>>().map((Map<dynamic, dynamic> row) {
      return <String, String>{
        'guildId': (row['guildId'] ?? row['guild_id'] ?? '').toString(),
        'channelId': (row['channelId'] ?? row['channel_id'] ?? '').toString(),
        levelKey: (row[levelKey] ?? '').toString(),
      };
    }).toList();
  }

  static Map<String, dynamic> diagnostics(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <String, dynamic>{};
    final dynamic tokens = response['tokens'];
    return <String, dynamic>{
      'fcmConfigured': response['fcmConfigured'] == true,
      'tokenCount': response['tokenCount'] is num
          ? (response['tokenCount'] as num).toInt()
          : (tokens is List<dynamic> ? tokens.length : 0),
      'tokens': tokens is List<dynamic> ? tokens : <dynamic>[],
    };
  }
}
