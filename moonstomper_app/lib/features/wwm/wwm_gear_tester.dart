import 'dart:async';
import 'dart:io' show Platform;
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import '../../core/storage/local_storage.dart';
import 'models/wwm_pair_options.dart';
import 'wwm_gear_advisor.dart';
import 'wwm_site_calculator.dart';

/// User-selectable processing speed for upgrade tests. Faster modes run more
/// headless calculator WebViews in parallel and use more CPU and memory.
enum WwmGearTestSpeed { normal, fast, max }

class WwmGearProgress {
  final int done;
  final int total;
  final String label;

  const WwmGearProgress({
    required this.done,
    required this.total,
    required this.label,
  });
}

class WwmGearTestOutcome {
  final List<WwmGearMutation> mutations;
  final double dps;
  final double? graduationRate;
  final double dpsDelta;
  final double? perfectDelta;
  final List<String> equivalentChanges;

  const WwmGearTestOutcome({
    required this.mutations,
    required this.dps,
    required this.graduationRate,
    required this.dpsDelta,
    required this.perfectDelta,
    this.equivalentChanges = const <String>[],
  });

  bool get isCombo => mutations.length > 1;
  String get actionLabel =>
      isCombo ? '${mutations.length} changes' : mutations.first.actionLabel;
}

class WwmGearTestReport {
  final double baselineDps;
  final double? baselinePerfect;
  final List<WwmGearTestOutcome> best;
  final int testedCount;
  final int singleCount;
  final Duration elapsed;
  final List<String> notes;
  final DateTime testedAt;

  const WwmGearTestReport({
    required this.baselineDps,
    required this.baselinePerfect,
    required this.best,
    required this.testedCount,
    required this.singleCount,
    required this.elapsed,
    required this.notes,
    required this.testedAt,
  });
}

class WwmGearTester {
  WwmGearTester._();
  static final WwmGearTester instance = WwmGearTester._();

  static const int maxSingleTests = 24;
  static const Duration idleRelease = Duration(seconds: 60);

  /// Default parallel headless calculator WebViews on desktop. Mobile
  /// platforms default to 2 because each headless WebView costs memory.
  static const int maxParallelTests = 3;
  static const String speedStorageKey = 'wwm_gear_test_speed';

  final List<WwmSiteCalculator> _workers = <WwmSiteCalculator>[];
  Timer? _idleTimer;
  final Map<String, WwmGearTestReport> _cache = <String, WwmGearTestReport>{};
  WwmGearTestSpeed? _speed;

  @visibleForTesting
  Future<WwmSiteResult> Function(
    Map<String, dynamic> roleInfo,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  )? calculateOverride;

  @visibleForTesting
  int? parallelLimitOverride;

  @visibleForTesting
  static int? cpuCountOverride;

  WwmGearTestReport? cached(String cacheKey) => _cache[cacheKey];

  @visibleForTesting
  void resetForTesting() {
    _idleTimer?.cancel();
    _idleTimer = null;
    for (final WwmSiteCalculator w in _workers) {
      unawaited(w.dispose());
    }
    _workers.clear();
    _cache.clear();
    calculateOverride = null;
    parallelLimitOverride = null;
    _speed = null;
    cpuCountOverride = null;
    unawaited(LocalStorage.instance.remove(speedStorageKey));
  }

  /// Selected processing speed (persisted across app restarts).
  WwmGearTestSpeed get speed {
    return _speed ??= _readStoredSpeed();
  }

  Future<void> setSpeed(WwmGearTestSpeed value) async {
    _speed = value;
    await LocalStorage.instance.setString(speedStorageKey, value.name);
  }

  WwmGearTestSpeed _readStoredSpeed() {
    final String? raw = LocalStorage.instance.getString(speedStorageKey);
    for (final WwmGearTestSpeed s in WwmGearTestSpeed.values) {
      if (s.name == raw) return s;
    }
    return WwmGearTestSpeed.normal;
  }

  static int get _cpuCount {
    final int? override = cpuCountOverride;
    if (override != null) return override < 1 ? 1 : override;
    try {
      return math.max(1, Platform.numberOfProcessors);
    } catch (_) {
      return 4;
    }
  }

  /// Parallel headless WebViews used for each speed level. Defaults stay at
  /// 3 on desktop and 2 on mobile. Fast/Max never exceed the logical CPU
  /// count, because extra WebView renderers just fight for CPU.
  static int lanesForSpeed(WwmGearTestSpeed speed) {
    if (kIsWeb) return 1;
    final bool mobile = defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;
    final int floor = mobile ? 2 : maxParallelTests;
    final int desired;
    switch (speed) {
      case WwmGearTestSpeed.normal:
        return floor;
      case WwmGearTestSpeed.fast:
        desired = mobile ? 3 : 5;
      case WwmGearTestSpeed.max:
        desired = mobile ? 5 : 8;
    }
    return math.min(desired, math.max(floor, _cpuCount));
  }

  int get _parallelLimit {
    final int? override = parallelLimitOverride;
    if (override != null) return override < 1 ? 1 : override;
    return lanesForSpeed(speed);
  }

