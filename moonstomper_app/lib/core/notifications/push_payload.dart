import 'dart:convert';

/// Normalized view of a push payload from any source:
///
/// - FCM `data` map: flat string keys plus a `payload` key holding the JSON
///   string of the server notification row (see `pushDeliver` in
///   notificationEngine.js).
/// - Server rows arrive in two shapes: the chat fan-out uses camelCase
///   (`guildId`, `channelId`, `deepLink: {view, guildId, ...}`), while
///   `dispatchNotification` rows are raw snake_case DB rows with a
///   `data_json` string. Both are handled here.
class PushPayload {
  const PushPayload({
    required this.notificationId,
    required this.title,
    required this.body,
    required this.category,
    required this.subType,
    required this.priority,
    this.guildId,
    this.channelId,
    this.messageId,
    this.eventId,
    this.pageSlug,
    this.conversationId,
  });

  final String notificationId;
  final String title;
  final String body;
  final String category;
  final String subType;
  final String priority;
  final String? guildId;
  final String? channelId;
  final String? messageId;
  final String? eventId;
  final String? pageSlug;
  final String? conversationId;

  bool get isUrgent => priority == 'urgent' || priority == 'critical';

  /// Payload handed to the tap router (keys match main.dart routing).
  Map<String, dynamic> toTapPayload() {
    return <String, dynamic>{
      'notificationId': notificationId,
      'title': title,
      'message': body,
      'category': category,
      'subType': subType,
      'priority': priority,
      if (guildId != null && guildId!.isNotEmpty) 'guildId': guildId,
      if (channelId != null && channelId!.isNotEmpty) 'channelId': channelId,
      if (messageId != null && messageId!.isNotEmpty) 'messageId': messageId,
      if (eventId != null && eventId!.isNotEmpty) 'eventId': eventId,
      if (pageSlug != null && pageSlug!.isNotEmpty) 'pageSlug': pageSlug,
      if (conversationId != null && conversationId!.isNotEmpty)
        'conversationId': conversationId,
    };
  }
}

String? _str(dynamic value) {
  if (value == null) return null;
  final String s = value.toString();
  return s.isEmpty || s == 'null' ? null : s;
}

Map<String, dynamic> _asMap(dynamic value) {
  if (value is Map) {
    return value.map((dynamic k, dynamic v) => MapEntry<String, dynamic>(k.toString(), v));
  }
  if (value is String && value.isNotEmpty) {
    try {
      final dynamic decoded = jsonDecode(value);
      if (decoded is Map) {
        return decoded.map((dynamic k, dynamic v) => MapEntry<String, dynamic>(k.toString(), v));
      }
    } catch (_) {}
  }
  return <String, dynamic>{};
}

