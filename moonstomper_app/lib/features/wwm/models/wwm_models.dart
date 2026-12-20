// Tolerant JSON helpers for the WWM API models. Unknown fields are ignored,
// numbers may arrive as int/double/string, and ids may be int or string.

String _str(dynamic value, [String fallback = '']) {
  if (value == null) return fallback;
  final String s = value.toString();
  return s;
}

int _int(dynamic value, [int fallback = 0]) {
  if (value == null) return fallback;
  if (value is int) return value;
  if (value is num) return value.toInt();
  if (value is String) {
    final String trimmed = value.trim();
    if (trimmed.isEmpty) return fallback;
    return int.tryParse(trimmed) ??
        double.tryParse(trimmed)?.toInt() ??
        fallback;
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
  final String? tier;

  const WwmNamedIcon({
    this.id = '',
    this.name = '',
    this.iconUrl = '',
    this.tier,
  });

  factory WwmNamedIcon.fromJson(Map<String, dynamic> json) {
    return WwmNamedIcon(
      id: _str(json['id']),
      name: _str(json['name']),
      iconUrl: _str(json['iconUrl'] ?? json['icon_url'] ?? json['icon']),
      tier: _stringOrNull(json['tier']),
    );
  }
}

class WwmInnerWay {
  final String name;
  final String? tier;
  const WwmInnerWay({this.name = '', this.tier});
  factory WwmInnerWay.fromJson(Map<String, dynamic> json) => WwmInnerWay(
        name: _str(json['name']),
        tier: _stringOrNull(json['tier']),
      );
  Map<String, dynamic> toJson() =>
      <String, dynamic>{'name': name, 'tier': tier};
}

class WwmStatEntry {
  final String label;
  final String value;
  const WwmStatEntry({this.label = '', this.value = ''});
  factory WwmStatEntry.fromJson(Map<String, dynamic> json) => WwmStatEntry(
        label: _str(json['label'] ?? json['name']),
        value: _str(json['value']),
      );
  Map<String, dynamic> toJson() =>
      <String, dynamic>{'label': label, 'value': value};
}

class WwmBreakdownRow {
  final String label;
  final double? damage;
  final double? dps;
  final double? share;
  const WwmBreakdownRow({this.label = '', this.damage, this.dps, this.share});
  factory WwmBreakdownRow.fromJson(Map<String, dynamic> json) =>
      WwmBreakdownRow(
        label: _str(json['label'] ?? json['name'] ?? json['skill']),
        damage: _doubleOrNull(json['damage']),
        dps: _doubleOrNull(json['dps']),
        share: _doubleOrNull(json['share']),
      );
  Map<String, dynamic> toJson() => <String, dynamic>{
        'label': label,
        'damage': damage,
        'dps': dps,
        'share': share,
      };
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
      school:
          school != null ? WwmNamedIcon.fromJson(school) : const WwmNamedIcon(),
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
  final DateTime? bundleFetchedAt;
  final int buildCount;
  final String engineVersion;
  final DateTime? recalculatedAt;
  final String? siteVersion;

  const WwmMeta({
    this.bundleFetchedAt,
    this.buildCount = 0,
    this.engineVersion = '',
    this.recalculatedAt,
    this.siteVersion,
  });

  factory WwmMeta.fromJson(Map<String, dynamic> json) {
    return WwmMeta(
      bundleFetchedAt:
          _date(json['bundleFetchedAt'] ?? json['bundle_fetched_at']),
      buildCount: _int(json['buildCount'] ?? json['build_count']),
      engineVersion: _str(json['engineVersion'] ?? json['engine_version']),
      recalculatedAt: _date(json['recalculatedAt'] ?? json['recalculated_at']),
      siteVersion: _stringOrNull(json['siteVersion']),
    );
  }
}

class WwmMatchedBuild {
  final String id;
  final String name;
  final String pathId;
  final String url;
  final String? path;
  final String? rotation;

  const WwmMatchedBuild({
    this.id = '',
    this.name = '',
    this.pathId = '',
    this.url = '',
    this.path,
    this.rotation,
  });

  factory WwmMatchedBuild.fromJson(Map<String, dynamic> json) {
    final String pathVal = _str(json['path']);
    return WwmMatchedBuild(
      id: _str(json['id']),
      name: _str(json['name']),
      pathId: _str(json['pathId'] ?? json['path_id'] ?? pathVal),
      url: _str(json['url']),
      path: _stringOrNull(json['path'] ?? json['pathId'] ?? json['path_id']),
      rotation: _stringOrNull(json['rotation'] ?? json['rotationName']),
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
  final String name;
  final bool isCurrent;
  final bool pinned;
  final bool isNew;
  final DateTime? firstSeen;
  final DateTime? lastSeen;
  final int timesSeen;
  final double? dps;
  final num? gearScore;
  final WwmMatchedBuild? matchedBuild;
  final WwmNamedIcon martialMain;
  final WwmNamedIcon martialSub;
  final List<WwmNamedIcon> innerWays;
  final List<WwmGearRarity> gearRarities;
  // Site-calculator result fields (contract result object, flat or nested).
  final double? graduationRate;
  final String? buildName;
  final String? rotationName;
  final String? path;
  final List<String> martialArts;
  final List<WwmInnerWay> innerWaysDetailed;
  final List<String> notices;
  final List<WwmStatEntry> statEntries;
  final List<WwmBreakdownRow> breakdownRows;
  final String? siteVersion;
  final String? recipeVersion;
  final DateTime? calculatedAt;

  /// Setup selections in effect when this build was calculated
  /// (breakthrough/food/script/divinecraft/arsenal/sets), when known.
  final Map<String, dynamic> setupOptions;

  const WwmBuildCard({
    this.id = '',
    this.rank = 0,
    this.label = '',
    this.name = '',
    this.isCurrent = false,
    this.pinned = false,
    this.isNew = false,
    this.firstSeen,
    this.lastSeen,
    this.timesSeen = 0,
    this.dps,
    this.gearScore,
    this.matchedBuild,
    this.martialMain = const WwmNamedIcon(),
    this.martialSub = const WwmNamedIcon(),
    this.innerWays = const <WwmNamedIcon>[],
    this.gearRarities = const <WwmGearRarity>[],
    this.graduationRate,
    this.buildName,
    this.rotationName,
    this.path,
    this.martialArts = const <String>[],
    this.innerWaysDetailed = const <WwmInnerWay>[],
    this.notices = const <String>[],
    this.statEntries = const <WwmStatEntry>[],
    this.breakdownRows = const <WwmBreakdownRow>[],
    this.siteVersion,
    this.recipeVersion,
    this.calculatedAt,
    this.setupOptions = const <String, dynamic>{},
  });

  String get displayName {
    if (label.trim().isNotEmpty) return label;
    if (name.trim().isNotEmpty) return name;
    if ((buildName ?? '').trim().isNotEmpty) return buildName!;
    final String m = matchedBuild?.name ?? '';
    if (m.trim().isNotEmpty) return m;
    return rank > 0 ? 'Build #$rank' : 'Build';
  }

  factory WwmBuildCard.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic> result =
        _mapOrNull(json['result']) ?? const <String, dynamic>{};
    dynamic pick(String key) => json[key] ?? result[key];
    final Map<String, dynamic>? matched =
        _mapOrNull(json['matchedBuild'] ?? json['matched_build']);
    WwmMatchedBuild? matchedBuild =
        matched != null ? WwmMatchedBuild.fromJson(matched) : null;
    final String? buildName = _stringOrNull(
        pick('buildName') ?? json['matchedBuildName'] ?? matchedBuild?.name);
    final String? rotationName =
        _stringOrNull(pick('rotationName') ?? matchedBuild?.rotation);
    final String? pathVal = _stringOrNull(pick('path') ?? matchedBuild?.path);
    matchedBuild ??=
        (buildName != null || pathVal != null || rotationName != null)
            ? WwmMatchedBuild(
                name: buildName ?? '',
                path: pathVal,
                pathId: pathVal ?? '',
                rotation: rotationName)
            : null;

    List<WwmNamedIcon> innerIcons =
        _mapList(pick('innerWays') ?? json['inner_ways'])
            .map(WwmNamedIcon.fromJson)
            .toList(growable: false);
    List<WwmInnerWay> innerDetail =
        _mapList(pick('innerWays') ?? json['inner_ways'])
            .map(WwmInnerWay.fromJson)
            .toList(growable: false);
    if (innerIcons.isEmpty && innerDetail.isNotEmpty) {
      innerIcons = innerDetail
          .map((WwmInnerWay w) => WwmNamedIcon(name: w.name, tier: w.tier))
          .toList(growable: false);
    }
    if (innerDetail.isEmpty && innerIcons.isNotEmpty) {
      innerDetail = innerIcons
          .map((WwmNamedIcon w) => WwmInnerWay(name: w.name, tier: w.tier))
          .toList(growable: false);
    }

    final WwmNamedIcon martialMain =
        WwmCardBuilder.icon(json['martialMain'] ?? json['martial_main']);
    final WwmNamedIcon martialSub =
        WwmCardBuilder.icon(json['martialSub'] ?? json['martial_sub']);
    List<String> martialArts = <String>[];
    final dynamic ma = pick('martialArts');
    if (ma is List) {
      martialArts = ma
          .map((dynamic e) {
            if (e is Map) return _str(e['name']);
            return e?.toString() ?? '';
          })
          .where((String s) => s.trim().isNotEmpty)
          .toList(growable: false);
    }
    if (martialArts.isEmpty) {
      martialArts = <String>[
        if (martialMain.name.trim().isNotEmpty) martialMain.name,
        if (martialSub.name.trim().isNotEmpty) martialSub.name,
      ];
    }

    // statEntries: new list shape, or legacy stats map.
    List<WwmStatEntry> stats = _mapList(pick('stats') is List
            ? pick('stats')
            : (result['stats'] is List ? result['stats'] : null))
        .map(WwmStatEntry.fromJson)
        .toList(growable: false);
    if (stats.isEmpty && pick('stats') is Map) {
      stats = _map(pick('stats'))
          .entries
          .map((MapEntry<String, dynamic> e) =>
              WwmStatEntry(label: e.key, value: '${e.value}'))
          .toList(growable: false);
    }

    // breakdownRows: new per-skill list, or legacy breakdown object ignored here.
    List<WwmBreakdownRow> rows = const <WwmBreakdownRow>[];
    final dynamic bd = pick('breakdown');
    if (bd is List) {
      rows = bd
          .whereType<Map>()
          .map((dynamic e) =>
              WwmBreakdownRow.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(growable: false);
    }
    rows = rows.isNotEmpty
        ? rows
        : _mapList(pick('breakdownRows'))
            .map(WwmBreakdownRow.fromJson)
            .toList(growable: false);

    return WwmBuildCard(
      id: _str(json['id']),
      rank: _int(json['rank']),
      label: _str(json['label']),
      name: _str(json['name']),
      isCurrent: _bool(json['isCurrent'] ?? json['is_current']),
      pinned: _bool(json['pinned']),
      isNew: _bool(json['isNew'] ?? json['is_new']),
      firstSeen: _date(json['firstSeen'] ?? json['first_seen']),
      lastSeen: _date(json['lastSeen'] ?? json['last_seen']),
      timesSeen: _int(json['timesSeen'] ?? json['times_seen']),
      dps: _doubleOrNull(pick('dps') is String
          ? (pick('dps') as String).replaceAll(',', '')
          : pick('dps')),
      gearScore: _numOrNull(json['gearScore'] ?? json['gear_score']),
      matchedBuild: matchedBuild,
      martialMain: martialMain,
      martialSub: martialSub,
      innerWays: innerIcons,
      gearRarities: _mapList(json['gearRarities'] ?? json['gear_rarities'])
          .map(WwmGearRarity.fromJson)
          .toList(growable: false),
      graduationRate: _doubleOrNull(pick('graduationRate')),
      buildName: buildName,
      rotationName: rotationName,
      path: pathVal,
      martialArts: martialArts,
      innerWaysDetailed: innerDetail,
      notices: _stringList(pick('notices') ?? json['notes'])
          .where((String s) => s.trim().isNotEmpty)
          .toList(growable: false),
      statEntries: stats,
      breakdownRows: rows,
      siteVersion: _stringOrNull(pick('siteVersion')),
      recipeVersion: _stringOrNull(pick('recipeVersion')),
      calculatedAt: _date(pick('calculatedAt')),
      setupOptions: pick('setupOptions') is Map
          ? Map<String, dynamic>.from(pick('setupOptions') as Map)
          : const <String, dynamic>{},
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
  final bool isBase;

  const WwmAffix({
    this.affixId = '',
    this.key = '',
    this.label = '',
    this.value = 0,
    this.rollQuality = 0,
    this.tier = 0,
    this.known = true,
    this.kind = '',
    this.isBase = false,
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
      isBase: _bool(json['isBase'] ?? json['is_base'], false),
    );
  }
}

class WwmGearLegalPool {
  final bool modeled;
  final List<String> base;
  final List<String> additional;

  const WwmGearLegalPool({
    this.modeled = false,
    this.base = const <String>[],
    this.additional = const <String>[],
  });

  factory WwmGearLegalPool.fromJson(Map<String, dynamic> json) {
    return WwmGearLegalPool(
      modeled: _bool(json['modeled'], false),
      base: _stringList(json['base']),
      additional: _stringList(json['additional']),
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
  final WwmGearLegalPool legalPool;

  const WwmGearPiece({
    this.slot = 0,
    this.slotName = '',
    this.itemId = '',
    this.star = 0,
    this.iconUrl = '',
    this.durability = 0,
    this.baseAttrs = const <WwmAttr>[],
    this.affixes = const <WwmAffix>[],
    this.legalPool = const WwmGearLegalPool(),
  });

  factory WwmGearPiece.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? pool =
        _mapOrNull(json['legalPool'] ?? json['legal_pool']);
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
      legalPool: pool != null
          ? WwmGearLegalPool.fromJson(pool)
          : const WwmGearLegalPool(),
    );
  }
}

class WwmBuildDetail extends WwmBuildCard {
  final WwmBreakdown? breakdown;
  final Map<String, num> stats;
  final List<WwmGearPiece> gear;
  final List<String> notes;

  const WwmBuildDetail({
    super.id,
    super.rank,
    super.label,
    super.name,
    super.isCurrent,
    super.pinned,
    super.isNew,
    super.firstSeen,
    super.lastSeen,
    super.timesSeen,
    super.dps,
    super.gearScore,
    super.matchedBuild,
    super.martialMain,
    super.martialSub,
    super.innerWays,
    super.gearRarities,
    super.graduationRate,
    super.buildName,
    super.rotationName,
    super.path,
    super.martialArts,
    super.innerWaysDetailed,
    super.notices,
    super.statEntries,
    super.breakdownRows,
    super.siteVersion,
    super.recipeVersion,
    super.calculatedAt,
    super.setupOptions,
    this.breakdown,
    this.stats = const <String, num>{},
    this.gear = const <WwmGearPiece>[],
    this.notes = const <String>[],
  });

  /// Detail as a plain card (same data).
  WwmBuildCard get card => WwmBuildCard(
        id: id,
        rank: rank,
        label: label,
        name: name,
        isCurrent: isCurrent,
        pinned: pinned,
        isNew: isNew,
        firstSeen: firstSeen,
        lastSeen: lastSeen,
        timesSeen: timesSeen,
        dps: dps,
        gearScore: gearScore,
        matchedBuild: matchedBuild,
        martialMain: martialMain,
        martialSub: martialSub,
        innerWays: innerWays,
        gearRarities: gearRarities,
        graduationRate: graduationRate,
        buildName: buildName,
        rotationName: rotationName,
        path: path,
        martialArts: martialArts,
        innerWaysDetailed: innerWaysDetailed,
        notices: notices,
        statEntries: statEntries,
        breakdownRows: breakdownRows,
        siteVersion: siteVersion,
        recipeVersion: recipeVersion,
        calculatedAt: calculatedAt,
        setupOptions: setupOptions,
      );

  factory WwmBuildDetail.fromJson(Map<String, dynamic> json) {
    final WwmBuildCard base = WwmBuildCard.fromJson(json);
    final Map<String, dynamic>? breakdownMap = _mapOrNull(json['breakdown']);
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
    // New nested result may carry stats/breakdown as lists.
    final Map<String, dynamic> resultMap =
        _mapOrNull(json['result']) ?? const <String, dynamic>{};
    final Map<String, num> mergedStats = <String, num>{...stats};
    if (mergedStats.isEmpty) {
      for (final WwmStatEntry e in base.statEntries) {
        final num? n = num.tryParse(e.value.replaceAll(',', ''));
        if (n != null) mergedStats[e.label] = n;
      }
    }
    return WwmBuildDetail(
      id: base.id,
      rank: base.rank,
      label: base.label,
      name: base.name,
      isCurrent: base.isCurrent,
      pinned: base.pinned,
      isNew: base.isNew,
      firstSeen: base.firstSeen,
      lastSeen: base.lastSeen,
      timesSeen: base.timesSeen,
      dps: base.dps,
      gearScore: base.gearScore,
      matchedBuild: base.matchedBuild,
      martialMain: base.martialMain,
      martialSub: base.martialSub,
      innerWays: base.innerWays,
      gearRarities: base.gearRarities,
      graduationRate: base.graduationRate,
      buildName: base.buildName,
      rotationName: base.rotationName,
      path: base.path,
      martialArts: base.martialArts,
      innerWaysDetailed: base.innerWaysDetailed,
      notices: base.notices.isNotEmpty
          ? base.notices
          : _stringList(resultMap['notices'] ?? json['notes']),
      statEntries: base.statEntries,
      breakdownRows: base.breakdownRows,
      siteVersion: base.siteVersion,
      recipeVersion: base.recipeVersion,
      calculatedAt: base.calculatedAt,
      setupOptions: base.setupOptions,
      breakdown: breakdownMap != null &&
              (breakdownMap.containsKey('critRate') ||
                  breakdownMap.containsKey('crit_rate') ||
                  breakdownMap.containsKey('avgHit'))
          ? WwmBreakdown.fromJson(breakdownMap)
          : null,
      stats: Map<String, num>.unmodifiable(mergedStats),
      gear: _mapList(json['gear'])
          .map(WwmGearPiece.fromJson)
          .toList(growable: false),
      notes: _stringList(json['notes']),
    );
  }
}

class WwmSnapshotResult {
  final WwmBuildCard build;
  final bool isNewBuild;
  final int rank;
  final List<WwmBuildCard> builds;

  const WwmSnapshotResult({
    required this.build,
    this.isNewBuild = false,
    this.rank = 0,
    this.builds = const <WwmBuildCard>[],
  });

  bool get isNew => isNewBuild;

  factory WwmSnapshotResult.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? build = _mapOrNull(json['build']);
    final WwmBuildCard parsedBuild =
        build != null ? WwmBuildCard.fromJson(build) : const WwmBuildCard();
    final bool isNew = _bool(json['isNew'] ??
        json['isNewBuild'] ??
        json['is_new'] ??
        json['is_new_build']);
    final int rank =
        _int(json['rank']) != 0 ? _int(json['rank']) : parsedBuild.rank;
    return WwmSnapshotResult(
      build: parsedBuild,
      isNewBuild: isNew,
      rank: rank,
      builds: _mapList(json['builds'])
          .map(WwmBuildCard.fromJson)
          .toList(growable: false),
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