  WwmSiteCalculator _workerForLane(int lane) {
    while (_workers.length <= lane) {
      _workers.add(WwmSiteCalculator(
        reusePage: true,
        includeBreakdown: false,
      ));
    }
    return _workers[lane];
  }

  Future<WwmGearTestReport> testBuild({
    required String cacheKey,
    required Map<String, dynamic> roleInfo,
    required WwmGearAdvice advice,
    required double baselineDps,
    double? baselinePerfect,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
    void Function(WwmGearProgress progress)? onProgress,
    bool force = false,
  }) async {
    if (!force) {
      final WwmGearTestReport? hit = _cache[cacheKey];
      if (hit != null) return hit;
    }
    if (!advice.hasCandidates) {
      throw StateError('No gear changes found to test.');
    }

    final List<WwmGearCandidate> singles =
        advice.candidates.take(maxSingleTests).toList();
    final Stopwatch watch = Stopwatch()..start();
    final List<String> notes = <String>[];

    final int estimatedTotal = singles.length +
        (singles.length >= 2 ? 1 : 0) +
        (singles.length >= 3 ? 1 : 0);
    int done = 0;

    // Run candidates in parallel lanes, one headless WebView calculator per
    // lane. Each lane pulls the next candidate from a shared queue so slower
    // candidates never stall the other lanes.
    final List<_SingleResult?> singleSlots =
        List<_SingleResult?>.filled(singles.length, null);
    final List<String?> singleNotes =
        List<String?>.filled(singles.length, null);
    int nextSingle = 0;
    Future<void> singleLane(int lane) async {
      while (true) {
        final int i = nextSingle++;
        if (i >= singles.length) return;
        final WwmGearCandidate c = singles[i];
        _report(onProgress,
            WwmGearProgress(done: done, total: estimatedTotal, label: c.title));
        try {
          final Map<String, dynamic> modified = c.mutation.apply(roleInfo);
          final WwmSiteResult res =
              await _calculate(lane, modified, optionsForPair);
          final WwmGearTestOutcome out = _outcome(
            <WwmGearMutation>[c.mutation],
            res,
            baselineDps,
            baselinePerfect,
          );
          singleSlots[i] = _SingleResult(candidate: c, outcome: out);
          if (out.dpsDelta.abs() < 0.01) {
            singleNotes[i] =
                'No DPS change (site ignored or no gain): ${c.title}';
          }
        } catch (_) {
          singleNotes[i] =
              'Skipped (calculator rejected or timed out): ${c.title}';
        } finally {
          done++;
        }
      }
    }

    final int singleLanes = math.min(_parallelLimit, singles.length);
    await Future.wait(<Future<void>>[
      for (int lane = 0; lane < singleLanes; lane++) singleLane(lane),
    ]);

    final List<_SingleResult> singleResults = <_SingleResult>[
      for (final _SingleResult? r in singleSlots)
        if (r != null) r,
    ];
    for (final String? note in singleNotes) {
      if (note != null) notes.add(note);
    }

    final List<_SingleResult> rankedPositive = singleResults
        .where((_SingleResult r) => r.outcome.dpsDelta > 0)
        .toList()
      ..sort((_SingleResult a, _SingleResult b) =>
          b.outcome.dpsDelta.compareTo(a.outcome.dpsDelta));
    final List<WwmGearCandidate> rankedCandidates = rankedPositive
        .map((_SingleResult r) => r.candidate)
        .toList(growable: false);
    final List<WwmGearTestOutcome> singleOutcomes = singleResults
        .map((_SingleResult r) => r.outcome)
        .toList(growable: false);

    final List<List<WwmGearCandidate>> combosToRun = <List<WwmGearCandidate>>[];
    final List<List<WwmGearCandidate>> comboCandidates =
        <List<WwmGearCandidate>>[];
    // Only one change per line of gear can be worn at the same time.
    final Set<String> usedLines = <String>{};
    final List<WwmGearCandidate> combinable = <WwmGearCandidate>[
      for (final WwmGearCandidate c in rankedCandidates)
        if (usedLines.add('${c.mutation.slot}/${c.mutation.affixId}')) c,
    ];
    if (combinable.length >= 2) {
      comboCandidates.add(combinable.take(2).toList());
    }
    if (combinable.length >= 3) {
      comboCandidates.add(combinable.take(3).toList());
    }
    final Set<String> testedComboKeys = <String>{};
    for (final List<WwmGearCandidate> combo in comboCandidates) {
      final String key = combo.map((WwmGearCandidate c) => c.id).join('+');
      if (!testedComboKeys.add(key)) continue;
      combosToRun.add(combo);
    }

    final List<WwmGearTestOutcome?> comboSlots =
        List<WwmGearTestOutcome?>.filled(combosToRun.length, null);
    final List<String?> comboNotes =
        List<String?>.filled(combosToRun.length, null);
    int nextCombo = 0;
    Future<void> comboLane(int lane) async {
      while (true) {
        final int i = nextCombo++;
        if (i >= combosToRun.length) return;
        final List<WwmGearCandidate> combo = combosToRun[i];
        _report(
          onProgress,
          WwmGearProgress(
            done: done,
            total: estimatedTotal,
            label: 'Testing combined changes (${combo.length})',
          ),
        );
        try {
          Map<String, dynamic> modified = roleInfo;
          for (final WwmGearCandidate c in combo) {
            modified = c.mutation.apply(modified);
          }
          final WwmSiteResult res =
              await _calculate(lane, modified, optionsForPair);
          comboSlots[i] = _outcome(
            combo.map((WwmGearCandidate c) => c.mutation).toList(),
            res,
            baselineDps,
            baselinePerfect,
          );
        } catch (_) {
          comboNotes[i] =
              'Skipped combination (calculator rejected or timed out).';
        } finally {
          done++;
        }
      }
    }

    final int comboLanes = math.min(_parallelLimit, combosToRun.length);
    await Future.wait(<Future<void>>[
      for (int lane = 0; lane < comboLanes; lane++) comboLane(lane),
    ]);

    final List<WwmGearTestOutcome> combos = <WwmGearTestOutcome>[
      for (final WwmGearTestOutcome? o in comboSlots)
        if (o != null) o,
    ];
    for (final String? note in comboNotes) {
      if (note != null) notes.add(note);
    }

    final List<WwmGearTestOutcome> all = <WwmGearTestOutcome>[
      ...singleOutcomes,
      ...combos
    ]..sort(
        (WwmGearTestOutcome a, WwmGearTestOutcome b) => b.dps.compareTo(a.dps));
    watch.stop();
    _scheduleIdleRelease();

    final List<WwmGearTestOutcome> wins = all
        .where((WwmGearTestOutcome o) => o.dpsDelta > 0.01)
        .toList(growable: false);
    final List<WwmGearTestOutcome> distinctWins = <WwmGearTestOutcome>[];
    final Map<String, WwmGearTestOutcome> byResult =
        <String, WwmGearTestOutcome>{};
    for (final WwmGearTestOutcome o in wins) {
      final String resultKey =
          '${o.dps.toStringAsFixed(1)}|${o.graduationRate?.toStringAsFixed(1) ?? ''}';
      final WwmGearTestOutcome? existing = byResult[resultKey];
      if (existing == null) {
        final WwmGearTestOutcome copy = WwmGearTestOutcome(
          mutations: o.mutations,
          dps: o.dps,
          graduationRate: o.graduationRate,
          dpsDelta: o.dpsDelta,
          perfectDelta: o.perfectDelta,
          equivalentChanges: <String>[],
        );
        byResult[resultKey] = copy;
        distinctWins.add(copy);
      } else if (o.mutations.length == existing.mutations.length) {
        for (final WwmGearMutation m in o.mutations) {
          final String change = m.changeText;
          if (existing.mutations
                  .every((WwmGearMutation e) => e.changeText != change) &&
              !existing.equivalentChanges.contains(change)) {
            existing.equivalentChanges.add(change);
          }
        }
      }
    }
    final WwmGearTestReport report = WwmGearTestReport(
      baselineDps: baselineDps,
      baselinePerfect: baselinePerfect,
      best: distinctWins.take(3).toList(growable: false),
      testedCount: singleOutcomes.length + combos.length,
      singleCount: singleOutcomes.length,
      elapsed: watch.elapsed,
      notes: notes,
      testedAt: DateTime.now().toUtc(),
    );
    if (report.best.isNotEmpty) _cache[cacheKey] = report;
    return report;
  }

