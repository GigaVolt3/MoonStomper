import 'dart:async';

import 'package:flutter/foundation.dart';

/// Collaborator owning voice session epochs, disposal state, per-peer
/// negotiation serialization, ICE restart budgets/timers, and rejoin backoff.
///
/// PRJ-96: extracted from [VoiceCallService] with behaviour preserved.
class VoiceSessionRecovery {
  VoiceSessionRecovery({
    Duration disconnectRetryDelay = const Duration(seconds: 5),
    Duration recoveryRecheckDelay = const Duration(seconds: 8),
  })  : _disconnectRetryDelay = disconnectRetryDelay,
        _recoveryRecheckDelay = recoveryRecheckDelay;

  final Duration _disconnectRetryDelay;
  final Duration _recoveryRecheckDelay;

  int _epoch = 0;
  bool _disposed = false;
  final Map<String, Future<void>> _negotiation = <String, Future<void>>{};
  final Map<String, int> _iceRestartBudget = <String, int>{};
  final Set<Timer> _recoveryTimers = <Timer>{};
  Future<void>? _rejoinTask;
  int _rejoinAbort = 0;
  bool _inRejoin = false;

  int get epoch => _epoch;
  bool get isDisposed => _disposed;
  int get activeTimerCount => _recoveryTimers.length;

  int advanceEpoch() => ++_epoch;

  bool isCurrent(int targetEpoch) => targetEpoch == _epoch && !_disposed;

  void markDisposed() {
    _disposed = true;
    _epoch++;
    cancelAllTimers();
  }

  void abortRejoinIfExternal() {
    if (!_inRejoin) {
      _rejoinAbort++;
    }
  }

  void clearNegotiation(String peerId) {
    _negotiation.remove(peerId);
  }

  void clearRestartBudget(String peerId) {
    _iceRestartBudget.remove(peerId);
  }

  void clearSessionState() {
    _iceRestartBudget.clear();
    _rejoinTask = null;
  }

  /// Claims the next ICE-restart attempt for [peerId] up to [maxAttempts].
  /// Returns null when the restart budget is exhausted.
  int? claimRestartAttempt(String peerId, {int maxAttempts = 2}) {
    final int attempt = (_iceRestartBudget[peerId] ?? 0) + 1;
    if (attempt > maxAttempts) {
      return null;
    }
    _iceRestartBudget[peerId] = attempt;
    return attempt;
  }

  void cancelTimer(Timer? timer) {
    if (timer == null) return;
    timer.cancel();
    _recoveryTimers.remove(timer);
  }

  void cancelAllTimers() {
    for (final Timer t in _recoveryTimers.toList(growable: false)) {
      t.cancel();
    }
    _recoveryTimers.clear();
  }

  Timer scheduleDisconnectRetry({
    required int expectedEpoch,
    required bool Function() shouldRetry,
    required Future<void> Function() onRetry,
    void Function(Timer timer)? onExpired,
  }) {
    late final Timer timer;
    timer = Timer(_disconnectRetryDelay, () {
      _recoveryTimers.remove(timer);
      onExpired?.call(timer);
      if (isCurrent(expectedEpoch) && shouldRetry()) {
        unawaited(onRetry());
      }
    });
    _recoveryTimers.add(timer);
    return timer;
  }

  Timer scheduleRecoveryRecheck({
    required int expectedEpoch,
    required bool Function() shouldRecheck,
    required Future<void> Function() onRecheck,
    void Function(Timer timer)? onExpired,
  }) {
    late final Timer timer;
    timer = Timer(_recoveryRecheckDelay, () {
      _recoveryTimers.remove(timer);
      onExpired?.call(timer);
      if (isCurrent(expectedEpoch) && shouldRecheck()) {
        unawaited(onRecheck());
      }
    });
    _recoveryTimers.add(timer);
    return timer;
  }

  Future<void> negotiate(
    String peerId,
    bool Function() isClosed,
    Future<void> Function() body,
  ) async {
    final Future<void> prev = _negotiation[peerId] ?? Future<void>.value();
    final Future<void> next =
        prev.then((dynamic _) {}, onError: (dynamic _) {}).then((_) async {
      if (isClosed()) return;
      try {
        await body();
      } catch (e) {
        debugPrint('[Voice] negotiate $peerId: $e');
      }
    });
    _negotiation[peerId] = next;
    await next;
  }

  Future<void> runRejoin({
    required Future<void> Function() leaveSession,
    required Future<void> Function({required bool usePrevPeer}) joinSession,
    required Future<void> Function() restoreAudioState,
    required void Function(int attempt, Object error) onAttemptFailed,
    required void Function() onOffline,
  }) async {
    final Future<void>? pending = _rejoinTask;
    if (pending != null) return pending;
    final Future<void> task = _doRejoin(
      leaveSession: leaveSession,
      joinSession: joinSession,
      restoreAudioState: restoreAudioState,
      onAttemptFailed: onAttemptFailed,
      onOffline: onOffline,
    );
    _rejoinTask = task;
    try {
      await task;
    } finally {
      if (identical(_rejoinTask, task)) {
        _rejoinTask = null;
      }
    }
  }

  Future<void> _doRejoin({
    required Future<void> Function() leaveSession,
    required Future<void> Function({required bool usePrevPeer}) joinSession,
    required Future<void> Function() restoreAudioState,
    required void Function(int attempt, Object error) onAttemptFailed,
    required void Function() onOffline,
  }) async {
    final int token = _rejoinAbort;
    for (int attempt = 1; attempt <= 5; attempt++) {
      if (token != _rejoinAbort) return;
      try {
        _inRejoin = true;
        await leaveSession();
        _inRejoin = false;
        if (token != _rejoinAbort) return;
        await joinSession(usePrevPeer: attempt == 1);
        if (token != _rejoinAbort) return;
        await restoreAudioState();
        return;
      } catch (e) {
        _inRejoin = false;
        onAttemptFailed(attempt, e);
        await Future<void>.delayed(Duration(seconds: attempt));
      }
    }
    if (token != _rejoinAbort) return;
    onOffline();
  }
}
