import 'dart:convert';

import '../core/api/api_client.dart';
import '../features/events/date_sort.dart';

/// Event drafts were removed: the server now lists old rows saved as
/// "draft" like any live event, so the app shows them as published.
String normalizeEventStatus(String? raw, String fallback) {
  final String value = (raw == null || raw.isEmpty) ? fallback : raw;
  return value.toLowerCase() == 'draft' ? 'published' : value;
}

class EventRoleModel {
  final String id;
  final String name;
  final String? emoji;
  final int maxSlots;
  final int currentSlots;
  final bool isFull;
  final String? guildRoleId;

  const EventRoleModel({
    this.id = '',
    required this.name,
    this.emoji,
    this.maxSlots = 0,
    this.currentSlots = 0,
    this.isFull = false,
    this.guildRoleId,
  });

  factory EventRoleModel.fromJson(Map<String, dynamic> json) {
    String rawName = json['name']?.toString() ?? 'Role';
    final Object? emojiObj = json['emoji'];
    String? rawEmoji = emojiObj?.toString().trim();


    if (rawEmoji == null || rawEmoji.isEmpty) {
      final RegExp urlStartExp = RegExp(r'^(https?:\/\/[^\s]+)\s+(.+)$');
      final Match? urlMatch = urlStartExp.firstMatch(rawName);
      if (urlMatch != null) {
        rawEmoji = urlMatch.group(1);
        rawName = urlMatch.group(2)!.trim();
      } else {
        final RegExp discordEmojiExp = RegExp(r'^(<a?:[a-zA-Z0-9_]+:\d+>)\s+(.+)$');
        final Match? deMatch = discordEmojiExp.firstMatch(rawName);
        if (deMatch != null) {
          rawEmoji = deMatch.group(1);
          rawName = deMatch.group(2)!.trim();
        }
      }
    }

    return EventRoleModel(
      id: json['id']?.toString() ?? json['role_id']?.toString() ?? '',
      name: rawName,
      emoji: rawEmoji,
      maxSlots: (json['max_slots'] as num?)?.toInt() ?? (json['maxSlots'] as num?)?.toInt() ?? 0,
      currentSlots: (json['current_slots'] as num?)?.toInt() ?? (json['currentSlots'] as num?)?.toInt() ?? 0,
      isFull: json['is_full'] == true || json['isFull'] == true,
      guildRoleId: json['guild_role_id']?.toString() ?? json['guildRoleId']?.toString(),
    );
  }

  bool get hasImageEmoji {
    if (emoji == null || emoji!.isEmpty) return false;
    final String clean = emoji!.trim().toLowerCase();
    return clean.startsWith('http://') ||
        clean.startsWith('https://') ||
        clean.startsWith('/uploads/') ||
        clean.startsWith('/api/') ||
        clean.startsWith('data:') ||
        RegExp(r'^<a?:[a-zA-Z0-9_]+:\d+>$').hasMatch(emoji!.trim());
  }

  String? get resolvedEmojiImageUrl {
    if (!hasImageEmoji) return null;
    final String trimmed = emoji!.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
    if (trimmed.startsWith('/')) {
      return '${ApiClient.instance.baseUrl}$trimmed';
    }
    final RegExp deMatch = RegExp(r'^<a?:([a-zA-Z0-9_]+):(\d+)>$');
    final Match? m = deMatch.firstMatch(trimmed);
    if (m != null) {
      final bool isAnimated = trimmed.startsWith('<a:');
      final String id = m.group(2)!;
      return 'https://cdn.discordapp.com/emojis/$id.${isAnimated ? "gif" : "png"}?size=48';
    }
    return null;
  }
}

class EventCustomFieldModel {
  final String id;
  final String label;
  final String fieldType;
  final bool required;
  final List<String> options;

  const EventCustomFieldModel({
    required this.id,
    required this.label,
    this.fieldType = 'text',
    this.required = false,
    this.options = const <String>[],
  });