  Future<WwmSiteResult> _calculate(
    int lane,
    Map<String, dynamic> roleInfo,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  ) {
    final override = calculateOverride;
    if (override != null) return override(roleInfo, optionsForPair);
    _idleTimer?.cancel();
    return _workerForLane(lane)
        .calculate(roleInfo, optionsForPair: optionsForPair);
  }

  WwmGearTestOutcome _outcome(
    List<WwmGearMutation> mutations,
    WwmSiteResult res,
    double baselineDps,
    double? baselinePerfect,
  ) {
    final double? perfectDelta =
        res.graduationRate != null && baselinePerfect != null
            ? res.graduationRate! - baselinePerfect
            : null;
    return WwmGearTestOutcome(
      mutations: mutations,
      dps: res.dps,
      graduationRate: res.graduationRate,
      dpsDelta: res.dps - baselineDps,
      perfectDelta: perfectDelta,
    );
  }

  void _report(
    void Function(WwmGearProgress progress)? onProgress,
    WwmGearProgress p,
  ) {
    if (onProgress == null) return;
    try {
      onProgress(p);
    } catch (_) {}
  }

  void _scheduleIdleRelease() {
    _idleTimer?.cancel();
    _idleTimer = Timer(idleRelease, () {
      final List<WwmSiteCalculator> workers =
          List<WwmSiteCalculator>.of(_workers);
      _workers.clear();
      _idleTimer = null;
      for (final WwmSiteCalculator w in workers) {
        unawaited(w.dispose());
      }
    });
  }
}

class _SingleResult {
  final WwmGearCandidate candidate;
  final WwmGearTestOutcome outcome;

  const _SingleResult({required this.candidate, required this.outcome});
}
