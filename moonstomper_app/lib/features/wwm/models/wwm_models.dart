// Tolerant JSON helpers for the WWM API models. Unknown fields are ignored,
// numbers may arrive as int/double/string, and ids may be int or string.

String _str(dynamic value, [String fallback = '']) {
  if (value == null) return fallback;
  final String s = value.toString();
  return s;
}

String? _strOrNull(dynamic value) {
  if (value == null) return null;
  return value.toString();
}

int _int(dynamic value, [int fallback = 0]) {
  if (value == null) return fallback;
  if (value is int) return value;
  if (value is num) return value.toInt();
  if (value is String) {
    final String trimmed = value.trim();
    if (trimmed.isEmpty) return fallback;
    return int.tryParse(trimmed) ?? double.tryParse(trimmed)?.toInt() ?? fallback;
  }
  return fallback;
}

double _double(dynamic value, [double fallback = 0]) {
  if (value == null) return fallback;
  if (value is num) return value.toDouble();
  if (value is String) {
    final String trimmed = value.trim();
    if (trimmed.isEmpty) return fallback;
    return double.tryParse(trimmed) ?? fallback;
  }
  return fallback;
}

double? _doubleOrNull(dynamic value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  if (value is String) {
    final String trimmed = value.trim();
    if (trimmed.isEmpty) return null;
    return double.tryParse(trimmed);
  }
  return null;
}

num? _numOrNull(dynamic value) {
  if (value == null) return null;
  if (value is num) return value;
  if (value is String) {
    final String trimmed = value.trim();
    if (trimmed.isEmpty) return null;
    return num.tryParse(trimmed);
  }
  return null;
}

String? _stringOrNull(dynamic value) {
  if (value == null) return null;
  if (value is String) {
    final String trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }
  if (value is num || value is bool) return value.toString();
  return null;
}

bool _bool(dynamic value, [bool fallback = false]) {
  if (value == null) return fallback;
  if (value is bool) return value;
  if (value is num) return value != 0;
  if (value is String) {
    final String lower = value.trim().toLowerCase();
    if (lower == 'true' || lower == '1' || lower == 'yes') return true;
    if (lower == 'false' || lower == '0' || lower == 'no') return false;
  }
  return fallback;
}

DateTime? _date(dynamic value) {
  if (value == null) return null;
  if (value is DateTime) return value;
  if (value is num) {
    final int raw = value.toInt();
    if (raw <= 0) return null;
    // Values past ~2001-09 in milliseconds are far larger than seconds.
    return DateTime.fromMillisecondsSinceEpoch(
      raw > 100000000000 ? raw : raw * 1000,
      isUtc: true,
    );
  }
  final String text = value.toString().trim();
  if (text.isEmpty) return null;
  final DateTime? direct = DateTime.tryParse(text);
  if (direct != null) return direct;
  final num? numeric = num.tryParse(text);
  if (numeric != null) return _date(numeric);
  return null;
}

Map<String, dynamic> _map(dynamic value) {
  if (value is Map<String, dynamic>) return value;
  if (value is Map) return Map<String, dynamic>.from(value);
  return <String, dynamic>{};
}

Map<String, dynamic>? _mapOrNull(dynamic value) {
  if (value is Map<String, dynamic>) return value;
  if (value is Map) return Map<String, dynamic>.from(value);
  return null;
}

List<Map<String, dynamic>> _mapList(dynamic value) {
  if (value is! List) return const <Map<String, dynamic>>[];
  return value
      .whereType<Map>()
      .map((Map e) => Map<String, dynamic>.from(e))
      .toList(growable: false);
}

List<String> _stringList(dynamic value) {
  if (value is! List) return const <String>[];
  return value
      .where((dynamic e) => e != null)
      .map((dynamic e) => e.toString())
      .toList(growable: false);
}

class WwmNamedIcon {
  final String id;
  final String name;
  final String iconUrl;

  const WwmNamedIcon({
    this.id = '',
    this.name = '',
    this.iconUrl = '',
  });

  factory WwmNamedIcon.fromJson(Map<String, dynamic> json) {
    return WwmNamedIcon(
      id: _str(json['id']),
      name: _str(json['name']),
      iconUrl: _str(json['iconUrl'] ?? json['icon_url'] ?? json['icon']),
    );
  }
}

