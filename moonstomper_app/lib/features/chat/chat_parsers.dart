class ChatParsers {
  ChatParsers._();



  static Map<String, String> translateLangs(dynamic response) {
    final Map<String, String> langs = <String, String>{};
    if (response is! Map<String, dynamic>) return langs;
    final dynamic raw = response['langs'];
    if (raw is Map<dynamic, dynamic>) {
      raw.forEach((dynamic code, dynamic label) {
        if (code != null) langs[code.toString()] = label?.toString() ?? code.toString();
      });
    } else if (raw is List<dynamic>) {
      for (final dynamic item in raw) {
        if (item is String && item.isNotEmpty) {
          langs[item] = item;
        } else if (item is Map<dynamic, dynamic>) {
          final String code = (item['code'] ?? item['id'] ?? '').toString();
          if (code.isNotEmpty) {
            langs[code] = (item['label'] ?? item['name'] ?? code).toString();
          }
        }
      }
    }
    return langs;
  }


  static List<Map<String, String>> mentionMembers(dynamic response) {
    final List<dynamic> rows = response is Map<String, dynamic>
        ? (response['members'] as List<dynamic>? ?? <dynamic>[])
        : (response is List<dynamic> ? response : <dynamic>[]);
    return rows.whereType<Map<dynamic, dynamic>>().map((Map<dynamic, dynamic> m) {
      return <String, String>{
        'id': (m['id'] ?? '').toString(),
        'username': (m['username'] ?? '').toString(),
        'displayName': (m['displayName'] ?? m['username'] ?? 'Member').toString(),
      };
    }).where((Map<String, String> m) => m['displayName']!.isNotEmpty).toList();
  }
}
