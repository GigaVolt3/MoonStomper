import 'package:flutter/material.dart';
import '../core/services/user_resolver_service.dart';
import '../core/theme/app_colors.dart';

class InnerWaySlotModel {
  final String name;
  final String tier;

  const InnerWaySlotModel({
    this.name = 'None',
    this.tier = 'T0',
  });

  int get tierNumber {
    final Match? match = RegExp(r'(\d+)').firstMatch(tier);
    return match != null ? (int.tryParse(match.group(1)!) ?? 0) : 0;
  }

  factory InnerWaySlotModel.fromJson(dynamic json) {
    if (json is Map) {
      return InnerWaySlotModel(
        name: json['name']?.toString() ?? 'None',
        tier: json['tier']?.toString() ?? 'T0',
      );
    } else if (json is String && json.isNotEmpty) {
      return InnerWaySlotModel(name: json, tier: 'T0');
    }
    return const InnerWaySlotModel();
  }

  Map<String, dynamic> toJson() =>
      <String, dynamic>{'name': name, 'tier': tier};
}

class LeaveStatus {
  final bool isOnLeave;
  final String returnDate;
  final String reason;

  const LeaveStatus({
    this.isOnLeave = false,
    this.returnDate = '',
    this.reason = '',
  });

  factory LeaveStatus.fromJson(Map<String, dynamic> json) {
    return LeaveStatus(
      isOnLeave: json['on_leave'] == true || json['onLeave'] == true,
      returnDate: json['return_date']?.toString() ??
          json['returnDate']?.toString() ??
          '',
      reason: json['reason']?.toString() ?? '',
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'on_leave': isOnLeave,
        'return_date': returnDate,
        'reason': reason,
      };
}

class VacationStatus {
  final bool isOnVacation;
  final DateTime? startDate;
  final DateTime? endDate;
  final String durationRaw;
  final String reason;
  final bool isPrivate;

  const VacationStatus({
    this.isOnVacation = false,
    this.startDate,
    this.endDate,
    this.durationRaw = '',
    this.reason = '',
    this.isPrivate = false,
  });

  String get endDateFormatted => endDate != null
      ? '${endDate!.year}-${endDate!.month.toString().padLeft(2, '0')}-${endDate!.day.toString().padLeft(2, '0')}'
      : '—';

  String get startDateFormatted => startDate != null
      ? '${startDate!.year}-${startDate!.month.toString().padLeft(2, '0')}-${startDate!.day.toString().padLeft(2, '0')}'
      : '—';

  factory VacationStatus.fromJson(Map<String, dynamic> json) {
    return VacationStatus(
      isOnVacation: json['on_vacation'] == true ||
          json['onVacation'] == true ||
          json['is_active'] == true ||
          json['isOnVacation'] == true ||
          json['active'] == true,
      startDate: json['start_date'] != null
          ? DateTime.tryParse(json['start_date'].toString())
          : null,
      endDate: json['end_date'] != null
          ? DateTime.tryParse(json['end_date'].toString())
          : null,
      durationRaw: json['duration_raw']?.toString() ?? '',
      reason: json['reason']?.toString() ?? '',
      isPrivate: json['is_private'] == true || json['isPrivate'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'on_vacation': isOnVacation,
      'is_active': isOnVacation,
      'start_date': startDate?.toIso8601String(),
      'end_date': endDate?.toIso8601String(),
      'duration_raw': durationRaw,
      'reason': reason,
      'is_private': isPrivate,
    };
  }
}

class ProfileModel {
  final String userId;
  final String discordUsername;
  final String gameUsername;
  final String gameUid;
  final String bio;
  final String sect;
  final String primaryWeapon;
  final String secondaryWeapon;
  final Map<String, InnerWaySlotModel> innerWaysMap;
  final List<String> innerWays;
  final List<String> partners;
  final List<String> disciples;
  final String avatar;
  final String avatarSource;
  final String avatarResolvedSource;
  final String discordAvatar;
  final String wwmAvatar;
  final bool wwmLinked;
  final VacationStatus vacation;
  final LeaveStatus leaveStatus;
  final Map<String, dynamic> relationships;
  final int level;
  final int redeemCodesUsed;

  const ProfileModel({
    required this.userId,
    this.discordUsername = '',
    this.gameUsername = '',
    this.gameUid = '',
    this.bio = '',
    this.sect = 'Wanderer',
    this.primaryWeapon = 'Sword',
    this.secondaryWeapon = 'Spear',
    this.innerWaysMap = const <String, InnerWaySlotModel>{
      'slot_1': InnerWaySlotModel(),
      'slot_2': InnerWaySlotModel(),
      'slot_3': InnerWaySlotModel(),
      'slot_4': InnerWaySlotModel(),
    },
    this.innerWays = const <String>['', '', '', ''],
    this.partners = const <String>[],
    this.disciples = const <String>[],
    this.avatar = '',
    this.avatarSource = 'auto',
    this.avatarResolvedSource = '',
    this.discordAvatar = '',
    this.wwmAvatar = '',
    this.wwmLinked = false,
    this.vacation = const VacationStatus(),
    this.leaveStatus = const LeaveStatus(),
    this.relationships = const <String, dynamic>{},
    this.level = 1,
    this.redeemCodesUsed = 0,
  });