class WwmLink {
  final String roleId;
  final String roleName;
  final int level;
  final WwmNamedIcon school;
  final String avatarUrl;
  final double playTimeHours;
  final int daysInJianghu;
  final int martialMastery;
  final int eleganceScore;
  final DateTime? lastFetchAt;
  final String lastFetchStatus;

  const WwmLink({
    this.roleId = '',
    this.roleName = '',
    this.level = 0,
    this.school = const WwmNamedIcon(),
    this.avatarUrl = '',
    this.playTimeHours = 0,
    this.daysInJianghu = 0,
    this.martialMastery = 0,
    this.eleganceScore = 0,
    this.lastFetchAt,
    this.lastFetchStatus = '',
  });

  factory WwmLink.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? school = _mapOrNull(json['school']);
    return WwmLink(
      roleId: _str(json['roleId'] ?? json['role_id']),
      roleName: _str(json['roleName'] ?? json['role_name']),
      level: _int(json['level']),
      school: school != null
          ? WwmNamedIcon.fromJson(school)
          : const WwmNamedIcon(),
      avatarUrl: _str(json['avatarUrl'] ?? json['avatar_url']),
      playTimeHours: _double(json['playTimeHours'] ?? json['play_time_hours']),
      daysInJianghu: _int(json['daysInJianghu'] ?? json['days_in_jianghu']),
      martialMastery: _int(json['martialMastery'] ?? json['martial_mastery']),
      eleganceScore: _int(json['eleganceScore'] ?? json['elegance_score']),
      lastFetchAt: _date(json['lastFetchAt'] ?? json['last_fetch_at']),
      lastFetchStatus: _str(
        json['lastFetchStatus'] ?? json['last_fetch_status'],
      ),
    );
  }
}

class WwmMeta {
  final String bundleSha;
  final DateTime? bundleFetchedAt;
  final int buildCount;
  final String engineVersion;
  final String? previousBundleSha;
  final DateTime? recalculatedAt;

  const WwmMeta({
    this.bundleSha = '',
    this.bundleFetchedAt,
    this.buildCount = 0,
    this.engineVersion = '',
    this.previousBundleSha,
    this.recalculatedAt,
  });

  factory WwmMeta.fromJson(Map<String, dynamic> json) {
    return WwmMeta(
      bundleSha: _str(json['bundleSha'] ?? json['bundle_sha']),
      bundleFetchedAt:
          _date(json['bundleFetchedAt'] ?? json['bundle_fetched_at']),
      buildCount: _int(json['buildCount'] ?? json['build_count']),
      engineVersion: _str(json['engineVersion'] ?? json['engine_version']),
      previousBundleSha: _stringOrNull(
        json['previousBundleSha'] ?? json['previous_bundle_sha'],
      ),
      recalculatedAt:
          _date(json['recalculatedAt'] ?? json['recalculated_at']),
    );
  }
}

class WwmMatchedBuild {
  final String id;
  final String name;
  final String pathId;
  final String url;

  const WwmMatchedBuild({
    this.id = '',
    this.name = '',
    this.pathId = '',
    this.url = '',
  });

  factory WwmMatchedBuild.fromJson(Map<String, dynamic> json) {
    return WwmMatchedBuild(
      id: _str(json['id']),
      name: _str(json['name']),
      pathId: _str(json['pathId'] ?? json['path_id']),
      url: _str(json['url']),
    );
  }
}

class WwmGearRarity {
  final int slot;
  final int star;

  const WwmGearRarity({this.slot = 0, this.star = 0});

  factory WwmGearRarity.fromJson(Map<String, dynamic> json) {
    return WwmGearRarity(
      slot: _int(json['slot']),
      star: _int(json['star']),
    );
  }
}

class WwmCardBuilder {
  static WwmNamedIcon icon(dynamic value) {
    final Map<String, dynamic>? map = _mapOrNull(value);
    return map != null ? WwmNamedIcon.fromJson(map) : const WwmNamedIcon();
  }
}