  factory EventCustomFieldModel.fromJson(Map<String, dynamic> json) {
    final dynamic rawOptions = json['options'];
    List<String> opts = <String>[];
    if (rawOptions is List<dynamic>) {
      opts = rawOptions.map((o) => o.toString()).toList();
    }
    return EventCustomFieldModel(
      id: json['id']?.toString() ?? json['field_id']?.toString() ?? '',
      label: json['label']?.toString() ?? 'Field',
      fieldType: json['field_type']?.toString() ??
          json['fieldType']?.toString() ??
          'text',
      required: json['required'] == true || json['required'] == 1,
      options: opts,
    );
  }
}

bool _eventFlag(dynamic value, {required bool fallback}) {
  if (value == null) return fallback;
  if (value is bool) return value;
  if (value is num) return value != 0;
  final String text = value.toString().trim().toLowerCase();
  if (text.isEmpty) return fallback;
  return !(text == '0' || text == 'false' || text == 'no');
}

class EventModel {
  final String id;
  final String guildId;
  final String guildName;
  final String? guildIcon;
  final String title;
  final String description;
  final DateTime? startTime;
  final DateTime? endTime;
  final int maxParticipants;
  final int participantCount;
  final int waitlistCount;
  final bool isFull;
  final String hostUserId;
  final String hostUsername;
  final String status;
  final String? myStatus;
  final String? myRole;
  final String? approvalStatus;
  final String myNote;
  final List<EventCustomFieldModel> customFields;
  final Map<String, String> myResponses;
  final String eventType;
  final String? tournamentFormat;
  final String? teamMode;
  final String? myTeamId;
  final bool? myIsHealer;
  final String? reward;
  final String? bannerUrl;
  final String? recurrenceType;
  final List<String> recurrenceDays;
  final int recurrenceWeeks;
  final String leaderId;
  final int winnerCount;
  final int maxLives;
  final String placementMode;
  final String? channelId;
  final String? autoRoleId;
  final bool allowWaitlist;
  final bool requireApproval;
  final bool pingEveryone;
  final List<String> winners;
  final List<EventRoleModel> eventRoles;
  final List<EventParticipantModel> participants;

  const EventModel({
    required this.id,
    required this.guildId,
    this.guildName = 'Guild Server',
    this.guildIcon,
    required this.title,
    this.description = '',
    this.startTime,
    this.endTime,
    this.maxParticipants = 10,
    this.participantCount = 0,
    this.waitlistCount = 0,
    this.isFull = false,
    this.hostUserId = '',
    this.hostUsername = 'Host',
    this.status = 'upcoming',
    this.myStatus,
    this.myRole,
    this.approvalStatus,
    this.myNote = '',
    this.customFields = const <EventCustomFieldModel>[],
    this.myResponses = const <String, String>{},
    this.eventType = 'standard',
    this.tournamentFormat,
    this.teamMode,
    this.myTeamId,
    this.myIsHealer,
    this.reward,
    this.bannerUrl,
    this.recurrenceType,
    this.recurrenceDays = const <String>[],
    this.recurrenceWeeks = 0,
    this.leaderId = '',
    this.winnerCount = 1,
    this.maxLives = 1,
    this.placementMode = 'podium_only',
    this.channelId,
    this.autoRoleId,
    this.allowWaitlist = true,
    this.requireApproval = false,
    this.pingEveryone = false,
    this.winners = const <String>[],
    this.eventRoles = const <EventRoleModel>[],
    this.participants = const <EventParticipantModel>[],
  });

  bool get isTournament => eventType.toLowerCase() == 'tournament';
  bool get isGiveaway => eventType.toLowerCase() == 'giveaway';

  bool get isRegistered => myStatus != null && myStatus != 'cancelled' && myStatus != 'declined';
  bool get isAccepted => myStatus == 'accepted';
  bool get isPaused => status == 'paused';

