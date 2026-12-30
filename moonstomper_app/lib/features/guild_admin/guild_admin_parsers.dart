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

  static const String _guildRequestPrefix = 'guild:';

  /// The user id of a request to be accepted into the guild, or null when the
  /// request is about joining the Discord server.
  static String? guildRequestUserId(String requestId) =>
      requestId.startsWith(_guildRequestPrefix)
          ? requestId.substring(_guildRequestPrefix.length)
          : null;

  /// Two kinds of request reach an admin: people who are not in the Discord
  /// server yet ([joinRequests]), and members of it who ask to be accepted
  /// into the guild ([memberships]). Both are answered in the same list.
  static List<Map<String, dynamic>> waitingRequests(
    dynamic joinRequests,
    dynamic memberships,
  ) {
    String firstText(List<dynamic> values) => values
        .map((dynamic v) => (v ?? '').toString().trim())
        .firstWhere((String v) => v.isNotEmpty, orElse: () => 'Unknown player');
    final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[];
    for (final dynamic r in joinRequests is List ? joinRequests : const <dynamic>[]) {
      if (r is! Map) continue;
      final dynamic who = r['requester'];
      rows.add(<String, dynamic>{
        ...Map<String, dynamic>.from(r),
        'name': firstText(<dynamic>[
          who is Map ? who['ign'] : null,
          who is Map ? who['username'] : null,
          r['username'],
          r['userId'],
        ]),
        'about': 'Wants to join the Discord server',
      });
    }
    for (final dynamic m in memberships is List ? memberships : const <dynamic>[]) {
      if (m is! Map || m['status'] != 'pending') continue;
      rows.add(<String, dynamic>{
        'id': '$_guildRequestPrefix${m['user_id']}',
        'userId': m['user_id'],
        'name': firstText(
            <dynamic>[m['ign_snapshot'], m['username'], m['user_id']]),
        'about': 'Wants to be accepted into the guild',
        'status': 'pending',
        'createdAt': m['requested_at'],
      });
    }
    return rows;
  }
}