class WwmBuildCard {
  final String id;
  final int rank;
  final String label;
  final bool isCurrent;
  final bool pinned;
  final bool isNew;
  final DateTime? firstSeen;
  final DateTime? lastSeen;
  final int timesSeen;
  final double? dps;
  final String? dpsReason;
  final num? gearScore;
  final WwmMatchedBuild? matchedBuild;
  final double matchConfidence;
  final String matchMethod;
  final WwmNamedIcon martialMain;
  final WwmNamedIcon martialSub;
  final List<WwmNamedIcon> innerWays;
  final List<WwmNamedIcon> mysticSkills;
  final List<WwmGearRarity> gearRarities;

  const WwmBuildCard({
    this.id = '',
    this.rank = 0,
    this.label = '',
    this.isCurrent = false,
    this.pinned = false,
    this.isNew = false,
    this.firstSeen,
    this.lastSeen,
    this.timesSeen = 0,
    this.dps,
    this.dpsReason,
    this.gearScore,
    this.matchedBuild,
    this.matchConfidence = 0,
    this.matchMethod = '',
    this.martialMain = const WwmNamedIcon(),
    this.martialSub = const WwmNamedIcon(),
    this.innerWays = const <WwmNamedIcon>[],
    this.mysticSkills = const <WwmNamedIcon>[],
    this.gearRarities = const <WwmGearRarity>[],
  });

  factory WwmBuildCard.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? matched = _mapOrNull(json['matchedBuild'] ?? json['matched_build']);
    return WwmBuildCard(
      id: _str(json['id']),
      rank: _int(json['rank']),
      label: _str(json['label']),
      isCurrent: _bool(json['isCurrent'] ?? json['is_current']),
      pinned: _bool(json['pinned']),
      isNew: _bool(json['isNew'] ?? json['is_new']),
      firstSeen: _date(json['firstSeen'] ?? json['first_seen']),
      lastSeen: _date(json['lastSeen'] ?? json['last_seen']),
      timesSeen: _int(json['timesSeen'] ?? json['times_seen']),
      dps: _doubleOrNull(json['dps']),
      dpsReason: _strOrNull(json['dpsReason'] ?? json['dps_reason']),
      gearScore: _numOrNull(json['gearScore'] ?? json['gear_score']),
      matchedBuild: matched != null ? WwmMatchedBuild.fromJson(matched) : null,
      matchConfidence: _double(json['matchConfidence'] ?? json['match_confidence']),
      matchMethod: _str(json['matchMethod'] ?? json['match_method']),
      martialMain: WwmCardBuilder.icon(json['martialMain'] ?? json['martial_main']),
      martialSub: WwmCardBuilder.icon(json['martialSub'] ?? json['martial_sub']),
      innerWays: _mapList(json['innerWays'] ?? json['inner_ways'])
          .map(WwmNamedIcon.fromJson)
          .toList(growable: false),
      mysticSkills: _mapList(json['mysticSkills'] ?? json['mystic_skills'])
          .map(WwmNamedIcon.fromJson)
          .toList(growable: false),
      gearRarities: _mapList(json['gearRarities'] ?? json['gear_rarities'])
          .map(WwmGearRarity.fromJson)
          .toList(growable: false),
    );
  }
}

class WwmBreakdown {
  final double critRate;
  final double affinityRate;
  final double abrasionRate;
  final double normalRate;
  final double penetrationMult;
  final double dmgBonus;
  final double avgHit;
  final double rotationSeconds;

  const WwmBreakdown({
    this.critRate = 0,
    this.affinityRate = 0,
    this.abrasionRate = 0,
    this.normalRate = 0,
    this.penetrationMult = 0,
    this.dmgBonus = 0,
    this.avgHit = 0,
    this.rotationSeconds = 0,
  });

  factory WwmBreakdown.fromJson(Map<String, dynamic> json) {
    return WwmBreakdown(
      critRate: _double(json['critRate'] ?? json['crit_rate']),
      affinityRate: _double(json['affinityRate'] ?? json['affinity_rate']),
      abrasionRate: _double(json['abrasionRate'] ?? json['abrasion_rate']),
      normalRate: _double(json['normalRate'] ?? json['normal_rate']),
      penetrationMult:
          _double(json['penetrationMult'] ?? json['penetration_mult']),
      dmgBonus: _double(json['dmgBonus'] ?? json['dmg_bonus']),
      avgHit: _double(json['avgHit'] ?? json['avg_hit']),
      rotationSeconds:
          _double(json['rotationSeconds'] ?? json['rotation_seconds']),
    );
  }
}

