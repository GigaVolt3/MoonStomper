import 'dart:convert';

import 'models/wwm_models.dart';

/// Plain-language action shown for each gear affix.
enum WwmAffixAction { keep, raiseValue, swapAffix, notCounted }

extension WwmAffixActionLabel on WwmAffixAction {
  String get label {
    switch (this) {
      case WwmAffixAction.keep:
        return 'Keep';
      case WwmAffixAction.raiseValue:
        return 'Raise value';
      case WwmAffixAction.swapAffix:
        return 'Swap affix';
      case WwmAffixAction.notCounted:
        return 'Not counted';
    }
  }
}

class WwmAffixAdvice {
  final int slot;
  final WwmAffix affix;
  final int occurrence;
  final WwmAffixAction action;
  final String? targetLabel;
  final String? targetKey;
  final String? targetAffixId;
  final double? targetRawValue;
  final int targetTier;

  const WwmAffixAdvice({
    required this.slot,
    required this.affix,
    required this.occurrence,
    required this.action,
    this.targetLabel,
    this.targetKey,
    this.targetAffixId,
    this.targetRawValue,
    this.targetTier = 3,
  });
}

class WwmGearMutation {
  final int slot;
  final String slotName;
  final String affixId;
  final int occurrence;
  final String actionLabel;
  final String changeText;
  final String? newAffixId;
  final double newRawValue;
  final int newTier;

  const WwmGearMutation({
    required this.slot,
    required this.slotName,
    required this.affixId,
    required this.occurrence,
    required this.actionLabel,
    required this.changeText,
    this.newAffixId,
    required this.newRawValue,
    this.newTier = 3,
  });

  /// Returns a deep copy of [roleInfo] with just this gear mutation applied.
  Map<String, dynamic> apply(Map<String, dynamic> roleInfo) {
    final Map<String, dynamic> copy =
        (jsonDecode(jsonEncode(roleInfo)) as Map).cast<String, dynamic>();
    final dynamic detailed = copy['wearEquipsDetailed'];
    if (detailed is! Map) {
      throw StateError('Saved gear snapshot has no wearEquipsDetailed.');
    }
    final String slotKey = '$slot';
    dynamic equips = detailed[slotKey];
    if (equips == null) {
      for (final MapEntry<dynamic, dynamic> e in detailed.entries) {
        if (e.key.toString() == slotKey) {
          equips = e.value;
          break;
        }
      }
    }
    if (equips is! Map) {
      throw StateError('Saved gear snapshot has no slot $slot.');
    }
    final dynamic exVo = equips['exVo'];
    if (exVo is! Map) {
      throw StateError('Slot $slot has no exVo gear data.');
    }
    final dynamic rawAffixes = exVo['baseAffixes'];
    if (rawAffixes is! List) {
      throw StateError('Slot $slot has no affixes to edit.');
    }
    int seen = 0;
    for (final dynamic entry in rawAffixes) {
      final dynamic details = entry is Map ? entry['equipmentDetails'] : entry;
      if (details is! List || details.isEmpty) continue;
      if (details[0]?.toString() != affixId) continue;
      if (seen != occurrence) {
        seen++;
        continue;
      }
      final String targetId = newAffixId ?? affixId;
      details[0] = int.tryParse(targetId) ?? targetId;
      details[1] = newRawValue;
      details[2] = 1.0;
      details[3] = newTier;
      return copy;
    }
    throw StateError('Could not find $affixId in slot $slot.');
  }
}

class WwmGearCandidate {
  final String id;
  final bool isSwap;
  final String actionLabel;
  final String title;
  final String detail;
  final WwmGearMutation mutation;
  final double quality;

  const WwmGearCandidate({
    required this.id,
    required this.isSwap,
    required this.actionLabel,
    required this.title,
    required this.detail,
    required this.mutation,
    required this.quality,
  });
}

class WwmSlotAudit {
  final WwmGearPiece piece;
  final String slotTitle;
  final List<WwmAffixAdvice> affixes;
  final List<String> notes;
  final String status; // good | minor | check | bad
  final int fixCount;

  const WwmSlotAudit({
    required this.piece,
    required this.slotTitle,
    required this.affixes,
    required this.notes,
    required this.status,
    required this.fixCount,
  });

  String get statusLabel {
    switch (status) {
      case 'bad':
        return '$fixCount ${fixCount == 1 ? 'fix' : 'fixes'}';
      case 'check':
        return 'Check';
      case 'minor':
        return 'Raise value';
      default:
        return 'Good';
    }
  }

