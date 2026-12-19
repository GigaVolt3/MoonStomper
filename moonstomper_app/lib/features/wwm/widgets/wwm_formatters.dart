import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';

/// Compact DPS, e.g. 48.2k / 1.23M / 950.
String formatWwmDps(double? dps) => formatWwmCompact(dps);

/// Full DPS with thousands separators and one decimal, e.g. 48,200.5.
String formatWwmDpsFull(double? dps) => _formatWwmGroupedFixed(dps, 1);

String _formatWwmGroupedFixed(num? value, int fractionDigits) {
  if (value == null) return '--';
  final double v = value.toDouble();
  if (!v.isFinite) return '--';
  final String fixed = v.toStringAsFixed(fractionDigits);
  final int dot = fixed.indexOf('.');
  final String intPart = dot == -1 ? fixed : fixed.substring(0, dot);
  final String fracPart = dot == -1 ? '' : fixed.substring(dot);
  final bool negative = intPart.startsWith('-');
  final String digits = negative ? intPart.substring(1) : intPart;
  final int? parsed = int.tryParse(digits);
  final String grouped = parsed != null ? formatWwmInt(parsed) : digits;
  return '${negative ? '-' : ''}$grouped$fracPart';
}

/// Gear score with thousands separators, e.g. 1,234 or 1,234.5.
String formatWwmGearScore(num? score) {
  if (score == null) return '--';
  final double v = score.toDouble();
  if (!v.isFinite) return '--';
  if (v == v.roundToDouble()) return formatWwmInt(v.round());
  return _formatWwmGroupedFixed(v, 1);
}

const Duration wwmRecalculatedRecentWindow = Duration(days: 7);

/// True when a bundle recalculation timestamp is recent.
bool wwmIsRecentRecalc(
  DateTime? time, {
  DateTime? now,
  Duration window = wwmRecalculatedRecentWindow,
}) {
  if (time == null) return false;
  final DateTime ref = now ?? DateTime.now();
  final Duration diff = ref.difference(time);
  // Future timestamps (clock skew) count as recent.
  return diff <= window;
}

/// Footer hint: show a recalculated chip when the bundle was recalculated
/// recently.
bool wwmShowRecalculatedChip(
  dynamic meta, {
  DateTime? now,
}) {
  if (meta == null) return false;
  final dynamic recalculatedAt = wwmGet(meta, 'recalculatedAt');
  final DateTime? recalc = recalculatedAt is DateTime
      ? recalculatedAt
      : DateTime.tryParse(recalculatedAt?.toString() ?? '');
  return wwmIsRecentRecalc(recalc, now: now);
}

String formatWwmCompact(num? value) {
  if (value == null || value.isNaN || value.isInfinite) return '--';
  final double v = value.toDouble();
  final double abs = v.abs();
  if (abs >= 1000000) {
    final double m = v / 1000000;
    return '${m.toStringAsFixed(abs >= 10000000 ? 1 : 2)}M';
  }
  if (abs >= 1000) {
    final double k = v / 1000;
    return '${k.toStringAsFixed(abs >= 100000 ? 0 : 1)}k';
  }
  if (abs >= 100 || v == v.roundToDouble()) return v.toStringAsFixed(0);
  return v.toStringAsFixed(1);
}

String formatWwmInt(int? value) {
  if (value == null) return '--';
  final String raw = value.abs().toString();
  final StringBuffer out = StringBuffer();
  for (int i = 0; i < raw.length; i++) {
    if (i > 0 && (raw.length - i) % 3 == 0) out.write(',');
    out.write(raw[i]);
  }
  return value < 0 ? '-$out' : out.toString();
}

String formatWwmRelative(DateTime? time, {DateTime? now}) {
  if (time == null) return 'never';
  final DateTime ref = now ?? DateTime.now();
  final Duration diff = ref.difference(time);
  if (diff.isNegative) return 'just now';
  if (diff.inSeconds < 60) return 'just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
  if (diff.inHours < 24) return '${diff.inHours}h ago';
  if (diff.inDays < 30) return '${diff.inDays}d ago';
  return formatWwmDate(time);
}

