class AppUserBrief {
  final String id;
  final String username;
  final String displayName;
  final String? avatar;
  final String role;

  const AppUserBrief({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatar,
    this.role = 'member',
  });

  factory AppUserBrief.fromJson(Map<String, dynamic> json) {
    final String username = json['username']?.toString() ?? 'user';
    final String display = json['displayName']?.toString().trim() ?? '';
    return AppUserBrief(
      id: json['id']?.toString() ?? json['discordUserId']?.toString() ?? '',
      username: username,
      displayName: display.isNotEmpty ? display : username,
      avatar: json['avatar']?.toString(),
      role: json['role']?.toString() ?? 'member',
    );
  }
}

class MessageAttachmentItem {
  final String id;
  final String filename;
  final String mimeType;
  final int sizeBytes;
  final String url;

  const MessageAttachmentItem({
    required this.id,
    required this.filename,
    required this.mimeType,
    required this.sizeBytes,
    required this.url,
  });

  bool get isImage => mimeType.toLowerCase().startsWith('image/');
  bool get isVideo => mimeType.toLowerCase().startsWith('video/');
  bool get isAudio => mimeType.toLowerCase().startsWith('audio/');

  factory MessageAttachmentItem.fromJson(Map<String, dynamic> json) {
    return MessageAttachmentItem(
      id: json['id']?.toString() ?? '',
      filename: json['filename']?.toString() ?? 'file',
      mimeType: json['mimeType']?.toString() ?? 'application/octet-stream',
      sizeBytes: int.tryParse(json['sizeBytes']?.toString() ?? '') ?? 0,
      url: json['url']?.toString() ?? '',
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'filename': filename,
        'mimeType': mimeType,
        'sizeBytes': sizeBytes,
        'url': url,
      };
}

class MessageReactionItem {
  final String emoji;
  final int count;
  final bool mine;

  const MessageReactionItem({
    required this.emoji,
    required this.count,
    required this.mine,
  });

  factory MessageReactionItem.fromJson(Map<String, dynamic> json) {
    return MessageReactionItem(
      emoji: json['emoji']?.toString() ?? '',
      count: int.tryParse(json['count']?.toString() ?? '') ?? 0,
      mine: json['mine'] == true,
    );
  }
}

class MessageReplyPreview {
  final String id;
  final String content;
  final bool deleted;
  final AppUserBrief? sender;

  const MessageReplyPreview({
    required this.id,
    required this.content,
    required this.deleted,
    this.sender,
  });

  factory MessageReplyPreview.fromJson(Map<String, dynamic> json) {
    return MessageReplyPreview(
      id: json['id']?.toString() ?? '',
      content: json['content']?.toString() ?? '',
      deleted: json['deleted'] == true,
      sender: json['sender'] is Map<String, dynamic>
          ? AppUserBrief.fromJson(json['sender'] as Map<String, dynamic>)
          : null,
    );
  }
}

class DirectMessageItem {
  final String id;
  final String conversationId;
  final String content;
  final String kind;
  final bool mine;
  final bool pending;
  final bool failed;
  final int createdAt;
  final int? editedAt;
  final int? deletedAt;
  final bool pinned;
  final String? forwardedFrom;
  final AppUserBrief? sender;
  final MessageReplyPreview? replyTo;
  final List<MessageAttachmentItem> attachments;
  final List<MessageReactionItem> reactions;
  final List<dynamic> deliveredTo;
  final List<dynamic> seenBy;

  const DirectMessageItem({
    required this.id,
    required this.conversationId,
    required this.content,
    required this.kind,
    required this.mine,
    this.pending = false,
    this.failed = false,
    required this.createdAt,
    this.editedAt,
    this.deletedAt,
    this.pinned = false,
    this.forwardedFrom,
    this.sender,
    this.replyTo,
    this.attachments = const <MessageAttachmentItem>[],
    this.reactions = const <MessageReactionItem>[],
    this.deliveredTo = const <dynamic>[],
    this.seenBy = const <dynamic>[],
  });