  WwmAffixAdvice? adviceFor(WwmAffix affix, int occurrence) {
    for (final WwmAffixAdvice a in affixes) {
      if (a.affix.affixId == affix.affixId &&
          a.affix.key == affix.key &&
          a.affix.label == affix.label &&
          a.occurrence == occurrence) {
        return a;
      }
    }
    return null;
  }

  WwmAffixAdvice? adviceForAffix(WwmAffix affix) {
    for (final WwmAffixAdvice a in affixes) {
      if (a.affix.affixId == affix.affixId &&
          a.affix.key == affix.key &&
          a.affix.label == affix.label) {
        return a;
      }
    }
    return null;
  }
}

class WwmGearAdvice {
  final List<WwmSlotAudit> slots;
  final List<WwmGearCandidate> candidates;
  final List<String> goodKeep;
  final List<String> badReplace;
  final List<String> raiseValue;

  const WwmGearAdvice({
    this.slots = const <WwmSlotAudit>[],
    this.candidates = const <WwmGearCandidate>[],
    this.goodKeep = const <String>[],
    this.badReplace = const <String>[],
    this.raiseValue = const <String>[],
  });

  bool get hasGear => slots.isNotEmpty;
  bool get hasCandidates => candidates.isNotEmpty;

  WwmSlotAudit? auditForSlot(int slot) {
    for (final WwmSlotAudit a in slots) {
      if (a.piece.slot == slot) return a;
    }
    return null;
  }