  int get tankCount =>
      participants.where((p) => p.role.toLowerCase() == 'tank').length;
  int get healerCount =>
      participants.where((p) => p.role.toLowerCase() == 'healer').length;
  int get dpsCount =>
      participants.where((p) => p.role.toLowerCase() == 'dps').length;
  int get subCount =>
      participants.where((p) => p.role.toLowerCase() == 'sub').length;

  factory EventModel.fromJson(Map<String, dynamic> json) {
    final List<dynamic>? rawParticipants = json['participants'] as List<dynamic>?;
    final List<dynamic>? rawRoles = (json['event_roles'] ?? json['eventRoles']) as List<dynamic>?;

    final dynamic rawStart = json['start_time'] ??
        json['startTime'] ??
        json['timestamp'] ??
        json['created_at'] ??
        json['createdAt'];
    final DateTime? parsedStart = parseSortDate(rawStart);

    final dynamic myReg = json['my_registration'];
    String? myStatus;
    String? myRole;
    String? appStatus;
    String myNote = '';
    String? myTeamId;
    bool? myIsHealer;
    if (myReg is Map<String, dynamic>) {
      myStatus = myReg['status']?.toString();
      myRole = myReg['role_selected']?.toString();
      appStatus = myReg['approval_status']?.toString();
      myNote = myReg['note']?.toString() ?? '';
      myTeamId = myReg['team_id']?.toString();
      if (myReg.containsKey('is_healer')) {
        final dynamic h = myReg['is_healer'];
        myIsHealer = h == 1 || h == true || h == '1';
      }
    } else {
      myStatus = json['my_status']?.toString();
      myRole = json['my_role']?.toString();
    }

    final dynamic rawFields = json['custom_fields'];
    final List<EventCustomFieldModel> customFields = rawFields is List<dynamic>
        ? rawFields
            .whereType<Map<String, dynamic>>()
            .map((f) => EventCustomFieldModel.fromJson(f))
            .toList()
        : const <EventCustomFieldModel>[];

    final dynamic rawResponses = json['my_responses'];
    final Map<String, String> myResponses = <String, String>{};
    if (rawResponses is Map<String, dynamic>) {
      rawResponses.forEach((key, value) {
        myResponses[key] = value?.toString() ?? '';
      });
    }

    final dynamic rawDays = json['recurrence_days'] ?? json['recurrenceDays'];
    List<String> days = <String>[];
    if (rawDays is List<dynamic>) {
      days = rawDays.map((d) => d.toString()).toList();
    }

    List<String> winners = (json['winners'] as List<dynamic>?)
            ?.map((w) => w is Map
                ? (w['username'] ?? w['user_id'] ?? '').toString()
                : w.toString())
            .where((w) => w.trim().isNotEmpty)
            .toList() ??
        <String>[];
    final dynamic rawWinnersJson = json['winners_json'];
    if (winners.isEmpty && rawWinnersJson is String && rawWinnersJson.trim().isNotEmpty) {
      try {
        final dynamic decoded = jsonDecode(rawWinnersJson);
        if (decoded is List) {
          winners = decoded
              .map((w) => w is Map
                  ? (w['username'] ?? w['user_id'] ?? '').toString()
                  : (w ?? '').toString())
              .where((w) => w.trim().isNotEmpty)
              .toList();
        }
      } catch (_) {}
    }

    return EventModel(
      id: json['id']?.toString() ?? '',
      guildId: json['guild_id']?.toString() ?? json['guildId']?.toString() ?? '',
      guildName: json['guild_name']?.toString() ?? 'Community Server',
      guildIcon: json['guild_icon']?.toString(),
      title: json['title']?.toString() ?? 'Guild Event',
      description: json['description']?.toString() ?? '',
      startTime: parsedStart,
      endTime: parseSortDate(json['end_time'] ?? json['endTime']),
      maxParticipants: (json['max_participants'] as num?)?.toInt() ??
          (json['maxParticipants'] as num?)?.toInt() ??
          10,
      participantCount: (json['participant_count'] as num?)?.toInt() ?? 0,
      waitlistCount: (json['waitlist_count'] as num?)?.toInt() ?? 0,
      isFull: json['is_full'] == true || json['isFull'] == true,
      hostUserId: json['host_user_id']?.toString() ??
          json['hostUserId']?.toString() ??
          '',
      hostUsername: json['host_username']?.toString() ??
          json['hostUsername']?.toString() ??
          'Host',
      status: normalizeEventStatus(json['status']?.toString(), 'upcoming'),
      myStatus: myStatus,
      myRole: myRole,
      approvalStatus: appStatus,
      myNote: myNote,
      customFields: customFields,
      myResponses: myResponses,
      eventType: json['event_type']?.toString() ?? json['eventType']?.toString() ?? 'standard',
      tournamentFormat: json['tournament_format']?.toString() ?? json['tournamentFormat']?.toString(),
      teamMode: json['team_mode']?.toString() ?? json['teamMode']?.toString(),
      myTeamId: myTeamId,
      myIsHealer: myIsHealer,
      reward: json['reward']?.toString(),
      bannerUrl: json['banner_url']?.toString() ?? json['bannerUrl']?.toString(),
      recurrenceType: json['recurrence_type']?.toString() ?? json['recurrenceType']?.toString(),
      recurrenceDays: days,
      recurrenceWeeks: (json['recurrence_weeks'] as num?)?.toInt() ?? (json['recurrenceWeeks'] as num?)?.toInt() ?? 0,
      leaderId: json['leader_id']?.toString() ?? json['leaderId']?.toString() ?? '',
      winnerCount: (json['winner_count'] as num?)?.toInt() ?? 1,
      maxLives: (json['max_lives'] as num?)?.toInt() ?? (json['maxLives'] as num?)?.toInt() ?? 1,
      placementMode: json['placement_mode']?.toString() ?? json['placementMode']?.toString() ?? 'podium_only',
      channelId: json['channel_id']?.toString() ?? json['channelId']?.toString(),
      autoRoleId: json['auto_role_id']?.toString() ?? json['autoRoleId']?.toString(),
      allowWaitlist: _eventFlag(json['allow_waitlist'] ?? json['allowWaitlist'], fallback: true),
      requireApproval: _eventFlag(json['require_approval'] ?? json['requireApproval'], fallback: false),
      pingEveryone: _eventFlag(json['ping_everyone'] ?? json['pingEveryone'], fallback: false),
      winners: winners,
      eventRoles: rawRoles != null
          ? rawRoles
              .whereType<Map<String, dynamic>>()
              .map((r) => EventRoleModel.fromJson(r))
              .toList()
          : const <EventRoleModel>[],
      participants: rawParticipants != null
          ? rawParticipants
              .whereType<Map<String, dynamic>>()
              .map((p) => EventParticipantModel.fromJson(p))
              .toList()
          : const <EventParticipantModel>[],
    );
  }
}

class EventParticipantModel {
  final String userId;
  final String username;
  final String role;
  final DateTime? signedUpAt;

  const EventParticipantModel({
    required this.userId,
    required this.username,
    required this.role,
    this.signedUpAt,
  });

  factory EventParticipantModel.fromJson(Map<String, dynamic> json) {
    DateTime? parsedDate;
    final dynamic rawDate = json['signed_up_at'] ?? json['timestamp'];
    if (rawDate is num) {
      parsedDate = DateTime.fromMillisecondsSinceEpoch(rawDate.toInt());
    } else if (rawDate is String) {
      final int? epoch = int.tryParse(rawDate);
      if (epoch != null) {
        parsedDate = DateTime.fromMillisecondsSinceEpoch(epoch);
      } else {
        parsedDate = DateTime.tryParse(rawDate);
      }
    }

    return EventParticipantModel(
      userId: json['user_id']?.toString() ?? json['userId']?.toString() ?? '',
      username: json['username']?.toString() ?? 'Member',
      role: json['role']?.toString() ?? json['role_selected']?.toString() ?? 'dps',
      signedUpAt: parsedDate,
    );
  }
}