  int get numericId => int.tryParse(id) ?? 0;

  /// Saved messages by number; unsent ones have none yet and stay at the end.
  static int compareInChat(DirectMessageItem a, DirectMessageItem b) {
    final bool aSaved = a.numericId > 0;
    final bool bSaved = b.numericId > 0;
    if (aSaved && bSaved) return a.numericId.compareTo(b.numericId);
    if (aSaved != bSaved) return aSaved ? -1 : 1;
    return a.createdAt.compareTo(b.createdAt);
  }

  DirectMessageItem copyWith({
    String? content,
    bool? pending,
    bool? failed,
    bool? pinned,
    int? editedAt,
    List<MessageReactionItem>? reactions,
    List<dynamic>? deliveredTo,
    List<dynamic>? seenBy,
  }) {
    return DirectMessageItem(
      id: id,
      conversationId: conversationId,
      content: content ?? this.content,
      kind: kind,
      mine: mine,
      pending: pending ?? this.pending,
      failed: failed ?? this.failed,
      createdAt: createdAt,
      editedAt: editedAt ?? this.editedAt,
      deletedAt: deletedAt,
      pinned: pinned ?? this.pinned,
      forwardedFrom: forwardedFrom,
      sender: sender,
      replyTo: replyTo,
      attachments: attachments,
      reactions: reactions ?? this.reactions,
      deliveredTo: deliveredTo ?? this.deliveredTo,
      seenBy: seenBy ?? this.seenBy,
    );
  }