class WwmAttr {
  final String key;
  final String label;
  final double value;
  final bool known;

  const WwmAttr({
    this.key = '',
    this.label = '',
    this.value = 0,
    this.known = true,
  });

  factory WwmAttr.fromJson(Map<String, dynamic> json) {
    return WwmAttr(
      key: _str(json['key']),
      label: _str(json['label']),
      value: _double(json['value']),
      known: _bool(json['known'], true),
    );
  }
}

class WwmAffix {
  final String affixId;
  final String key;
  final String label;
  final double value;
  final double rollQuality;
  final int tier;
  final bool known;
  final String kind;

  const WwmAffix({
    this.affixId = '',
    this.key = '',
    this.label = '',
    this.value = 0,
    this.rollQuality = 0,
    this.tier = 0,
    this.known = true,
    this.kind = '',
  });

  factory WwmAffix.fromJson(Map<String, dynamic> json) {
    return WwmAffix(
      affixId: _str(json['affixId'] ?? json['affix_id']),
      key: _str(json['key']),
      label: _str(json['label']),
      value: _double(json['value']),
      rollQuality: _double(json['rollQuality'] ?? json['roll_quality']),
      tier: _int(json['tier']),
      known: _bool(json['known'], true),
      kind: _str(json['kind']),
    );
  }
}

class WwmGearPiece {
  final int slot;
  final String slotName;
  final String itemId;
  final int star;
  final String iconUrl;
  final double durability;
  final List<WwmAttr> baseAttrs;
  final List<WwmAffix> affixes;

  const WwmGearPiece({
    this.slot = 0,
    this.slotName = '',
    this.itemId = '',
    this.star = 0,
    this.iconUrl = '',
    this.durability = 0,
    this.baseAttrs = const <WwmAttr>[],
    this.affixes = const <WwmAffix>[],
  });

  factory WwmGearPiece.fromJson(Map<String, dynamic> json) {
    return WwmGearPiece(
      slot: _int(json['slot']),
      slotName: _str(json['slotName'] ?? json['slot_name']),
      itemId: _str(json['itemId'] ?? json['item_id']),
      star: _int(json['star']),
      iconUrl: _str(json['iconUrl'] ?? json['icon_url'] ?? json['icon']),
      durability: _double(json['durability']),
      baseAttrs: _mapList(json['baseAttrs'] ?? json['base_attrs'])
          .map(WwmAttr.fromJson)
          .toList(growable: false),
      affixes: _mapList(json['affixes'])
          .map(WwmAffix.fromJson)
          .toList(growable: false),
    );
  }
}

class WwmCandidate {
  final String id;
  final String name;
  final double confidence;

  const WwmCandidate({
    this.id = '',
    this.name = '',
    this.confidence = 0,
  });

  factory WwmCandidate.fromJson(Map<String, dynamic> json) {
    return WwmCandidate(
      id: _str(json['id']),
      name: _str(json['name']),
      confidence: _double(json['confidence']),
    );
  }
}

class WwmBuildDetail extends WwmBuildCard {
  final WwmBreakdown? breakdown;
  final Map<String, num> stats;
  final List<WwmGearPiece> gear;
  final List<WwmCandidate> candidates;
  final List<String> notes;
  final String bundleSha;

  const WwmBuildDetail({
    super.id,
    super.rank,
    super.label,
    super.isCurrent,
    super.pinned,
    super.isNew,
    super.firstSeen,
    super.lastSeen,
    super.timesSeen,
    super.dps,
    super.dpsReason,
    super.gearScore,
    super.matchedBuild,
    super.matchConfidence,
    super.matchMethod,
    super.martialMain,
    super.martialSub,
    super.innerWays,
    super.mysticSkills,
    super.gearRarities,
    this.breakdown,
    this.stats = const <String, num>{},
    this.gear = const <WwmGearPiece>[],
    this.candidates = const <WwmCandidate>[],
    this.notes = const <String>[],
    this.bundleSha = '',
  });