/// Parses FCM `data` (all values strings) into a [PushPayload]. The nested
/// `payload` JSON wins for title/body; flat non-empty keys win for ids.
PushPayload parsePushData(
  Map<String, dynamic> data, {
  String? notificationTitle,
  String? notificationBody,
}) {
  final Map<String, dynamic> nested = _asMap(data['payload']);
  final Map<String, dynamic> deepLink = _asMap(nested['deepLink'] ?? data['deepLink']);
  final Map<String, dynamic> dataJson = _asMap(nested['data_json']);
  final Map<String, dynamic> dataJsonDeepLink = _asMap(dataJson['deepLink']);
  final Map<String, dynamic> guildObj = _asMap(nested['guild']);
  final Map<String, dynamic> channelObj = _asMap(nested['channel']);

  String? pick(List<dynamic> values) {
    for (final dynamic v in values) {
      final String? s = _str(v);
      if (s != null) return s;
    }
    return null;
  }

  final String title = pick(<dynamic>[
        nested['title'],
        data['title'],
        notificationTitle,
      ]) ??
      'MoonStomper';
  final String body = pick(<dynamic>[
        nested['message'],
        nested['body'],
        data['body'],
        data['message'],
        notificationBody,
      ]) ??
      '';

  return PushPayload(
    notificationId: pick(<dynamic>[data['notificationId'], nested['id']]) ?? '',
    title: title,
    body: body,
    category: pick(<dynamic>[nested['category'], data['category']]) ?? 'system',
    subType: pick(<dynamic>[nested['subType'], data['subType'], dataJson['subType']]) ?? '',
    priority: pick(<dynamic>[data['priority'], nested['priority'], dataJson['priority']]) ?? 'normal',
    guildId: pick(<dynamic>[
      data['guildId'],
      nested['guildId'],
      nested['guild_id'],
      guildObj['id'],
      deepLink['guildId'],
      dataJson['guildId'],
    ]),
    channelId: pick(<dynamic>[
      data['channelId'],
      nested['channelId'],
      nested['channel_id'],
      channelObj['id'],
      deepLink['channelId'],
      dataJson['channelId'],
    ]),
    messageId: pick(<dynamic>[
      data['messageId'],
      nested['messageId'],
      nested['message_id'],
      deepLink['messageId'],
      dataJson['messageId'],
    ]),
    eventId: pick(<dynamic>[nested['eventId'], data['eventId'], dataJson['eventId']]),
    pageSlug: pick(<dynamic>[nested['pageSlug'], data['pageSlug'], nested['slug'], dataJson['pageSlug']]),
    conversationId: pick(<dynamic>[
      data['conversationId'],
      deepLink['conversationId'],
      dataJsonDeepLink['conversationId'],
      dataJson['conversationId'],
      nested['conversationId'],
    ]),
  );
}

/// Builds a [PushPayload] from an SSE notification row (already decoded JSON,
/// camelCase for chat fan-out rows, snake_case for dispatched rows).
/// `deliveryAlert` is the server delivery verdict (null when absent).
({PushPayload payload, bool? deliveryAlert}) parseServerRow(Map<String, dynamic> row) {
  final Map<String, dynamic> dataJson = _asMap(row['data_json']);
  final Map<String, dynamic> dataJsonDeepLink = _asMap(dataJson['deepLink']);
  final Map<String, dynamic> deepLink = _asMap(row['deepLink'] ?? dataJson['deepLink']);
  final Map<String, dynamic> guildObj = _asMap(row['guild']);
  final Map<String, dynamic> channelObj = _asMap(row['channel']);
  final Map<String, dynamic> delivery = _asMap(row['delivery'] ?? dataJson['delivery']);

  String? pick(List<dynamic> values) {
    for (final dynamic v in values) {
      final String? s = _str(v);
      if (s != null) return s;
    }
    return null;
  }

  return (
    payload: PushPayload(
      notificationId: _str(row['id']) ?? '',
      title: _str(row['title']) ?? 'MoonStomper',
      body: _str(row['message']) ?? _str(row['body']) ?? '',
      category: _str(row['category']) ?? 'system',
      subType: pick(<dynamic>[row['subType'], dataJson['subType']]) ?? '',
      priority: pick(<dynamic>[row['priority'], dataJson['priority']]) ?? 'normal',
      guildId: pick(<dynamic>[row['guildId'], row['guild_id'], guildObj['id'], deepLink['guildId']]),
      channelId: pick(<dynamic>[row['channelId'], row['channel_id'], channelObj['id'], deepLink['channelId']]),
      messageId: pick(<dynamic>[row['messageId'], row['message_id'], deepLink['messageId'], dataJson['messageId']]),
      eventId: pick(<dynamic>[row['eventId'], dataJson['eventId']]),
      pageSlug: pick(<dynamic>[row['pageSlug'], row['slug'], dataJson['pageSlug']]),
      conversationId: pick(<dynamic>[
        row['conversationId'],
        deepLink['conversationId'],
        dataJsonDeepLink['conversationId'],
        dataJson['conversationId'],
      ]),
    ),
    deliveryAlert: delivery['alert'] == false ? false : (delivery['alert'] == true ? true : null),
  );
}