  int get highestTier {
    int maxT = 0;
    for (final InnerWaySlotModel slot in innerWaysMap.values) {
      if (slot.tierNumber > maxT) {
        maxT = slot.tierNumber;
      }
    }
    return maxT;
  }

  String get realmName {
    const List<String> realms = <String>[
      'Mortal Wanderer',
      'Qi Condensation',
      'Foundation Establishment',
      'Core Formation',
      'Nascent Soul',
      'Soul Transformation',
      'Ascended Immortal',
    ];
    return realms[highestTier.clamp(0, 6)];
  }

  Color get tierColor {
    switch (highestTier) {
      case 6:
        return AppColors.crimson;
      case 5:
        return AppColors.orange;
      case 4:
        return AppColors.gold;
      case 3:
        return AppColors.violet;
      case 2:
        return AppColors.azure;
      case 1:
        return AppColors.jade;
      default:
        return AppColors.textMutedDark;
    }
  }

  LeaveStatus get leave => leaveStatus;

  factory ProfileModel.fromJson(Map<String, dynamic> rawJson) {
    final Map<String, dynamic> json =
        (rawJson['profile'] is Map<String, dynamic>)
            ? (rawJson['profile'] as Map<String, dynamic>)
            : rawJson;

    final dynamic rawInnerWays = json['inner_ways'] ?? json['innerWays'];
    final Map<String, InnerWaySlotModel> parsedMap =
        <String, InnerWaySlotModel>{
      'slot_1': const InnerWaySlotModel(),
      'slot_2': const InnerWaySlotModel(),
      'slot_3': const InnerWaySlotModel(),
      'slot_4': const InnerWaySlotModel(),
    };
    final List<String> parsedNames = <String>['', '', '', ''];

    if (rawInnerWays is List<dynamic>) {
      for (int i = 0; i < 4 && i < rawInnerWays.length; i++) {
        final slot = InnerWaySlotModel.fromJson(rawInnerWays[i]);
        parsedMap['slot_${i + 1}'] = slot;
        parsedNames[i] = slot.name == 'None' ? '' : slot.name;
      }
    } else if (rawInnerWays is Map<String, dynamic>) {
      for (int i = 0; i < 4; i++) {
        final key = 'slot_${i + 1}';
        final slot = InnerWaySlotModel.fromJson(rawInnerWays[key]);
        parsedMap[key] = slot;
        parsedNames[i] = slot.name == 'None' ? '' : slot.name;
      }
    } else if (rawInnerWays is Map) {
      for (int i = 0; i < 4; i++) {
        final key = 'slot_${i + 1}';
        final slot = InnerWaySlotModel.fromJson(rawInnerWays[key]);
        parsedMap[key] = slot;
        parsedNames[i] = slot.name == 'None' ? '' : slot.name;
      }
    }

    final dynamic rawVacation = json['vacation'] ?? rawJson['vacation'];
    final VacationStatus vacationStatus;
    if (rawVacation is Map<String, dynamic>) {
      vacationStatus = VacationStatus.fromJson(rawVacation);
    } else if (rawJson['onVacation'] == true ||
        rawJson['on_vacation'] == true ||
        rawJson['onLeave'] == true) {
      vacationStatus = const VacationStatus(isOnVacation: true);
    } else {
      vacationStatus = const VacationStatus();
    }

    final dynamic rawLeave =
        json['leave_status'] ?? json['leaveStatus'] ?? rawJson['leave_status'];
    final LeaveStatus leaveStatus;
    if (rawLeave is Map<String, dynamic>) {
      leaveStatus = LeaveStatus.fromJson(rawLeave);
    } else if (rawJson['onLeave'] == true || rawJson['on_leave'] == true) {
      leaveStatus = const LeaveStatus(isOnLeave: true);
    } else {
      leaveStatus = const LeaveStatus();
    }

    final dynamic rawLoadout = json['loadout'] ?? rawJson['loadout'];
    String? primaryW;
    String? secondaryW;
    if (rawLoadout is Map<String, dynamic>) {
      primaryW = rawLoadout['primary']?.toString();
      secondaryW = rawLoadout['secondary']?.toString();
    }
    primaryW ??= json['primary_weapon']?.toString() ??
        json['primaryWeapon']?.toString() ??
        rawJson['primary_weapon']?.toString();
    secondaryW ??= json['secondary_weapon']?.toString() ??
        json['secondaryWeapon']?.toString() ??
        rawJson['secondary_weapon']?.toString();

    final List<String> parsedPartners = <String>[];
    final dynamic rawPartners = json['partners'] ?? rawJson['partners'];
    if (rawPartners is List) {
      for (final dynamic p in rawPartners) {
        if (p != null) parsedPartners.add(p.toString());
      }
    }

    final List<String> parsedDisciples = <String>[];
    final dynamic rawDisciples = json['disciples'] ?? rawJson['disciples'];
    if (rawDisciples is List) {
      for (final dynamic d in rawDisciples) {
        if (d != null) parsedDisciples.add(d.toString());
      }
    }

    final String uId = json['userId']?.toString() ??
        rawJson['userId']?.toString() ??
        json['user_id']?.toString() ??
        json['id']?.toString() ??
        '';

    final String dName = json['username']?.toString() ??
        rawJson['username']?.toString() ??
        json['discordName']?.toString() ??
        '';

    final String gUser = json['game_username']?.toString() ??
        json['gameUsername']?.toString() ??
        rawJson['game_username']?.toString() ??
        '';

    final String gUid = json['game_uid']?.toString() ??
        json['gameUid']?.toString() ??
        rawJson['game_uid']?.toString() ??
        rawJson['gameUid']?.toString() ??
        '';

    if (uId.isNotEmpty) {
      UserResolverService.registerUser(
        userId: uId,
        ign: gUser,
        username: dName,
        gameUid: gUid,
      );
    }

    final dynamic rawRedeemCodesUsed = rawJson['redeemCodesUsed'] ??
        json['redeemCodesUsed'] ??
        rawJson['redeem_codes_used'] ??
        json['redeem_codes_used'];

    return ProfileModel(
      userId: uId,
      discordUsername: dName,
      gameUsername: gUser,
      gameUid: gUid,
      bio: json['bio']?.toString() ?? '',
      sect:
          json['sect']?.toString() ?? rawJson['sect']?.toString() ?? 'Wanderer',
      primaryWeapon: primaryW?.isNotEmpty == true ? primaryW! : 'Sword',
      secondaryWeapon: secondaryW?.isNotEmpty == true ? secondaryW! : 'Spear',
      innerWaysMap: parsedMap,
      innerWays: parsedNames,
      partners: parsedPartners,
      disciples: parsedDisciples,
      avatar: json['avatar']?.toString() ?? rawJson['avatar']?.toString() ?? '',
      avatarSource: json['avatar_source']?.toString() ??
          rawJson['avatar_source']?.toString() ??
          'auto',
      avatarResolvedSource: json['avatar_resolved_source']?.toString() ??
          rawJson['avatar_resolved_source']?.toString() ??
          '',
      discordAvatar: (json['avatar_options'] is Map
              ? (json['avatar_options'] as Map)['discord']?.toString()
              : null) ??
          rawJson['avatar_discord']?.toString() ??
          '',
      wwmAvatar: (json['avatar_options'] is Map
              ? (json['avatar_options'] as Map)['wwm']?.toString()
              : null) ??
          rawJson['avatar_wwm']?.toString() ??
          '',
      wwmLinked: (json['avatar_options'] is Map
              ? (json['avatar_options'] as Map)['wwm_linked'] == true
              : null) ??
          rawJson['wwm_linked'] == true,
      vacation: vacationStatus,
      leaveStatus: leaveStatus,
      relationships: (json['relationships'] as Map<String, dynamic>?) ??
          const <String, dynamic>{},
      level: (json['level'] as num?)?.toInt() ?? 1,
      redeemCodesUsed: rawRedeemCodesUsed is num
          ? rawRedeemCodesUsed.toInt()
          : int.tryParse(rawRedeemCodesUsed?.toString() ?? '') ?? 0,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'userId': userId,
      'game_username': gameUsername,
      'game_uid': gameUid,
      'bio': bio,
      'sect': sect,
      'primary_weapon': primaryWeapon,
      'secondary_weapon': secondaryWeapon,
      'loadout': <String, dynamic>{
        'primary': primaryWeapon,
        'secondary': secondaryWeapon,
      },
      'inner_ways': innerWaysMap.map((k, v) => MapEntry(k, v.toJson())),
      'partners': partners,
      'disciples': disciples,
      'avatar': avatar,
      'avatar_source': avatarSource,
      'vacation': vacation.toJson(),
      'leave_status': leaveStatus.toJson(),
      'relationships': relationships,
      'level': level,
      'redeemCodesUsed': redeemCodesUsed,
    };
  }
}