  /// Detail as a plain card (same data).
  WwmBuildCard get card => WwmBuildCard(
        id: id,
        rank: rank,
        label: label,
        isCurrent: isCurrent,
        pinned: pinned,
        isNew: isNew,
        firstSeen: firstSeen,
        lastSeen: lastSeen,
        timesSeen: timesSeen,
        dps: dps,
        dpsReason: dpsReason,
        gearScore: gearScore,
        matchedBuild: matchedBuild,
        matchConfidence: matchConfidence,
        matchMethod: matchMethod,
        martialMain: martialMain,
        martialSub: martialSub,
        innerWays: innerWays,
        mysticSkills: mysticSkills,
        gearRarities: gearRarities,
      );

  factory WwmBuildDetail.fromJson(Map<String, dynamic> json) {
    final WwmBuildCard base = WwmBuildCard.fromJson(json);
    final Map<String, dynamic>? breakdownMap =
        _mapOrNull(json['breakdown']);
    final Map<String, dynamic> rawStats = _map(json['stats']);
    final Map<String, num> stats = <String, num>{};
    rawStats.forEach((String key, dynamic value) {
      if (value is num) {
        stats[key] = value;
      } else if (value is String) {
        final num? parsed = num.tryParse(value);
        if (parsed != null) stats[key] = parsed;
      }
    });
    return WwmBuildDetail(
      id: base.id,
      rank: base.rank,
      label: base.label,
      isCurrent: base.isCurrent,
      pinned: base.pinned,
      isNew: base.isNew,
      firstSeen: base.firstSeen,
      lastSeen: base.lastSeen,
      timesSeen: base.timesSeen,
      dps: base.dps,
      dpsReason: base.dpsReason,
      gearScore: base.gearScore,
      matchedBuild: base.matchedBuild,
      matchConfidence: base.matchConfidence,
      matchMethod: base.matchMethod,
      martialMain: base.martialMain,
      martialSub: base.martialSub,
      innerWays: base.innerWays,
      mysticSkills: base.mysticSkills,
      gearRarities: base.gearRarities,
      breakdown: breakdownMap != null ? WwmBreakdown.fromJson(breakdownMap) : null,
      stats: Map<String, num>.unmodifiable(stats),
      gear: _mapList(json['gear'])
          .map(WwmGearPiece.fromJson)
          .toList(growable: false),
      candidates: _mapList(json['candidates'])
          .map(WwmCandidate.fromJson)
          .toList(growable: false),
      notes: _stringList(json['notes']),
      bundleSha: _str(json['bundleSha'] ?? json['bundle_sha']),
    );
  }
}

class WwmSnapshotResult {
  final WwmBuildCard build;
  final bool isNewBuild;
  final int rank;

  const WwmSnapshotResult({
    required this.build,
    this.isNewBuild = false,
    this.rank = 0,
  });

  factory WwmSnapshotResult.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? build = _mapOrNull(json['build']);
    return WwmSnapshotResult(
      build: build != null ? WwmBuildCard.fromJson(build) : const WwmBuildCard(),
      isNewBuild: _bool(json['isNewBuild'] ?? json['is_new_build']),
      rank: _int(json['rank']),
    );
  }
}

class WwmBuildsResponse {
  final WwmLink? link;
  final WwmMeta meta;
  final List<WwmBuildCard> builds;

  const WwmBuildsResponse({
    this.link,
    this.meta = const WwmMeta(),
    this.builds = const <WwmBuildCard>[],
  });

  factory WwmBuildsResponse.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? link = _mapOrNull(json['link']);
    final Map<String, dynamic>? meta = _mapOrNull(json['meta']);
    return WwmBuildsResponse(
      link: link != null ? WwmLink.fromJson(link) : null,
      meta: meta != null ? WwmMeta.fromJson(meta) : const WwmMeta(),
      builds: _mapList(json['builds'])
          .map(WwmBuildCard.fromJson)
          .toList(growable: false),
    );
  }
}
