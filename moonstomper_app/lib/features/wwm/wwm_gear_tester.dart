import 'dart:async';

import 'package:flutter/foundation.dart';

import 'models/wwm_pair_options.dart';
import 'wwm_gear_advisor.dart';
import 'wwm_site_calculator.dart';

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

  WwmSiteCalculator? _worker;
  Timer? _idleTimer;
  final Map<String, WwmGearTestReport> _cache = <String, WwmGearTestReport>{};

  @visibleForTesting
  Future<WwmSiteResult> Function(
    Map<String, dynamic> roleInfo,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  )? calculateOverride;

  WwmGearTestReport? cached(String cacheKey) => _cache[cacheKey];

  @visibleForTesting
  void resetForTesting() {
    _idleTimer?.cancel();
    _idleTimer = null;
    _worker = null;
    _cache.clear();
    calculateOverride = null;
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
    final List<_SingleResult> singleResults = <_SingleResult>[];

    final int estimatedTotal = singles.length +
        (singles.length >= 2 ? 1 : 0) +
        (singles.length >= 3 ? 1 : 0);
    int done = 0;

    for (final WwmGearCandidate c in singles) {
      _report(onProgress,
          WwmGearProgress(done: done, total: estimatedTotal, label: c.title));
      try {
        final Map<String, dynamic> modified = c.mutation.apply(roleInfo);
        final WwmSiteResult res = await _calculate(modified, optionsForPair);
        final WwmGearTestOutcome out = _outcome(
          <WwmGearMutation>[c.mutation],
          res,
          baselineDps,
          baselinePerfect,
        );
        singleResults.add(_SingleResult(candidate: c, outcome: out));
        if (out.dpsDelta.abs() < 0.01) {
          notes.add('No DPS change (site ignored or no gain): ${c.title}');
        }
      } catch (_) {
        notes.add('Skipped (calculator rejected or timed out): ${c.title}');
      }
      done++;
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

    final List<WwmGearTestOutcome> combos = <WwmGearTestOutcome>[];
    final Set<String> testedComboKeys = <String>{};
    final List<List<WwmGearCandidate>> comboCandidates =
        <List<WwmGearCandidate>>[];
    if (rankedCandidates.length >= 2) {
      comboCandidates.add(rankedCandidates.take(2).toList());
    }
    if (rankedCandidates.length >= 3) {
      comboCandidates.add(rankedCandidates.take(3).toList());
    }
    for (final List<WwmGearCandidate> combo in comboCandidates) {
      final String key = combo.map((WwmGearCandidate c) => c.id).join('+');
      if (!testedComboKeys.add(key)) continue;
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
        final WwmSiteResult res = await _calculate(modified, optionsForPair);
        combos.add(_outcome(
          combo.map((WwmGearCandidate c) => c.mutation).toList(),
          res,
          baselineDps,
          baselinePerfect,
        ));
      } catch (_) {
        notes.add('Skipped combination (calculator rejected or timed out).');
      }
      done++;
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
    Map<String, dynamic> roleInfo,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  ) {
    final override = calculateOverride;
    if (override != null) return override(roleInfo, optionsForPair);
    _idleTimer?.cancel();
    _worker ??= WwmSiteCalculator();
    return _worker!.calculate(roleInfo, optionsForPair: optionsForPair);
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
      final WwmSiteCalculator? w = _worker;
      _worker = null;
      _idleTimer = null;
      if (w != null) unawaited(w.dispose());
    });
  }
}

class _SingleResult {
  final WwmGearCandidate candidate;
  final WwmGearTestOutcome outcome;

  const _SingleResult({required this.candidate, required this.outcome});
}
