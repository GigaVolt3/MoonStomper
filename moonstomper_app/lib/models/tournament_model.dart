import '../core/services/user_resolver_service.dart';
import 'event_model.dart';

class TournamentPlayerModel {
  final String key;
  final String? userId;
  final String discordName;
  final String ign;
  final bool isBye;
  final String label;

  /// The players of a 3v3 team. Empty for a single player.
  final List<TournamentPlayerModel> members;

  const TournamentPlayerModel({
    required this.key,
    this.userId,
    this.discordName = '',
    this.ign = '',
    this.isBye = false,
    this.label = '',
    this.members = const <TournamentPlayerModel>[],
  });

  bool get isTeam => members.isNotEmpty;

  /// The short name for buttons and questions, without the Discord name.
  String get shortName {
    if (isTeam) return members.map((m) => m.shortName).join(', ');
    return ign.isNotEmpty ? ign : display;
  }

  /// The Discord IDs behind a key: three for a team, one for a player.
  static Set<String> _userIds(String key) => key
      .split('|')
      .map((String part) => part.trim().split('§').first)
      .where((String id) => id.isNotEmpty)
      .toSet();

  String get display {
    if (isBye) return 'BYE';
    if (isTeam) return shortName;
    if (ign.isNotEmpty && discordName.isNotEmpty && ign.toLowerCase() != discordName.toLowerCase()) {
      return '$ign (@$discordName)';
    }
    if (ign.isNotEmpty) return ign;
    if (discordName.isNotEmpty) return '@$discordName';
    if (label.isNotEmpty && !RegExp(r'^\d{17,21}$').hasMatch(label)) return label;
    return UserResolverService.resolve(key, fallback: 'Fighter');
  }

  bool matches(dynamic identifier) {
    if (identifier == null) return false;
    final String str = identifier.toString();
    if (str.isEmpty) return false;
    if (key == str) return true;
    if (userId != null && userId == str) return true;
    if (key.contains('§') || str.contains('§')) {
      // A player matches the team they are in. Two teams match only when they
      // have the same players.
      final Set<String> mine = _userIds(key);
      final Set<String> other = _userIds(str);
      if (other.length == 1 && mine.contains(other.first)) return true;
      if (mine.length == other.length && mine.containsAll(other)) return true;
    }
    if (discordName.isNotEmpty && (discordName == str || display == str)) return true;
    if (ign.isNotEmpty && ign == str) return true;
    return false;
  }

  factory TournamentPlayerModel.fromJson(Map<String, dynamic> json) {
    final String k = json['key']?.toString() ?? '';
    if (k.contains('|') && k.contains('§')) {
      final List<dynamic> sent =
          json['members'] is List ? json['members'] as List<dynamic> : <dynamic>[];
      return TournamentPlayerModel(
        key: k,
        label: json['label']?.toString() ?? '',
        members: sent.isNotEmpty
            ? sent
                .whereType<Map<String, dynamic>>()
                .map(TournamentPlayerModel.fromJson)
                .toList()
            : k.split('|').map((String part) {
                final List<String> parts = part.trim().split('§');
                return TournamentPlayerModel(
                  key: part.trim(),
                  userId: parts.first,
                  discordName: parts.length > 1 ? parts[1] : '',
                  ign: parts.length > 2 ? parts[2] : '',
                );
              }).toList(),
      );
    }
    final String? uId = json['userId']?.toString();
    final String dName = json['discordName']?.toString() ?? '';
    final String iName = json['ign']?.toString() ?? '';
    final bool bye = json['isBye'] == true || k.toUpperCase().contains('BYE');
    String lbl = json['label']?.toString() ?? '';

    if (uId != null && uId.isNotEmpty) {
      UserResolverService.registerUser(userId: uId, ign: iName, username: dName);
    }
    if (k.contains('§')) {
      UserResolverService.resolve(k);
    }

    if (lbl.isEmpty || RegExp(r'^\d{17,21}$').hasMatch(lbl)) {
      lbl = UserResolverService.resolve(k.isNotEmpty ? k : (uId ?? ''), fallback: 'Player');
    }

    return TournamentPlayerModel(
      key: k,
      userId: uId,
      discordName: dName,
      ign: iName,
      isBye: bye,
      label: lbl,
    );
  }
}

class TournamentMatchModel {
  final String id;
  final int round;
  final List<TournamentPlayerModel> players;
  final TournamentPlayerModel? winner;
  final String status;
  final String? score;
  final bool isConsolation;
  final bool isPlacement;
  final int cooldownUntil;

  /// The number the bracket, Discord and the website show for this match.
  final int number;

  const TournamentMatchModel({
    required this.id,
    this.round = 1,
    this.players = const <TournamentPlayerModel>[],
    this.winner,
    this.status = 'pending',
    this.score,
    this.isConsolation = false,
    this.isPlacement = false,
    this.cooldownUntil = 0,
    this.number = 0,
  });