const List<String> _wwmMonths = <String>[
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

String formatWwmDate(DateTime? time) {
  if (time == null) return '--';
  final DateTime local = time.toLocal();
  return '${_wwmMonths[local.month - 1]} ${local.day}, ${local.year}';
}

String formatWwmDateTime(DateTime? time) {
  if (time == null) return '--';
  final DateTime local = time.toLocal();
  final String hh = local.hour.toString().padLeft(2, '0');
  final String mm = local.minute.toString().padLeft(2, '0');
  return '${formatWwmDate(local)} $hh:$mm';
}

/// Rates may arrive as 0..1 fractions or already-percent values.
String formatWwmPercent(double? value, {int digits = 1}) {
  if (value == null || !value.isFinite) return '--';
  final double pct = value.abs() <= 1.5 ? value * 100 : value;
  return '${pct.toStringAsFixed(digits)}%';
}

/// Graduation rate already 0..100 from the site, e.g. 53.16 -> "53.2%".
String formatWwmGraduationRate(double? value) {
  if (value == null || !value.isFinite) return '';
  return '${value.toStringAsFixed(1)}%';
}

String formatWwmMultiplier(double? value) {
  if (value == null || !value.isFinite) return '--';
  return '${value.toStringAsFixed(2)}x';
}

String formatWwmSeconds(double? value) {
  if (value == null || !value.isFinite) return '--';
  return '${value.toStringAsFixed(1)}s';
}

String formatWwmHours(num? hours) {
  if (hours == null || !hours.isFinite) return '--';
  final double h = hours.toDouble();
  if (h >= 100) return '${h.round()}h';
  if (h == h.roundToDouble()) return '${h.round()}h';
  return '${h.toStringAsFixed(1)}h';
}

/// Confidence is 0..1 (tolerates 0..100).
String formatWwmConfidence(double? confidence) {
  if (confidence == null || !confidence.isFinite) return '';
  final double c = confidence > 1 ? confidence : confidence * 100;
  return '${c.clamp(0, 100).round()}%';
}

String wwmConfidenceChip(double? confidence) {
  final String pct = formatWwmConfidence(confidence);
  return pct.isEmpty ? '' : '$pct match';
}

String wwmShortSha(String? sha) {
  final String s = (sha ?? '').trim();
  if (s.isEmpty) return 'unknown';
  return s.length <= 7 ? s : s.substring(0, 7);
}

String wwmInitials(String? name) {
  final String s = (name ?? '').trim();
  if (s.isEmpty) return '?';
  final List<String> parts =
      s.split(RegExp(r'\s+')).where((String p) => p.isNotEmpty).toList();
  if (parts.length >= 2) {
    return '${parts.first.characters.first}${parts[1].characters.first}'
        .toUpperCase();
  }
  return s.characters.first.toUpperCase();
}

/// Rarity colors: 1 white, 2 green, 3 blue, 4 purple, 5 gold.
Color wwmRarityColor(int? star) {
  switch (star ?? 0) {
    case 1:
      return AppColors.wwmRarityCommon;
    case 2:
      return AppColors.wwmRarityUncommon;
    case 3:
      return AppColors.wwmRarityRare;
    case 4:
      return AppColors.wwmRarityEpic;
    case 5:
      return AppColors.gold;
    default:
      return AppColors.textMutedDark;
  }
}

String wwmRarityName(int? star) {
  switch (star ?? 0) {
    case 1:
      return 'Common';
    case 2:
      return 'Uncommon';
    case 3:
      return 'Rare';
    case 4:
      return 'Epic';
    case 5:
      return 'Legendary';
    default:
      return 'Unknown';
  }
}

// ---------------------------------------------------------------------------
// Null-safe dynamic helpers. The backend contract allows any field to be
// null/empty, and some nested payloads are modeled loosely.
// ---------------------------------------------------------------------------

String wwmStr(dynamic v) => v == null ? '' : v.toString();

String wwmStrOr(dynamic v, String fallback) {
  final String s = wwmStr(v).trim();
  return s.isEmpty ? fallback : s;
}

int wwmInt(dynamic v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse(v?.toString() ?? '') ?? 0;
}

double? wwmDouble(dynamic v) {
  if (v == null) return null;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString());
}

bool wwmBool(dynamic v) => v == true || v == 'true' || v == 1;

List<T> wwmList<T>(dynamic v) {
  if (v is List) return v.whereType<T>().toList();
  return <T>[];
}

List<dynamic> wwmDynList(dynamic v) {
  if (v is List) return List<dynamic>.from(v);
  return const <dynamic>[];
}

Map<String, dynamic> wwmMap(dynamic v) {
  if (v is Map) {
    return v.map((dynamic k, dynamic val) => MapEntry(k.toString(), val));
  }
  return <String, dynamic>{};
}

