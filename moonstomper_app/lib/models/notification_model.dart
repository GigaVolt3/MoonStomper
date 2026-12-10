import 'dart:convert';

class NotificationModel {
  final String id;
  final String title;
  final String message;
  final String type;
  final bool isRead;
  final DateTime createdAt;
  final String? link;
  final String? guildId;
  final String? channelId;
  final String? messageId;
  final String? pageSlug;
  final String? eventId;
  final Map<String, dynamic>? deepLink;

  const NotificationModel({
    required this.id,
    required this.title,
    required this.message,
    this.type = 'system',
    this.isRead = false,
    required this.createdAt,
    this.link,
    this.guildId,
    this.channelId,
    this.messageId,
    this.pageSlug,
    this.eventId,
    this.deepLink,
  });

  factory NotificationModel.fromJson(Map<String, dynamic> json) {
    DateTime time = DateTime.now();
    final dynamic rawCreated = json['createdAt'] ?? json['created_at'];
    if (rawCreated is num) {
      time = DateTime.fromMillisecondsSinceEpoch(rawCreated.toInt());
    } else if (rawCreated is String) {
      final int? epoch = int.tryParse(rawCreated);
      if (epoch != null) {
        time = DateTime.fromMillisecondsSinceEpoch(epoch);
      } else {
        time = DateTime.tryParse(rawCreated) ?? DateTime.now();
      }
    }


    Map<String, dynamic> data = <String, dynamic>{};
    if (json['data_json'] is String && (json['data_json'] as String).isNotEmpty) {
      try {
        final dynamic parsed = jsonDecode(json['data_json'] as String);
        if (parsed is Map<String, dynamic>) data = parsed;
      } catch (_) {}
    } else if (json['data'] is Map<String, dynamic>) {
      data = json['data'] as Map<String, dynamic>;
    }

    final Map<String, dynamic> guildObj = json['guild'] is Map<String, dynamic>
        ? json['guild'] as Map<String, dynamic>
        : <String, dynamic>{};
    final Map<String, dynamic> channelObj = json['channel'] is Map<String, dynamic>
        ? json['channel'] as Map<String, dynamic>
        : <String, dynamic>{};
    final String? gId = json['guildId']?.toString() ??
        json['guild_id']?.toString() ??
        guildObj['id']?.toString() ??
        data['guildId']?.toString() ??
        data['guild_id']?.toString();
    final String? cId = json['channelId']?.toString() ??
        json['channel_id']?.toString() ??
        channelObj['id']?.toString() ??
        data['channelId']?.toString() ??
        data['channel_id']?.toString();
    final String? mId = json['messageId']?.toString() ??
        json['message_id']?.toString() ??
        data['messageId']?.toString() ??
        data['message_id']?.toString();
    final String? slug = data['slug']?.toString() ?? data['pageSlug']?.toString();
    final String? eId = data['eventId']?.toString() ?? data['event_id']?.toString();

    Map<String, dynamic>? dl;
    if (json['deepLink'] is Map<String, dynamic>) {
      dl = json['deepLink'] as Map<String, dynamic>;
    } else if (data['deepLink'] is Map<String, dynamic>) {
      dl = data['deepLink'] as Map<String, dynamic>;
    }

    return NotificationModel(
      id: json['id']?.toString() ?? '',
      title: json['title']?.toString() ?? 'Notification',
      message: json['message']?.toString() ?? json['content']?.toString() ?? '',
      type: json['category']?.toString() ?? json['type']?.toString() ?? 'system',
      isRead: json['isRead'] == true ||
          json['is_read'] == 1 ||
          json['is_read'] == true ||
          json['read'] == true,
      createdAt: time,
      link: json['link']?.toString() ?? data['url']?.toString(),
      guildId: gId,
      channelId: cId,
      messageId: mId,
      pageSlug: slug,
      eventId: eId,
      deepLink: dl,
    );
  }
}
