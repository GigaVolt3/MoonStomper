class GuildAdminParsers {
  GuildAdminParsers._();


  static String awayMemberId(dynamic member) {
    if (member is! Map<dynamic, dynamic>) return '';
    return (member['userId'] ?? member['user_id'] ?? '').toString();
  }


  static String storedKeyHint(dynamic config) {
    if (config is! Map<dynamic, dynamic>) return '';
    if (config['groq_api_key_set'] != true) return '';
    return (config['groq_api_key_hint'] ?? 'hidden').toString();
  }
}