  static WwmGearAdvice fromBuild(WwmBuildDetail detail) {
    if (detail.gear.isEmpty) return const WwmGearAdvice();

    final Map<String, _StatSource> sources = <String, _StatSource>{};
    for (final WwmGearPiece piece in detail.gear) {
      for (final WwmAffix a in piece.affixes) {
        if (a.kind == 'setEffect' || !a.known) continue;
        final double q = _quality(a.rollQuality);
        if (q <= 0.02 || a.key.isEmpty) continue;
        final double maxDisplayed = a.value / q;
        final _StatSource? prev = sources[a.key];
        if (prev == null || maxDisplayed > prev.maxDisplayed) {
          sources[a.key] = _StatSource(
            key: a.key,
            label: _statLabel(a.key, a.label),
            affixId: a.affixId,
            kind: a.kind,
            maxDisplayed: maxDisplayed,
            rawForKind: _rawFromDisplay(maxDisplayed, a.kind),
          );
        }
      }
    }

    final List<WwmSlotAudit> audits = <WwmSlotAudit>[];
    final List<WwmGearCandidate> candidates = <WwmGearCandidate>[];
    final List<String> goodKeep = <String>[];
    final List<String> badReplace = <String>[];
    final List<String> raiseValue = <String>[];

    for (final WwmGearPiece piece in detail.gear) {
      final String slotTitle = wwmGearSlotTitle(piece.slot, piece.slotName);
      final Map<String, int> seenIds = <String, int>{};
      final List<_PendingAffix> pending = <_PendingAffix>[];

      for (final WwmAffix a in piece.affixes) {
        final int occurrence = seenIds[a.affixId] ?? 0;
        seenIds[a.affixId] = occurrence + 1;
        if (a.kind == 'setEffect') continue;
        final double q = _quality(a.rollQuality);
        WwmAffixAction action;
        _SwapTarget? target;
        if (!a.known) {
          action = piece.slot == 21
              ? WwmAffixAction.notCounted
              : WwmAffixAction.swapAffix;
          if (action == WwmAffixAction.swapAffix) {
            target = _targetSource(sources,
                const <String>['crit', 'power', 'affinity', 'maxPhys'], a.key);
            if (target == null) action = WwmAffixAction.notCounted;
          }
        } else if (a.key == 'vsPlayerDmg') {
          action = WwmAffixAction.swapAffix;
          target = _bossSwapTarget(a, q);
        } else if (q > 0.02 && a.value > 0 && q < 0.9) {
          action = WwmAffixAction.raiseValue;
        } else {
          action = WwmAffixAction.keep;
        }
        pending.add(_PendingAffix(
          affix: a,
          occurrence: occurrence,
          quality: q,
          action: action,
          target: target,
        ));
      }

      // Duplicate stat lines: the weakest duplicate should become a missing DPS stat.
      final Map<String, List<_PendingAffix>> byKey =
          <String, List<_PendingAffix>>{};
      for (final _PendingAffix p in pending) {
        if (p.affix.known &&
            p.affix.key.isNotEmpty &&
            p.affix.kind != 'setEffect') {
          byKey.putIfAbsent(p.affix.key, () => <_PendingAffix>[]).add(p);
        }
      }
      for (final MapEntry<String, List<_PendingAffix>> group in byKey.entries) {
        // Only surplus defensive/rate lines are candidates for swapping;
        // stacking Max Physical Attack / Power / Crit is usually intended.
        if (group.value.length < 2) continue;
        if (group.key != 'affinity' && group.key != 'precision') continue;
        _PendingAffix weakest = group.value.first;
        for (final _PendingAffix p in group.value.skip(1)) {
          if (p.quality < weakest.quality) weakest = p;
        }
        if (weakest.action == WwmAffixAction.swapAffix) continue;
        final _SwapTarget? target = _targetSource(
          sources,
          const <String>[
            'crit',
            'power',
            'affinity',
            'maxPhys',
            'allMartialArts'
          ],
          group.key,
        );
        if (target != null) {
          weakest.action = WwmAffixAction.swapAffix;
          weakest.target = target;
        }
      }

      final List<WwmAffixAdvice> affixAdvices = <WwmAffixAdvice>[];
      final List<String> notes = <String>[];
      final List<_PendingAffix> swaps = <_PendingAffix>[];
      final List<_PendingAffix> raises = <_PendingAffix>[];

      for (final _PendingAffix p in pending) {
        final WwmAffixAdvice adv = WwmAffixAdvice(
          slot: piece.slot,
          affix: p.affix,
          occurrence: p.occurrence,
          action: p.action,
          targetLabel: p.target?.label,
          targetKey: p.target?.key,
          targetAffixId: p.target?.affixId,
          targetRawValue: p.target?.rawValue,
          targetTier: p.target?.tier ?? 3,
        );
        affixAdvices.add(adv);
        if (p.action == WwmAffixAction.swapAffix) swaps.add(p);
        if (p.action == WwmAffixAction.raiseValue) raises.add(p);
      }

      final bool hasCrit = pending
          .any((_PendingAffix p) => p.affix.known && p.affix.key == 'crit');
      final bool swapToCrit =
          swaps.any((_PendingAffix p) => p.target?.key == 'crit');
      final bool allUnknownSwap =
          swaps.isNotEmpty && swaps.every((_PendingAffix p) => !p.affix.known);
      final bool ringCheck = piece.slot == 9 && allUnknownSwap;

      if (swaps.isNotEmpty) {
        if (allUnknownSwap && swaps.length > 1) {
          final String target = swaps.first.target?.label ?? 'Critical Rate';
          notes.add(
              'Swap affix: ${swaps.length} unrecognized stats -> $target (different affix needed).');
        } else {
          for (final _PendingAffix p in swaps) {
            final String label = p.affix.label.isNotEmpty
                ? p.affix.label
                : _statLabel(p.affix.key, 'Stat');
            final String target = p.target?.label ?? 'a better stat';
            final String extra =
                p.affix.key == 'vsPlayerDmg' ? ' for bosses' : '';
            notes.add(
                'Swap affix: $label -> $target$extra (different affix needed).');
          }
        }
      }
      if (raises.isNotEmpty) {
        final List<String> labels = raises
            .map((_PendingAffix p) => p.affix.label.isNotEmpty
                ? p.affix.label
                : _statLabel(p.affix.key, 'Stat'))
            .toSet()
            .toList();
        final List<double> qs =
            raises.map((_PendingAffix p) => p.quality).toList()..sort();
        final int lo = (qs.first * 100).round();
        final int hi = (qs.last * 100).round();
        final String range = lo == hi ? '$lo% of max' : '$lo-$hi% of max';
        notes.add(
            'Raise value: ${labels.join(', ')} ($range). Same affix, higher value needed.');
      }
      if (!hasCrit && !swapToCrit && piece.slot != 21) {
        notes.add('Missing Critical Rate for DPS.');
      }
      if (notes.isEmpty &&
          pending.any(
              (_PendingAffix p) => p.action == WwmAffixAction.notCounted)) {
        notes.add(
            'Not counted for this build - skip unless you use a Bow build.');
      }
      if (notes.isEmpty) notes.add('Good - keep as is.');

      final int swapCount = swaps.length;
      final int fixCount = swapCount + (raises.isEmpty ? 0 : 1);
      final String status;
      if (swaps.isNotEmpty) {
        status = ringCheck || piece.slot == 21 ? 'check' : 'bad';
      } else if (raises.isNotEmpty) {
        status = 'minor';
      } else {
        status = 'good';
      }

      final WwmSlotAudit audit = WwmSlotAudit(
        piece: piece,
        slotTitle: slotTitle,
        affixes: affixAdvices,
        notes: notes,
        status: status,
        fixCount: fixCount,
      );
      audits.add(audit);

      if (swaps.isEmpty) {
        final List<String> raiseLabels = raises
            .map((_PendingAffix p) => p.affix.label.isNotEmpty
                ? p.affix.label
                : _statLabel(p.affix.key, 'Stat'))
            .toSet()
            .toList();
        goodKeep.add(raiseLabels.isEmpty
            ? slotTitle
            : '$slotTitle (minor value raise only)');
        if (raiseLabels.isNotEmpty) {
          raiseValue.add('$slotTitle: ${raiseLabels.join(', ')}');
        }
      } else {
        final List<String> swapLabels = swaps
            .map((_PendingAffix p) {
              final String label = p.affix.known
                  ? (p.affix.label.isNotEmpty
                      ? p.affix.label
                      : _statLabel(p.affix.key, 'Stat'))
                  : 'unrecognized stat';
              return '$label -> ${p.target?.label ?? 'better stat'}';
            })
            .toSet()
            .toList();
        final String summary = allUnknownSwap && swaps.length > 1
            ? '${swaps.length} unrecognized stats -> ${swaps.first.target?.label ?? 'DPS stat'}'
            : swapLabels.join(', ');
        badReplace.add('$slotTitle: $summary');
        final List<String> raiseLabels = raises
            .map((_PendingAffix p) => p.affix.label.isNotEmpty
                ? p.affix.label
                : _statLabel(p.affix.key, 'Stat'))
            .toSet()
            .toList();
        if (raiseLabels.isNotEmpty) {
          raiseValue.add('$slotTitle: ${raiseLabels.join(', ')}');
        }
      }

      // One swap candidate per slot is enough to measure its value.
      _PendingAffix? swapToEmit;
      for (final _PendingAffix p in swaps) {
        if (p.target == null) continue;
        swapToEmit = p;
        break;
      }
      if (swapToEmit != null) {
        final WwmAffix a = swapToEmit.affix;
        final String oldLabel = a.known
            ? (a.label.isNotEmpty ? a.label : _statLabel(a.key, 'Stat'))
            : 'Unrecognized stat';
        final String target = swapToEmit.target!.label;
        final String newId = swapToEmit.target!.affixId;
        candidates.add(WwmGearCandidate(
          id: 'swap:${piece.slot}:${a.affixId}:${swapToEmit.occurrence}',
          isSwap: true,
          actionLabel: 'Swap affix',
          title: '$slotTitle: $oldLabel -> $target',
          detail: 'Different affix needed.',
          quality: swapToEmit.quality,
          mutation: WwmGearMutation(
            slot: piece.slot,
            slotName: slotTitle,
            affixId: a.affixId,
            occurrence: swapToEmit.occurrence,
            actionLabel: 'Swap affix',
            changeText: '$slotTitle: $oldLabel -> $target',
            newAffixId: newId,
            newRawValue: swapToEmit.target!.rawValue,
            newTier: swapToEmit.target!.tier,
          ),
        ));
      }

      for (final _PendingAffix p in raises) {
        final WwmAffix a = p.affix;
        if (p.quality <= 0.02 || p.quality >= 0.999) continue;
        final String label =
            a.label.isNotEmpty ? a.label : _statLabel(a.key, 'Stat');
        final double maxDisplayed = a.value / p.quality;
        final double newRaw = _rawFromDisplay(maxDisplayed, a.kind);
        final int pct = (p.quality * 100).round();
        candidates.add(WwmGearCandidate(
          id: 'raise:${piece.slot}:${a.affixId}:${p.occurrence}',
          isSwap: false,
          actionLabel: 'Raise value',
          title: '$slotTitle: $label',
          detail: 'Same affix, raise value ($pct% of max -> 100%).',
          quality: p.quality,
          mutation: WwmGearMutation(
            slot: piece.slot,
            slotName: slotTitle,
            affixId: a.affixId,
            occurrence: p.occurrence,
            actionLabel: 'Raise value',
            changeText: '$slotTitle: $label ($pct% of max -> 100%)',
            newRawValue: newRaw,
            newTier: 3,
          ),
        ));
      }
    }

    // Swaps first, then lowest-value raises.
    candidates.sort((WwmGearCandidate a, WwmGearCandidate b) {
      if (a.isSwap != b.isSwap) return a.isSwap ? -1 : 1;
      return a.quality.compareTo(b.quality);
    });

    return WwmGearAdvice(
      slots: audits,
      candidates: candidates,
      goodKeep: goodKeep,
      badReplace: badReplace,
      raiseValue: raiseValue,
    );
  }
}