/// Reads a property from a model object or a raw JSON map, never throwing.
dynamic wwmGet(dynamic obj, String key) {
  if (obj == null) return null;
  if (obj is Map) return obj[key];
  try {
    switch (key) {
      case 'id':
        return obj.id;
      case 'name':
        return obj.name;
      case 'iconUrl':
        return obj.iconUrl;
      case 'label':
        return obj.label;
      case 'url':
        return obj.url;
      case 'pathId':
        return obj.pathId;
      case 'matchedBuild':
        return obj.matchedBuild;
      case 'card':
        return obj.card;
      case 'dps':
        return obj.dps;
      case 'gearScore':
        return obj.gearScore;
      case 'rank':
        return obj.rank;
      case 'pinned':
        return obj.pinned;
      case 'isNew':
        return obj.isNew;
      case 'isCurrent':
        return obj.isCurrent;
      case 'isNewBuild':
        return obj.isNewBuild;
      case 'timesSeen':
        return obj.timesSeen;
      case 'firstSeen':
        return obj.firstSeen;
      case 'lastSeen':
        return obj.lastSeen;
      case 'martialMain':
        return obj.martialMain;
      case 'martialSub':
        return obj.martialSub;
      case 'innerWays':
        return obj.innerWays;
      case 'gearRarities':
        return obj.gearRarities;
      case 'nameBuild':
      case 'buildName':
        return obj.buildName;
      case 'rotationName':
        return obj.rotationName;
      case 'rotation':
        return obj.rotation;
      case 'path':
        return obj.path;
      case 'graduationRate':
        return obj.graduationRate;
      case 'martialArts':
        return obj.martialArts;
      case 'innerWaysDetailed':
        return obj.innerWaysDetailed;
      case 'notices':
        return obj.notices;
      case 'statEntries':
        return obj.statEntries;
      case 'breakdownRows':
        return obj.breakdownRows;
      case 'siteVersion':
        return obj.siteVersion;
      case 'recipeVersion':
        return obj.recipeVersion;
      case 'calculatedAt':
        return obj.calculatedAt;
      case 'breakdown':
        return obj.breakdown;
      case 'stats':
        return obj.stats;
      case 'gear':
        return obj.gear;
      case 'notes':
        return obj.notes;
      case 'slot':
        return obj.slot;
      case 'slotName':
        return obj.slotName;
      case 'itemId':
        return obj.itemId;
      case 'star':
        return obj.star;
      case 'durability':
        return obj.durability;
      case 'baseAttrs':
        return obj.baseAttrs;
      case 'affixes':
        return obj.affixes;
      case 'affixId':
        return obj.affixId;
      case 'key':
        return obj.key;
      case 'value':
        return obj.value;
      case 'known':
        return obj.known;
      case 'labelAttr':
        return obj.label;
      case 'rollQuality':
        return obj.rollQuality;
      case 'tier':
        return obj.tier;
      case 'confidence':
        return obj.confidence;
      case 'roleId':
        return obj.roleId;
      case 'roleName':
        return obj.roleName;
      case 'level':
        return obj.level;
      case 'school':
        return obj.school;
      case 'avatarUrl':
        return obj.avatarUrl;
      case 'playTimeHours':
        return obj.playTimeHours;
      case 'daysInJianghu':
        return obj.daysInJianghu;
      case 'martialMastery':
        return obj.martialMastery;
      case 'eleganceScore':
        return obj.eleganceScore;
      case 'lastFetchAt':
        return obj.lastFetchAt;
      case 'lastFetchStatus':
        return obj.lastFetchStatus;
      case 'bundleFetchedAt':
        return obj.bundleFetchedAt;
      case 'buildCount':
        return obj.buildCount;
      case 'engineVersion':
        return obj.engineVersion;
      case 'recalculatedAt':
        return obj.recalculatedAt;
      case 'link':
        return obj.link;
      case 'meta':
        return obj.meta;
      case 'builds':
        return obj.builds;
      case 'build':
        return obj.build;
    }
  } catch (_) {
    return null;
  }
  return null;
}

/// True when the build has a matched official build.
bool wwmIsMatched(dynamic card) {
  final dynamic m = wwmGet(card, 'matchedBuild');
  if (m == null) return false;
  if (m is Map) return wwmStr(m['name']).isNotEmpty;
  return wwmStr(wwmGet(m, 'name')).isNotEmpty;
}

String wwmMatchedName(dynamic card) {
  final dynamic m = wwmGet(card, 'matchedBuild');
  if (m == null) return '';
  if (m is Map) return wwmStr(m['name']);
  return wwmStr(wwmGet(m, 'name'));
}

String wwmMatchedUrl(dynamic card) {
  final dynamic m = wwmGet(card, 'matchedBuild');
  if (m == null) return '';
  if (m is Map) return wwmStr(m['url']);
  return wwmStr(wwmGet(m, 'url'));
}

String wwmMatchedId(dynamic card) {
  final dynamic m = wwmGet(card, 'matchedBuild');
  if (m == null) return '';
  if (m is Map) return wwmStr(m['id']);
  return wwmStr(wwmGet(m, 'id'));
}

/// BuildDetail may extend BuildCard or hold one in a `card` field.
dynamic wwmDetailCard(dynamic detail) {
  if (detail == null) return null;
  try {
    final dynamic c = detail.card;
    if (c != null) return c;
  } catch (_) {
    // Extends BuildCard: no separate card field.
  }
  return detail;
}
