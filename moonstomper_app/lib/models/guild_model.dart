class GuildModel {
  final String id;
  final String name;
  final String? icon;
  final int memberCount;
  final bool hasBot;
  final String? connectedVoiceChannelId;
  final String? connectedVoiceChannelName;
  final List<ChannelModel> channels;

  const GuildModel({
    required this.id,
    required this.name,
    this.icon,
    this.memberCount = 0,
    this.hasBot = true,
    this.connectedVoiceChannelId,
    this.connectedVoiceChannelName,
    this.channels = const <ChannelModel>[],
  });

  List<ChannelModel> get textChannels =>
      channels.where((c) => !c.isVoice).toList();

  List<ChannelModel> get voiceChannels =>
      channels.where((c) => c.isVoice).toList();

  GuildModel copyWith({
    String? id,
    String? name,
    String? icon,
    int? memberCount,
    bool? hasBot,
    String? connectedVoiceChannelId,
    String? connectedVoiceChannelName,
    List<ChannelModel>? channels,
  }) {
    return GuildModel(
      id: id ?? this.id,
      name: name ?? this.name,
      icon: icon ?? this.icon,
      memberCount: memberCount ?? this.memberCount,
      hasBot: hasBot ?? this.hasBot,
      connectedVoiceChannelId: connectedVoiceChannelId ?? this.connectedVoiceChannelId,
      connectedVoiceChannelName: connectedVoiceChannelName ?? this.connectedVoiceChannelName,
      channels: channels ?? this.channels,
    );
  }

  factory GuildModel.fromJson(Map<String, dynamic> json) {
    final List<dynamic>? rawChannels = json['channels'] as List<dynamic>?;
    return GuildModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? 'Community Server',
      icon: json['icon']?.toString(),
      memberCount: (json['memberCount'] as num?)?.toInt() ?? 0,
      hasBot: json['hasBot'] != false,
      connectedVoiceChannelId: json['connectedChannelId']?.toString(),
      connectedVoiceChannelName: json['connectedChannelName']?.toString(),
      channels: rawChannels != null
          ? rawChannels
              .whereType<Map<String, dynamic>>()
              .map((c) => ChannelModel.fromJson(c))
              .toList()
          : const <ChannelModel>[],
    );
  }
}

class ChannelModel {
  final String id;
  final String name;
  final String type;
  final String topic;
  final bool nsfw;
  final bool canSend;
  final String? lastMessageId;
  final int userCount;
  final bool hasBot;

  const ChannelModel({
    required this.id,
    required this.name,
    this.type = 'text',
    this.topic = '',
    this.nsfw = false,
    this.canSend = true,
    this.lastMessageId,
    this.userCount = 0,
    this.hasBot = false,
  });

  bool get isAnnouncement => type == 'announcement' || type == '5';
  bool get isVoice => type == 'voice' || type == '2';
  bool get isText => !isAnnouncement && !isVoice;

  ChannelModel copyWith({
    String? id,
    String? name,
    String? type,
    String? topic,
    bool? nsfw,
    bool? canSend,
    String? lastMessageId,
    int? userCount,
    bool? hasBot,
  }) {
    return ChannelModel(
      id: id ?? this.id,
      name: name ?? this.name,
      type: type ?? this.type,
      topic: topic ?? this.topic,
      nsfw: nsfw ?? this.nsfw,
      canSend: canSend ?? this.canSend,
      lastMessageId: lastMessageId ?? this.lastMessageId,
      userCount: userCount ?? this.userCount,
      hasBot: hasBot ?? this.hasBot,
    );
  }

  factory ChannelModel.fromJson(Map<String, dynamic> json) {
    final dynamic rawType = json['type'];
    String parsedType = 'text';
    if (rawType is String) {
      parsedType = rawType.toLowerCase();
    } else if (rawType is num) {
      if (rawType == 5) {
        parsedType = 'announcement';
      } else if (rawType == 2) {
        parsedType = 'voice';
      } else {
        parsedType = 'text';
      }
    }

    return ChannelModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      type: parsedType,
      topic: json['topic']?.toString() ?? '',
      nsfw: json['nsfw'] == true,
      canSend: json['canSend'] != false,
      lastMessageId: json['lastMessageId']?.toString(),
      userCount: (json['userCount'] as num?)?.toInt() ??
          (json['members'] as num?)?.toInt() ??
          0,
      hasBot: json['hasBot'] == true,
    );
  }
}