  factory DirectMessageItem.fromJson(Map<String, dynamic> json) {
    return DirectMessageItem(
      id: json['id']?.toString() ?? '',
      conversationId: json['conversationId']?.toString() ?? '',
      content: json['content']?.toString() ?? '',
      kind: json['kind']?.toString() ?? 'text',
      mine: json['mine'] == true,
      pending: json['pending'] == true,
      failed: json['failed'] == true,
      createdAt: int.tryParse(json['createdAt']?.toString() ?? '') ?? 0,
      editedAt: int.tryParse(json['editedAt']?.toString() ?? ''),
      deletedAt: int.tryParse(json['deletedAt']?.toString() ?? ''),
      pinned: json['pinned'] == true,
      forwardedFrom: json['forwardedFrom']?.toString(),
      sender: json['sender'] is Map<String, dynamic>
          ? AppUserBrief.fromJson(json['sender'] as Map<String, dynamic>)
          : null,
      replyTo: json['replyTo'] is Map<String, dynamic>
          ? MessageReplyPreview.fromJson(
              json['replyTo'] as Map<String, dynamic>)
          : null,
      attachments: (json['attachments'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .map(MessageAttachmentItem.fromJson)
          .toList(),
      reactions: (json['reactions'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .map(MessageReactionItem.fromJson)
          .toList(),
      deliveredTo:
          (json['deliveredTo'] as List<dynamic>?) ?? const <dynamic>[],
      seenBy: (json['seenBy'] as List<dynamic>?) ?? const <dynamic>[],
    );
  }
}

class ConversationLastMessage {
  final int id;
  final String content;
  final String kind;
  final String? senderId;
  final int createdAt;
  final bool deleted;

  const ConversationLastMessage({
    required this.id,
    required this.content,
    required this.kind,
    this.senderId,
    required this.createdAt,
    required this.deleted,
  });

  factory ConversationLastMessage.fromJson(Map<String, dynamic> json) {
    return ConversationLastMessage(
      id: int.tryParse(json['id']?.toString() ?? '') ?? 0,
      content: json['content']?.toString() ?? '',
      kind: json['kind']?.toString() ?? 'text',
      senderId: json['senderId']?.toString(),
      createdAt: int.tryParse(json['createdAt']?.toString() ?? '') ?? 0,
      deleted: json['deleted'] == true || json['kind'] == 'deleted',
    );
  }
}

class ConversationItem {
  final String id;
  final String type;
  final String? name;
  final String? title;
  final String? avatar;
  final String? inviteCode;
  final int memberCount;
  final int unreadCount;
  final int updatedAt;
  final AppUserBrief? otherUser;
  final ConversationLastMessage? lastMessage;

  const ConversationItem({
    required this.id,
    required this.type,
    this.name,
    this.title,
    this.avatar,
    this.inviteCode,
    this.memberCount = 0,
    this.unreadCount = 0,
    this.updatedAt = 0,
    this.otherUser,
    this.lastMessage,
  });

  bool get isGroup => type == 'group';

  String get displayTitle {
    final String? t = title?.trim();
    if (t != null && t.isNotEmpty) return t;
    final String? n = name?.trim();
    if (n != null && n.isNotEmpty) return n;
    if (otherUser != null) return otherUser!.displayName;
    return isGroup ? 'Group chat' : 'Direct message';
  }

  ConversationItem copyWith({
    String? name,
    String? title,
    String? avatar,
    String? inviteCode,
    int? memberCount,
    int? unreadCount,
    int? updatedAt,
    ConversationLastMessage? lastMessage,
  }) {
    return ConversationItem(
      id: id,
      type: type,
      name: name ?? this.name,
      title: title ?? this.title,
      avatar: avatar ?? this.avatar,
      inviteCode: inviteCode ?? this.inviteCode,
      memberCount: memberCount ?? this.memberCount,
      unreadCount: unreadCount ?? this.unreadCount,
      updatedAt: updatedAt ?? this.updatedAt,
      otherUser: otherUser,
      lastMessage: lastMessage ?? this.lastMessage,
    );
  }

  factory ConversationItem.fromJson(Map<String, dynamic> json) {
    return ConversationItem(
      id: json['id']?.toString() ?? '',
      type: json['type']?.toString() ?? 'dm',
      name: json['name']?.toString(),
      title: json['title']?.toString(),
      avatar: json['avatar']?.toString(),
      inviteCode: json['inviteCode']?.toString(),
      memberCount: int.tryParse(json['memberCount']?.toString() ?? '') ?? 0,
      unreadCount: int.tryParse(json['unreadCount']?.toString() ?? '') ?? 0,
      updatedAt: int.tryParse(json['updatedAt']?.toString() ?? '') ?? 0,
      otherUser: json['otherUser'] is Map<String, dynamic>
          ? AppUserBrief.fromJson(json['otherUser'] as Map<String, dynamic>)
          : null,
      lastMessage: json['lastMessage'] is Map<String, dynamic>
          ? ConversationLastMessage.fromJson(
              json['lastMessage'] as Map<String, dynamic>)
          : null,
    );
  }
}

/// Applies a receipt update in place: same list length and order, no
/// dropped or duplicated messages. [seen] also marks delivered.
List<DirectMessageItem> applyReceiptsToMessages(
  List<DirectMessageItem> messages, {
  int? lastReadMessageId,
  Set<String>? messageIds,
  required bool seen,
  String marker = 'seen',
  List<dynamic>? deliveredTo,
  List<dynamic>? seenBy,
}) {
  List<dynamic> withMarker(List<dynamic> list, String value) {
    if (list.any((dynamic e) => e.toString() == value)) return list;
    return <dynamic>[...list, value];
  }

  return messages.map((DirectMessageItem m) {
    final bool byId = messageIds != null && messageIds.contains(m.id);
    final bool byRange = lastReadMessageId != null &&
        m.numericId > 0 &&
        m.numericId <= lastReadMessageId;
    if (!byId && !byRange) return m;
    List<dynamic> delivered = deliveredTo ?? m.deliveredTo;
    List<dynamic> seenList = seenBy ?? m.seenBy;
    if (seen) {
      delivered = withMarker(delivered, marker);
      seenList = withMarker(seenList, marker);
    } else {
      delivered = withMarker(delivered, marker);
    }
    return m.copyWith(deliveredTo: delivered, seenBy: seenList);
  }).toList();
}