class _PendingAffix {
  final WwmAffix affix;
  final int occurrence;
  final double quality;
  WwmAffixAction action;
  _SwapTarget? target;

  _PendingAffix({
    required this.affix,
    required this.occurrence,
    required this.quality,
    required this.action,
    this.target,
  });
}

class _StatSource {
  final String key;
  final String label;
  final String affixId;
  final String kind;
  final double maxDisplayed;
  final double rawForKind;

  const _StatSource({
    required this.key,
    required this.label,
    required this.affixId,
    required this.kind,
    required this.maxDisplayed,
    required this.rawForKind,
  });
}

class _SwapTarget {
  final String key;
  final String label;
  final String affixId;
  final double rawValue;
  final int tier;

  const _SwapTarget({
    required this.key,
    required this.label,
    required this.affixId,
    required this.rawValue,
    this.tier = 3,
  });
}

_SwapTarget? _targetSource(
  Map<String, _StatSource> sources,
  List<String> priority,
  String excludeKey,
) {
  for (final String key in priority) {
    if (key == excludeKey) continue;
    final _StatSource? src = sources[key];
    if (src != null) {
      return _SwapTarget(
        key: src.key,
        label: src.label,
        affixId: src.affixId,
        rawValue: src.rawForKind,
        tier: 3,
      );
    }
  }
  return null;
}

