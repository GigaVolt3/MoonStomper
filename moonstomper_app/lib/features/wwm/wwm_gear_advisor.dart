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
        return 'Roll higher';
      case WwmAffixAction.swapAffix:
        return 'Change stat';
      case WwmAffixAction.notCounted:
        return 'Not counted';
    }
  }
}

class WwmAffixAdvice {
  final int slot;
  final WwmAffix affix;
  final int occurrence;
  final bool isBase;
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
    this.isBase = false,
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
  final int priority;

  const WwmGearCandidate({
    required this.id,
    required this.isSwap,
    required this.actionLabel,
    required this.title,
    required this.detail,
    required this.mutation,
    required this.quality,
    this.priority = 0,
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
        return 'Roll higher';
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
  final List<String> notCounted;

  const WwmGearAdvice({
    this.slots = const <WwmSlotAudit>[],
    this.candidates = const <WwmGearCandidate>[],
    this.goodKeep = const <String>[],
    this.badReplace = const <String>[],
    this.raiseValue = const <String>[],
    this.notCounted = const <String>[],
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

    final Map<String, double> percentStats = _readPercentStats(detail);
    final double precisionPct = percentStats['Precision Rate'] ?? 0;
    final double critPct = percentStats['Critical Rate'] ?? 0;
    final double affinityPct = percentStats['Affinity Rate'] ?? 0;
    final double directAffinityPct = percentStats['Direct Affinity Rate'] ?? 0;
    final bool precisionExcess = precisionPct >= 99.5;
    final bool critExcess = critPct >= 75;
    final bool affinityExcess =
        affinityPct >= 39.5 || (affinityPct + directAffinityPct) >= 99.5;
    final String? pathAttrKey = _pathAttributeKey(detail.path);
    final List<String> mainSwapTargets = <String>[
      'maxPhys',
      'power',
      'momentum',
      'agility',
      'crit',
      if (pathAttrKey != null) pathAttrKey,
    ];
    final List<String> otherSwapTargets = <String>[
      'minPhys',
      'allMartialArts',
      'allMysticDmgBoost',
      'vsBossDmg',
    ];

    final List<WwmSlotAudit> audits = <WwmSlotAudit>[];
    final List<WwmGearCandidate> candidates = <WwmGearCandidate>[];
    final List<String> goodKeep = <String>[];
    final List<String> badReplace = <String>[];
    final List<String> raiseValue = <String>[];
    final List<String> notCounted = <String>[];

    for (final WwmGearPiece piece in detail.gear) {
      final String slotTitle = wwmGearSlotTitle(piece.slot, piece.slotName);
      final _WwmPool pool = _poolForPiece(piece);
      final Map<String, int> seenIds = <String, int>{};
      final List<_PendingAffix> pending = <_PendingAffix>[];
      final bool anyMarkedBase =
          piece.affixes.any((WwmAffix a) => a.kind != 'setEffect' && a.isBase);
      int statIndex = 0;

      for (final WwmAffix a in piece.affixes) {
        final int occurrence = seenIds[a.affixId] ?? 0;
        seenIds[a.affixId] = occurrence + 1;
        if (a.kind == 'setEffect') continue;
        final bool isBase = a.isBase || (!anyMarkedBase && statIndex == 0);
        statIndex++;
        final double q = _quality(a.rollQuality);
        final Set<String> allowed = isBase ? pool.base : pool.additional;
        WwmAffixAction action;
        _SwapTarget? target;

        if (!pool.modeled) {
          action = WwmAffixAction.notCounted;
        } else if (!a.known) {
          action = WwmAffixAction.swapAffix;
          target = _targetSource(
            sources,
            const <String>['crit', 'power', 'affinity', 'maxPhys'],
            a.key,
            allowed,
          );
          if (target == null) action = WwmAffixAction.notCounted;
        } else if (a.key == 'vsPlayerDmg') {
          if (allowed.contains('vsBossDmg')) {
            action = WwmAffixAction.swapAffix;
            target = _bossSwapTarget(a, q, allowed);
            if (target == null) action = _valueAction(q, a);
          } else {
            action = _valueAction(q, a);
          }
        } else {
          action = _valueAction(q, a);
        }

        pending.add(_PendingAffix(
          affix: a,
          occurrence: occurrence,
          isBase: isBase,
          quality: q,
          action: action,
          target: target,
        ));
      }

      // Only surplus Affinity / Precision lines are swap candidates; stacking
      // Max Physical Attack / Power / Crit is usually intended.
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
        if (group.value.length < 2) continue;
        if (group.key != 'affinity' && group.key != 'precision') continue;
        _PendingAffix weakest = group.value.first;
        for (final _PendingAffix p in group.value.skip(1)) {
          if (p.quality < weakest.quality) weakest = p;
        }
        if (weakest.action == WwmAffixAction.swapAffix) continue;
        final Set<String> allowed =
            weakest.isBase ? pool.base : pool.additional;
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
          allowed,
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
      final List<_PendingAffix> uncounted = <_PendingAffix>[];

      for (final _PendingAffix p in pending) {
        final WwmAffixAdvice adv = WwmAffixAdvice(
          slot: piece.slot,
          affix: p.affix,
          occurrence: p.occurrence,
          isBase: p.isBase,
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
        if (p.action == WwmAffixAction.notCounted) uncounted.add(p);
      }

      if (!pool.modeled) {
        if (pending.isNotEmpty) {
          notes.add('Not counted by the calculator.');
          notCounted.add(
              '$slotTitle: ${pending.length} stat${pending.length == 1 ? '' : 's'} not counted');
        } else {
          notes.add('Nothing to change.');
        }
      } else {
        for (final _PendingAffix p in swaps) {
          final String label = p.affix.label.isNotEmpty
              ? p.affix.label
              : _statLabel(p.affix.key, 'Stat');
          final String target = p.target?.label ?? 'a better stat';
          final String extra =
              p.affix.key == 'vsPlayerDmg' ? ' for bosses' : '';
          final String kind = p.isBase ? 'base affix' : 'affix';
          notes.add('Change $kind: $label -> $target$extra.');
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
          notes.add('Roll higher: ${labels.join(', ')} ($range).');
        }
        final bool hasCrit = pending
            .any((_PendingAffix p) => p.affix.known && p.affix.key == 'crit');
        final bool swapToCrit =
            swaps.any((_PendingAffix p) => p.target?.key == 'crit');
        if (!hasCrit && !swapToCrit && piece.slot != 21) {
          notes.add('Missing Critical Rate for DPS.');
        }
        if (uncounted.isNotEmpty) {
          notes.add('Not counted by the calculator.');
        }
        if (notes.isEmpty) notes.add('Nothing to change.');
      }

      final int swapCount = swaps.length;
      final int fixCount = swapCount + (raises.isEmpty ? 0 : 1);
      final String status;
      if (!pool.modeled) {
        status = 'check';
      } else if (swaps.isNotEmpty) {
        status = 'bad';
      } else if (raises.isNotEmpty) {
        status = 'minor';
      } else if (uncounted.isNotEmpty) {
        status = 'check';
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

      if (pool.modeled) {
        if (swaps.isNotEmpty) {
          final List<String> swapLabels = swaps
              .map((_PendingAffix p) {
                final String label = p.affix.known
                    ? (p.affix.label.isNotEmpty
                        ? p.affix.label
                        : _statLabel(p.affix.key, 'Stat'))
                    : 'unrecognized stat';
                final String kind = p.isBase ? 'base ' : '';
                return '$kind$label -> ${p.target?.label ?? 'better stat'}';
              })
              .toSet()
              .toList();
          badReplace.add('$slotTitle: ${swapLabels.join(', ')}');
        }
        if (uncounted.isNotEmpty) {
          notCounted.add(
              '$slotTitle: ${uncounted.length} stat${uncounted.length == 1 ? '' : 's'} not counted');
        }
        final List<String> raiseLabels = raises
            .map((_PendingAffix p) => p.affix.label.isNotEmpty
                ? p.affix.label
                : _statLabel(p.affix.key, 'Stat'))
            .toSet()
            .toList();
        if (raiseLabels.isNotEmpty) {
          raiseValue.add('$slotTitle: ${raiseLabels.join(', ')}');
        }
        if (swaps.isEmpty && raises.isEmpty && uncounted.isEmpty) {
          goodKeep.add(slotTitle);
        }
      }

      // One swap candidate per slot is enough to measure its value.
      _PendingAffix? swapToEmit;
      for (final _PendingAffix p in swaps) {
        if (p.target == null) continue;
        swapToEmit = p;
        break;
      }
      if (pool.modeled && swapToEmit != null) {
        final WwmAffix a = swapToEmit.affix;
        final String oldLabel = a.known
            ? (a.label.isNotEmpty ? a.label : _statLabel(a.key, 'Stat'))
            : 'Unrecognized stat';
        final String target = swapToEmit.target!.label;
        final String newId = swapToEmit.target!.affixId;
        final String kind = swapToEmit.isBase ? 'base affix' : 'affix';
        final String change = '$slotTitle $kind: $oldLabel -> $target';
        candidates.add(WwmGearCandidate(
          id: 'swap:${piece.slot}:${a.affixId}:${swapToEmit.occurrence}',
          isSwap: true,
          actionLabel: 'Change stat',
          title: change,
          detail: 'Change to a stat this piece can roll.',
          quality: swapToEmit.quality,
          priority: 0,
          mutation: WwmGearMutation(
            slot: piece.slot,
            slotName: slotTitle,
            affixId: a.affixId,
            occurrence: swapToEmit.occurrence,
            actionLabel: 'Change stat',
            changeText: change,
            newAffixId: newId,
            newRawValue: swapToEmit.target!.rawValue,
            newTier: swapToEmit.target!.tier,
          ),
        ));
      }

      if (pool.modeled) {
        final List<_PendingAffix> legalPending = pending
            .where((_PendingAffix p) =>
                p.affix.known &&
                p.affix.key.isNotEmpty &&
                (p.isBase ? pool.base : pool.additional).contains(p.affix.key))
            .toList();
        final Set<String> seenTargets = <String>{};
        if (swapToEmit != null && swapToEmit.target != null) {
          seenTargets.add(
              '${swapToEmit.affix.affixId}#${swapToEmit.occurrence}#${swapToEmit.target!.key}');
        }
        bool addExploreSwap(_PendingAffix p, String targetKey, int priority) {
          final Set<String> allowed = p.isBase ? pool.base : pool.additional;
          if (p.affix.key == targetKey || !allowed.contains(targetKey)) {
            return false;
          }
          final String dedupe = '${p.affix.affixId}#${p.occurrence}#$targetKey';
          if (!seenTargets.add(dedupe)) return false;
          final _SwapTarget? target =
              _targetForKey(targetKey, sources, allowed);
          if (target == null) return false;
          final String oldLabel = p.affix.label.isNotEmpty
              ? p.affix.label
              : _statLabel(p.affix.key, 'Stat');
          final String change =
              '$slotTitle ${p.isBase ? 'base affix' : 'affix'}: $oldLabel -> ${target.label}';
          candidates.add(WwmGearCandidate(
            id: 'swap:${piece.slot}:${p.affix.affixId}:${p.occurrence}:$targetKey',
            isSwap: true,
            actionLabel: 'Change stat',
            title: change,
            detail: 'Test replacing this stat with ${target.label}.',
            quality: p.quality,
            priority: priority,
            mutation: WwmGearMutation(
              slot: piece.slot,
              slotName: slotTitle,
              affixId: p.affix.affixId,
              occurrence: p.occurrence,
              actionLabel: 'Change stat',
              changeText: change,
              newAffixId: target.affixId,
              newRawValue: target.rawValue,
              newTier: target.tier,
            ),
          ));
          return true;
        }

        // Rate/excess stats: test every useful legal replacement, not just
        // one guessed stat. The calculator decides which one really wins.
        void testRateSwaps(_PendingAffix p, {required bool includeOther}) {
          for (final String target in mainSwapTargets) {
            addExploreSwap(p, target, 1);
          }
          if (includeOther) {
            for (final String target in otherSwapTargets) {
              addExploreSwap(p, target, 2);
            }
          }
        }

        for (final _PendingAffix p in legalPending) {
          if (p.affix.key == 'affinity') {
            testRateSwaps(p, includeOther: affinityExcess);
          } else if (p.affix.key == 'precision' && precisionExcess) {
            testRateSwaps(p, includeOther: true);
          } else if (p.affix.key == 'crit' && critExcess) {
            testRateSwaps(p, includeOther: true);
          }
        }

        // One general sideways swap per piece, using its weakest stat line
        // and a useful stat the piece does not have yet.
        if (legalPending.isNotEmpty) {
          _PendingAffix source = legalPending.first;
          int bestScore = 999;
          double bestQ = 2;
          for (final _PendingAffix p in legalPending) {
            final int score = _statExploreRank(p.affix.key);
            if (score < bestScore ||
                (score == bestScore && p.quality < bestQ)) {
              source = p;
              bestScore = score;
              bestQ = p.quality;
            }
          }
          final Set<String> allowed =
              source.isBase ? pool.base : pool.additional;
          final Set<String> present =
              pending.map((_PendingAffix p) => p.affix.key).toSet();
          for (final String key in const <String>[
            'crit',
            'momentum',
            'power',
            'agility',
            'maxPhys',
            'minPhys',
            'allMartialArts',
            'allMysticDmgBoost',
            'vsBossDmg',
          ]) {
            if (!allowed.contains(key) ||
                present.contains(key) ||
                key == source.affix.key) {
              continue;
            }
            if (addExploreSwap(source, key, 3)) break;
          }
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
            actionLabel: 'Roll higher',
            title: '$slotTitle: $label',
            detail: 'Same stat, roll higher ($pct% of max -> 100%).',
            quality: p.quality,
            priority: 2,
            mutation: WwmGearMutation(
              slot: piece.slot,
              slotName: slotTitle,
              affixId: a.affixId,
              occurrence: p.occurrence,
              actionLabel: 'Roll higher',
              changeText: '$slotTitle: $label ($pct% of max -> 100%)',
              newRawValue: newRaw,
              newTier: 3,
            ),
          ));
        }
      }
    }

    candidates.sort((WwmGearCandidate a, WwmGearCandidate b) {
      if (a.priority != b.priority) return a.priority.compareTo(b.priority);
      if (a.isSwap != b.isSwap) return a.isSwap ? -1 : 1;
      return a.quality.compareTo(b.quality);
    });

    return WwmGearAdvice(
      slots: audits,
      candidates: candidates,
      goodKeep: goodKeep,
      badReplace: badReplace,
      raiseValue: raiseValue,
      notCounted: notCounted,
    );
  }
}

WwmAffixAction _valueAction(double q, WwmAffix a) {
  if (q > 0.02 && a.value > 0 && q < 0.9) return WwmAffixAction.raiseValue;
  return WwmAffixAction.keep;
}

class _PendingAffix {
  final WwmAffix affix;
  final int occurrence;
  final bool isBase;
  final double quality;
  WwmAffixAction action;
  _SwapTarget? target;

  _PendingAffix({
    required this.affix,
    required this.occurrence,
    required this.isBase,
    required this.quality,
    required this.action,
    this.target,
  });
}

class _WwmPool {
  final bool modeled;
  final Set<String> base;
  final Set<String> additional;

  const _WwmPool({
    required this.modeled,
    required this.base,
    required this.additional,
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

_WwmPool _poolForPiece(WwmGearPiece piece) {
  final WwmGearLegalPool fromServer = piece.legalPool;
  if (fromServer.modeled) {
    return _WwmPool(
      modeled: true,
      base: fromServer.base.toSet(),
      additional: fromServer.additional.toSet(),
    );
  }
  return _fallbackPool(piece.slot);
}

_WwmPool _fallbackPool(int slot) {
  const Set<String> universal = <String>{
    'maxHp',
    'physicalDefense',
    'body',
    'defense',
  };
  const Set<String> elemental = <String>{
    'minBellstrike',
    'maxBellstrike',
    'minStonesplit',
    'maxStonesplit',
    'minSilkbind',
    'maxSilkbind',
    'minBamboocut',
    'maxBamboocut',
  };
  if (slot == 9 || slot == 21) {
    return const _WwmPool(
        modeled: false, base: <String>{}, additional: <String>{});
  }
  if (slot == 1 || slot == 2) {
    return _WwmPool(
      modeled: true,
      base: const <String>{
        'minPhys',
        'maxPhys',
        'minVoidAttack',
        'maxVoidAttack',
        'agility',
        'momentum',
        ...elemental,
      },
      additional: const <String>{
        'power',
        'agility',
        'momentum',
        'minPhys',
        'maxPhys',
        'minVoidAttack',
        'maxVoidAttack',
        'precision',
        'crit',
        'affinity',
        ...universal,
      },
    );
  }
  if (slot == 10 || slot == 11) {
    return const _WwmPool(
      modeled: true,
      base: <String>{
        'minPhys',
        'maxPhys',
        ...elemental,
      },
      additional: <String>{
        'power',
        'agility',
        'momentum',
        'minPhys',
        'maxPhys',
        ...elemental,
        'precision',
        'crit',
        'affinity',
        'allMartialArts',
        ...universal,
      },
    );
  }
  if (slot == 3 || slot == 4) {
    return const _WwmPool(
      modeled: true,
      base: <String>{
        'maxHp',
        'physicalDefense',
        'precision',
        'crit',
        'affinity'
      },
      additional: <String>{
        'power',
        'agility',
        'momentum',
        'minPhys',
        'maxPhys',
        ...elemental,
        'precision',
        'crit',
        'affinity',
        'allMysticDmgBoost',
        ...universal,
      },
    );
  }
  if (slot == 5 || slot == 8) {
    return const _WwmPool(
      modeled: true,
      base: <String>{
        'maxHp',
        'physicalDefense',
        'precision',
        'crit',
        'affinity',
        'body',
        'power',
      },
      additional: <String>{
        'power',
        'agility',
        'momentum',
        'minPhys',
        'maxPhys',
        ...elemental,
        'precision',
        'crit',
        'affinity',
        'vsBossDmg',
        'vsPlayerDmg',
        ...universal,
      },
    );
  }
  return const _WwmPool(
      modeled: false, base: <String>{}, additional: <String>{});
}

_SwapTarget? _targetSource(
  Map<String, _StatSource> sources,
  List<String> priority,
  String excludeKey,
  Set<String> allowed,
) {
  for (final String key in priority) {
    if (key == excludeKey) continue;
    if (!allowed.contains(key)) continue;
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

_SwapTarget? _bossSwapTarget(WwmAffix affix, double q, Set<String> allowed) {
  if (!allowed.contains('vsBossDmg')) return null;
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

class _TargetSpec {
  final String label;
  final String affixId;
  final double rawValue;

  const _TargetSpec(this.label, this.affixId, this.rawValue);
}

const Map<String, _TargetSpec> _targetSpecs = <String, _TargetSpec>{
  'crit': _TargetSpec('Critical Rate', '120104', 0.104),
  'precision': _TargetSpec('Precision Rate', '120103', 0.094),
  'affinity': _TargetSpec('Affinity Rate', '120105', 0.052),
  'power': _TargetSpec('Power', '130102', 57.4),
  'momentum': _TargetSpec('Momentum', '130105', 57.4),
  'agility': _TargetSpec('Agility', '130104', 57.4),
  'maxPhys': _TargetSpec('Max Physical Attack', '110102', 90.6),
  'minPhys': _TargetSpec('Min Physical Attack', '110101', 90.6),
  'allMartialArts': _TargetSpec('All Martial Arts Boost', '140127', 0.036),
  'allMysticDmgBoost':
      _TargetSpec('All Mystic Skill DMG Boost', '100931001', 0.114),
  'vsBossDmg': _TargetSpec('Boss DMG Boost', '10194124', 0.038),
  'maxBellstrike': _TargetSpec('Max Bellstrike Attack', '10193111', 51.4),
  'maxStonesplit': _TargetSpec('Max Stonesplit Attack', '110106', 51.4),
  'maxSilkbind': _TargetSpec('Max Silkbind Attack', '110108', 51.4),
  'maxBamboocut': _TargetSpec('Max Bamboocut Attack', '110110', 51.4),
};

String? _pathAttributeKey(String? path) {
  final String p = (path ?? '').trim().toLowerCase();
  if (p.isEmpty) return null;
  if (p.contains('bolt') || p.contains('splendor') || p.contains('umbra')) {
    return 'maxBellstrike';
  }
  if (p.contains('might') || p.contains('strength')) {
    return 'maxStonesplit';
  }
  if (p.contains('jade') || p.contains('deluge')) return 'maxSilkbind';
  if (p.contains('wind') ||
      p.contains('dust') ||
      p.contains('kite') ||
      p.contains('draught')) {
    return 'maxBamboocut';
  }
  return null;
}

_SwapTarget? _targetForKey(
  String key,
  Map<String, _StatSource> sources,
  Set<String> allowed,
) {
  if (!allowed.contains(key)) return null;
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
  final _TargetSpec? spec = _targetSpecs[key];
  if (spec == null) return null;
  return _SwapTarget(
    key: key,
    label: spec.label,
    affixId: spec.affixId,
    rawValue: spec.rawValue,
    tier: 3,
  );
}

int _statExploreRank(String key) {
  const Map<String, int> ranks = <String, int>{
    'crit': 10,
    'maxPhys': 9,
    'power': 9,
    'momentum': 9,
    'agility': 8,
    'allMartialArts': 8,
    'allMysticDmgBoost': 8,
    'vsBossDmg': 9,
    'maxBellstrike': 7,
    'affinity': 5,
    'precision': 5,
  };
  return ranks[key] ?? 4;
}

Map<String, double> _readPercentStats(WwmBuildDetail detail) {
  final Map<String, double> out = <String, double>{};
  void put(String label, dynamic raw) {
    if (label.isEmpty || raw == null) return;
    final String text = raw.toString();
    final RegExpMatch? m = RegExp(r'-?\d+(?:\.\d+)?').firstMatch(text);
    if (m == null) return;
    final double? n = double.tryParse(m.group(0)!);
    if (n == null) return;
    out[label] = n;
  }

  for (final WwmStatEntry e in detail.statEntries) {
    put(e.label, e.value);
  }
  detail.stats.forEach((String label, num value) {
    put(label, value);
  });
  return out;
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