  bool get isCompleted => status.toLowerCase() == 'completed';
  bool get isCancelled => status.toLowerCase() == 'cancelled';
  bool get isBye => players.any((p) => p.isBye);

  factory TournamentMatchModel.fromJson(Map<String, dynamic> json) {
    final List<dynamic>? rawPlayers = json['players'] as List<dynamic>?;
    final List<TournamentPlayerModel> parsedPlayers = rawPlayers != null
        ? rawPlayers.map((p) => TournamentPlayerModel.fromJson(p as Map<String, dynamic>)).toList()
        : <TournamentPlayerModel>[];

    TournamentPlayerModel? parsedWinner;
    if (json['winner'] is Map<String, dynamic>) {
      parsedWinner = TournamentPlayerModel.fromJson(json['winner'] as Map<String, dynamic>);
    }

    return TournamentMatchModel(
      id: json['id']?.toString() ?? '',
      round: (json['round'] as num?)?.toInt() ?? 1,
      players: parsedPlayers,
      winner: parsedWinner,
      status: json['status']?.toString() ?? 'pending',
      score: json['score']?.toString(),
      isConsolation: json['is_consolation'] == 1 || json['isConsolation'] == true,
      isPlacement: json['is_placement_match'] == 1 || json['isPlacement'] == true,
      cooldownUntil: (json['cooldown_until'] as num?)?.toInt() ??
          (json['cooldownUntil'] as num?)?.toInt() ??
          0,
      number: (json['match_number'] as num?)?.toInt() ?? 0,
    );
  }
}

class TournamentParticipantModel {
  final String userId;
  final String username;
  final String ign;
  final String display;
  final String? uid;
  final String status;
  final int finalPlacement;
  final int wins;
  final int losses;
  final int checkInTime;
  final bool isHealer;
  final bool checkedIn;

  const TournamentParticipantModel({
    required this.userId,
    required this.username,
    required this.ign,
    required this.display,
    this.uid,
    this.status = 'accepted',
    this.finalPlacement = 0,
    this.wins = 0,
    this.losses = 0,
    this.checkInTime = 0,
    this.isHealer = false,
    this.checkedIn = true,
  });

  factory TournamentParticipantModel.fromJson(Map<String, dynamic> json) {
    final String uId = json['user_id']?.toString() ?? json['userId']?.toString() ?? '';
    final String uName = json['username']?.toString() ?? '';
    final String iName = json['ign']?.toString() ?? '';
    final String dName = json['display']?.toString() ?? '';

    if (uId.isNotEmpty) {
      UserResolverService.registerUser(userId: uId, ign: iName, username: uName);
    }

    String finalDisplay;
    if (dName.isNotEmpty && !RegExp(r'^\d{17,21}$').hasMatch(dName)) {
      finalDisplay = dName;
    } else if (iName.isNotEmpty && uName.isNotEmpty && iName.toLowerCase() != uName.toLowerCase()) {
      finalDisplay = '$iName (@$uName)';
    } else if (iName.isNotEmpty) {
      finalDisplay = iName;
    } else if (uName.isNotEmpty) {
      finalDisplay = '@$uName';
    } else {
      finalDisplay = UserResolverService.resolve(uId, fallback: 'Fighter');
    }

    return TournamentParticipantModel(
      userId: uId,
      username: uName,
      ign: iName,
      display: finalDisplay,
      uid: json['uid']?.toString(),
      status: json['status']?.toString() ?? 'accepted',
      finalPlacement: (json['final_placement'] as num?)?.toInt() ?? 0,
      wins: (json['wins'] as num?)?.toInt() ?? 0,
      losses: (json['losses'] as num?)?.toInt() ?? 0,
      checkInTime: (json['check_in_time'] as num?)?.toInt() ?? 0,
      isHealer: json['is_healer'] == 1 || json['isHealer'] == true,
      checkedIn: !(json['checked_in'] == 0 || json['checkedIn'] == false),
    );
  }
}

class TournamentModel {
  final String eventId;
  final String guildId;
  final String title;
  final String description;
  final String eventType;
  final String format;
  final String status;
  final DateTime? startTime;
  final String placementMode;
  final int maxLives;
  final String? reward;
  final String? bannerUrl;
  final String? leaderId;
  final String? leaderDisplay;
  final Map<String, String> podium;
  final List<TournamentMatchModel> matches;
  final List<TournamentParticipantModel> participants;
  final List<String> judges;
  final bool canManage;
  final int participantCount;
  final int matchCount;
  final List<Map<String, dynamic>> actionLogs;

