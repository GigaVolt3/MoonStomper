class ChatMessageModel {
  final String id;
  final String? messageId;
  final String guildId;
  final String channelId;
  final String authorId;
  final String authorName;
  final String? authorAvatar;
  final String? roleColorHex;
  final String content;
  final String? replyTo;
  final String? replyAuthor;
  final String? replyContent;
  final DateTime timestamp;
  final bool isBot;
  final bool isPending;
  final List<String> attachments;

  const ChatMessageModel({
    required this.id,
    this.messageId,
    this.guildId = '',
    required this.channelId,
    required this.authorId,
    required this.authorName,
    this.authorAvatar,
    this.roleColorHex,
    required this.content,
    this.replyTo,
    this.replyAuthor,
    this.replyContent,
    required this.timestamp,
    this.isBot = false,
    this.isPending = false,
    this.attachments = const <String>[],
  });

  String get effectiveId => (messageId != null && messageId!.isNotEmpty) ? messageId! : id;

  ChatMessageModel copyWith({
    String? content,
    DateTime? timestamp,
  }) {
    return ChatMessageModel(
      id: id,
      messageId: messageId,
      guildId: guildId,
      channelId: channelId,
      authorId: authorId,
      authorName: authorName,
      authorAvatar: authorAvatar,
      roleColorHex: roleColorHex,
      content: content ?? this.content,
      replyTo: replyTo,
      replyAuthor: replyAuthor,
      replyContent: replyContent,
      timestamp: timestamp ?? this.timestamp,
      isBot: isBot,
      isPending: isPending,
      attachments: attachments,
    );
  }

  factory ChatMessageModel.fromJson(Map<String, dynamic> json) {
    final String mid = json['message_id']?.toString() ?? json['id']?.toString() ?? '';
    final String name = json['username']?.toString() ??
        json['author_name']?.toString() ??
        json['authorName']?.toString() ??
        'Member';
    final String? avatar = json['avatar']?.toString() ??
        json['author_avatar']?.toString() ??
        json['authorAvatar']?.toString();
    final String? color = json['color']?.toString() ??
        json['role_color']?.toString() ??
        json['roleColor']?.toString();

    DateTime time = DateTime.now();
    final dynamic rawCreated = json['created_at'] ?? json['timestamp'];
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

    final List<dynamic>? rawAttachments = json['attachments'] as List<dynamic>?;
    final List<String> parsedAttachments = <String>[];
    if (rawAttachments != null) {
      for (final dynamic a in rawAttachments) {
        if (a is Map<String, dynamic>) {
          final String? u = a['url']?.toString() ?? a['proxy_url']?.toString();
          if (u != null && u.isNotEmpty) parsedAttachments.add(u);
        } else if (a is String && a.isNotEmpty) {
          parsedAttachments.add(a);
        }
      }
    }

    return ChatMessageModel(
      id: json['id']?.toString() ?? mid,
      messageId: json['message_id']?.toString(),
      guildId: json['guild_id']?.toString() ?? json['guildId']?.toString() ?? '',
      channelId: json['channel_id']?.toString() ?? json['channelId']?.toString() ?? '',
      authorId: json['author_id']?.toString() ?? json['authorId']?.toString() ?? '',
      authorName: name,
      authorAvatar: avatar,
      roleColorHex: color,
      content: json['content']?.toString() ?? '',
      replyTo: json['reply_to']?.toString() ?? json['replyTo']?.toString(),
      replyAuthor: json['reply_author']?.toString() ?? json['replyAuthor']?.toString(),
      replyContent: json['reply_content']?.toString() ?? json['replyContent']?.toString(),
      timestamp: time,
      isBot: json['is_bot'] == true || json['isBot'] == true,
      isPending: json['pending'] != null,
      attachments: parsedAttachments,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'id': id,
      'message_id': messageId,
      'guild_id': guildId,
      'channel_id': channelId,
      'author_id': authorId,
      'username': authorName,
      'avatar': authorAvatar,
      'color': roleColorHex,
      'content': content,
      'reply_to': replyTo,
      'reply_author': replyAuthor,
      'reply_content': replyContent,
      'created_at': timestamp.millisecondsSinceEpoch,
      'is_bot': isBot,
      'attachments': attachments,
    };
  }
}