_SwapTarget? _bossSwapTarget(WwmAffix affix, double q) {
  final int? id = int.tryParse(affix.affixId);
  if (id == null || q <= 0.02) return null;
  final double raw = _rawFromDisplay(affix.value, affix.kind);
  final double maxRaw = raw / q;
  return _SwapTarget(
    key: 'vsBossDmg',
    label: 'Boss DMG Boost',
    affixId: '${id - 1}',
    rawValue: maxRaw,
    tier: 3,
  );
}

double _quality(double raw) {
  if (!raw.isFinite) return 0;
  final double q = raw > 1 ? raw / 100 : raw;
  return q.clamp(0.0, 1.0).toDouble();
}

double _rawFromDisplay(double displayed, String kind) {
  return kind == 'percent' ? displayed / 100 : displayed;
}

String _statLabel(String key, String fallback) {
  const Map<String, String> labels = <String, String>{
    'minPhys': 'Min Physical Attack',
    'maxPhys': 'Max Physical Attack',
    'physDef': 'Physical Defense',
    'maxHp': 'Max HP',
    'power': 'Power',
    'momentum': 'Momentum',
    'precision': 'Precision Rate',
    'crit': 'Critical Rate',
    'affinity': 'Affinity Rate',
    'allMartialArts': 'All Martial Arts Boost',
    'spearDmgBoost': 'Spear DMG Boost',
    'vsBossDmg': 'Boss DMG Boost',
    'vsPlayerDmg': 'Combat Boost on Players',
    'allMysticDmgBoost': 'All Mystic Skill DMG Boost',
    'maxBellstrike': 'Max Bellstrike Attack',
  };
  return labels[key] ?? (fallback.isNotEmpty ? fallback : key);
}

String wwmGearSlotTitle(int slot, String slotName) {
  if (slotName.isNotEmpty && slotName != 'Slot $slot') return slotName;
  const Map<int, String> names = <int, String>{
    1: 'Left Weapon',
    2: 'Right Weapon',
    3: 'Helmet',
    4: 'Chestpiece',
    5: 'Greaves',
    8: 'Bracer',
    9: 'Ring',
    10: 'Disc',
    11: 'Pendant',
    21: 'Bow',
  };
  return names[slot] ?? (slot > 0 ? 'Slot $slot' : 'Gear');
}