  const TournamentModel({
    required this.eventId,
    this.guildId = '',
    required this.title,
    this.description = '',
    this.eventType = 'tournament',
    this.format = '1v1',
    this.status = 'upcoming',
    this.startTime,
    this.placementMode = 'podium_only',
    this.maxLives = 1,
    this.reward,
    this.bannerUrl,
    this.leaderId,
    this.leaderDisplay,
    this.podium = const <String, String>{},
    this.matches = const <TournamentMatchModel>[],
    this.participants = const <TournamentParticipantModel>[],
    this.judges = const <String>[],
    this.canManage = false,
    this.participantCount = 0,
    this.matchCount = 0,
    this.actionLogs = const <Map<String, dynamic>>[],
  });

  bool get isRealTournament => eventType.toLowerCase() == 'tournament';

  int get totalParticipants => participants.isNotEmpty ? participants.length : participantCount;
  int get totalMatches => matches.isNotEmpty ? matches.length : matchCount;

  String? get firstPlace {
    final String? raw = podium['1st'] ?? podium['1'];
    return raw != null ? UserResolverService.resolve(raw) : null;
  }

  String? get secondPlace {
    final String? raw = podium['2nd'] ?? podium['2'];
    return raw != null ? UserResolverService.resolve(raw) : null;
  }

  String? get thirdPlace {
    final String? raw = podium['3rd'] ?? podium['3'];
    return raw != null ? UserResolverService.resolve(raw) : null;
  }

  factory TournamentModel.fromJson(Map<String, dynamic> json) {
    final dynamic ev = json['event'] ?? json;
    final List<dynamic>? rawMatches = json['matches'] as List<dynamic>?;
    final List<dynamic>? rawParticipants = json['participants'] as List<dynamic>?;
    final dynamic rawPodium = json['podium'] ?? ev['podium'];

    Map<String, String> parsedPodium = <String, String>{};
    if (rawPodium is Map<String, dynamic>) {
      parsedPodium = rawPodium.map((k, v) => MapEntry(k, v.toString()));
    }

    final int pCount = (ev['participant_count'] as num?)?.toInt() ??
        (json['participant_count'] as num?)?.toInt() ??
        rawParticipants?.length ??
        0;
    final int mCount = (ev['match_count'] as num?)?.toInt() ??
        (json['match_count'] as num?)?.toInt() ??
        rawMatches?.length ??
        0;

    DateTime? parsedStart;
    final dynamic startVal = ev['start_time'] ?? ev['startTime'] ?? ev['timestamp'];
    if (startVal is num) {
      parsedStart = DateTime.fromMillisecondsSinceEpoch(startVal.toInt());
    } else if (startVal is String) {
      final int? epoch = int.tryParse(startVal);
      if (epoch != null) {
        parsedStart = DateTime.fromMillisecondsSinceEpoch(epoch);
      } else {
        parsedStart = DateTime.tryParse(startVal);
      }
    }

    return TournamentModel(
      eventId: ev['id']?.toString() ?? '',
      guildId: ev['guild_id']?.toString() ?? ev['guildId']?.toString() ??
          json['guild_id']?.toString() ?? json['guildId']?.toString() ?? '',
      title: ev['title']?.toString() ?? 'Wuxia Martial Tournament',
      description: ev['description']?.toString() ?? '',
      eventType: ev['event_type']?.toString() ?? json['event_type']?.toString() ?? 'tournament',
      format: ev['tournament_format']?.toString() ?? ev['format']?.toString() ?? json['format']?.toString() ?? '1v1',
      status: normalizeEventStatus(ev['status']?.toString(), 'active'),
      startTime: parsedStart,
      placementMode: ev['placement_mode']?.toString() ?? 'podium_only',
      maxLives: (ev['max_lives'] as num?)?.toInt() ?? 1,
      reward: ev['reward']?.toString(),
      bannerUrl: ev['banner_url']?.toString(),
      leaderId: ev['leader_id']?.toString(),
      leaderDisplay: ev['leader_display'] != null
          ? UserResolverService.resolve(ev['leader_display'])
          : (ev['leader_id'] != null ? UserResolverService.resolve(ev['leader_id']) : null),
      podium: parsedPodium,
      matches: rawMatches != null
          ? rawMatches.map((m) => TournamentMatchModel.fromJson(m as Map<String, dynamic>)).toList()
          : <TournamentMatchModel>[],
      participants: rawParticipants != null
          ? rawParticipants.map((p) => TournamentParticipantModel.fromJson(p as Map<String, dynamic>)).toList()
          : <TournamentParticipantModel>[],
      judges: (json['judges'] as List<dynamic>?)?.map((j) => j.toString()).toList() ?? <String>[],
      canManage: json['canManage'] == true,
      participantCount: pCount,
      matchCount: mCount,
      actionLogs: (json['action_logs'] as List<dynamic>?)
              ?.whereType<Map<String, dynamic>>()
              .toList() ??
          const <Map<String, dynamic>>[],
    );
  }
}
