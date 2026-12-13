import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';

import '../../core/api/api_client.dart';
import '../../state/auth_controller.dart';
import 'code_repository.dart';

enum CodeFilterTab { all, unused, used, expired }

class CarouselCopyResult {
  final String? copiedCode;
  final String? nextCode;
  final String? error;

  const CarouselCopyResult({
    this.copiedCode,
    this.nextCode,
    this.error,
  });
}

class RedeemCodesController extends ChangeNotifier {
  final CodeRepository _repo;
  final int Function() _nowFn;
  final bool Function()? _isAuthenticatedFn;

  RedeemCodesController({
    CodeRepository? repository,
    int Function()? nowFn,
    bool Function()? isAuthenticatedFn,
  })  : _repo = repository ?? CodeRepository(),
        _nowFn = nowFn ?? (() => DateTime.now().millisecondsSinceEpoch),
        _isAuthenticatedFn = isAuthenticatedFn;

  List<RedeemCodeEntry> _codes = <RedeemCodeEntry>[];
  CodeStatsSummary _stats = const CodeStatsSummary(used: 0, left: 0, total: 0);
  List<PendingCodeAction> _pendingActions = <PendingCodeAction>[];
  bool _loading = false;
  bool _refreshing = false;
  bool _authenticated = false;
  bool _isOffline = false;
  bool _isStale = false;
  bool _isUnavailable = false;
  String? _updatedAt;
  String? _error;
  String? _selectedCode;
  String? _carouselCode;
  String? _lastCopiedCode;
  CodeFilterTab _activeTab = CodeFilterTab.all;
  String _searchQuery = '';
  bool _expiredExpanded = false;
  int _previousVisitMs = 0;
  bool _visitCaptured = false;
  final Set<String> _inFlightCodes = <String>{};

  List<RedeemCodeEntry> get codes => List<RedeemCodeEntry>.unmodifiable(_codes);
  CodeStatsSummary get stats => _stats;
  List<PendingCodeAction> get pendingActions =>
      List<PendingCodeAction>.unmodifiable(_pendingActions);
  bool get loading => _loading;
  bool get refreshing => _refreshing;
  bool get isAuthenticated => _isAuthenticatedFn?.call() ?? _authenticated;
  bool get isGuest => !isAuthenticated;
  bool get isOffline => _isOffline;
  bool get isStale => _isStale;
  bool get isUnavailable => _isUnavailable;
  String? get updatedAt => _updatedAt;
  String? get error => _error;
  String? get selectedCode => _selectedCode;
  String? get carouselCode => _carouselCode;
  String? get lastCopiedCode => _lastCopiedCode;
  CodeFilterTab get activeTab => _activeTab;
  String get searchQuery => _searchQuery;
  bool get expiredExpanded => _expiredExpanded;
  int get previousVisitMs => _previousVisitMs;
  bool isCodeBusy(String code) => _inFlightCodes.contains(code);

  List<RedeemCodeEntry> get allActiveCodes =>
      _codes.where((RedeemCodeEntry c) => c.isActive).toList();
  List<RedeemCodeEntry> get unusedActiveCodes =>
      allActiveCodes.where((RedeemCodeEntry c) => !c.isUsed).toList();
  List<RedeemCodeEntry> get allExpiredCodes =>
      _codes.where((RedeemCodeEntry c) => c.isExpired).toList();

  RedeemCodeEntry? get carouselEntry {
    final String? code = _carouselCode;
    if (code == null) return null;
    for (final RedeemCodeEntry item in allActiveCodes) {
      if (item.code == code) return item;
    }
    return null;
  }

  RedeemCodeEntry? get lastCopiedEntry {
    final String? code = _lastCopiedCode;
    if (code == null) return null;
    for (final RedeemCodeEntry item in allActiveCodes) {
      if (item.code == code) return item;
    }
    return null;
  }

  bool get canCarouselPrevious => allActiveCodes.isNotEmpty;
  bool get canCarouselNext => unusedActiveCodes.isNotEmpty;

  String get carouselPositionLabel {
    final RedeemCodeEntry? entry = carouselEntry;
    if (entry == null) {
      return allActiveCodes.isEmpty ? 'No active codes' : 'All Done!';
    }
    final List<RedeemCodeEntry> unused = unusedActiveCodes;
    final int unusedIdx =
        unused.indexWhere((RedeemCodeEntry c) => c.code == entry.code);
    if (unusedIdx >= 0) {
      return 'Uncopied ${unusedIdx + 1} of ${unused.length}';
    }
    final List<RedeemCodeEntry> active = allActiveCodes;
    final int activeIdx =
        active.indexWhere((RedeemCodeEntry c) => c.code == entry.code);
    return 'Code ${activeIdx + 1} of ${active.length}';
  }

  int get activeTotalCount => allActiveCodes.length;
  int get usedActiveCount =>
      allActiveCodes.where((RedeemCodeEntry c) => c.isUsed).length;
  int get unusedActiveCount => activeTotalCount - usedActiveCount;
  int get expiredCount => allExpiredCodes.length;

  List<RedeemCodeEntry> get filteredActiveCodes {
    final String q = _searchQuery.trim().toLowerCase();
    return allActiveCodes.where((RedeemCodeEntry c) {
      if (q.isNotEmpty && !c.code.toLowerCase().contains(q)) return false;
      switch (_activeTab) {
        case CodeFilterTab.all:
          return true;
        case CodeFilterTab.unused:
          return !c.isUsed;
        case CodeFilterTab.used:
          return c.isUsed;
        case CodeFilterTab.expired:
          return false;
      }
    }).toList();
  }

  List<RedeemCodeEntry> get filteredExpiredCodes {
    final String q = _searchQuery.trim().toLowerCase();
    return allExpiredCodes.where((RedeemCodeEntry c) {
      if (q.isNotEmpty && !c.code.toLowerCase().contains(q)) return false;
      return true;
    }).toList();
  }

  bool isNewCode(RedeemCodeEntry item) {
    if (!item.isActive || _previousVisitMs <= 0) return false;
    return item.firstSeenAt > _previousVisitMs;
  }

  void setTab(CodeFilterTab tab) {
    if (_activeTab == tab) return;
    _activeTab = tab;
    if (tab == CodeFilterTab.expired) {
      _expiredExpanded = true;
    }
    notifyListeners();
  }

  void setSearchQuery(String query) {
    if (_searchQuery == query) return;
    _searchQuery = query;
    if (query.trim().isNotEmpty && _activeTab == CodeFilterTab.all) {
      _expiredExpanded = true;
    }
    notifyListeners();
  }

  void setExpiredExpanded(bool expanded) {
    if (_expiredExpanded == expanded) return;
    _expiredExpanded = expanded;
    notifyListeners();
  }

  void selectCode(String? code) {
    if (_selectedCode == code) return;
    _selectedCode = code;
    notifyListeners();
  }

  static bool isNetworkError(Object err) {
    if (err is SocketException || err is TimeoutException) return true;
    if (err is ApiException) {
      return err.statusCode == 0 || err.statusCode == 408;
    }
    return false;
  }

  static bool isUnavailableError(Object err) {
    if (err is ApiException) {
      if (err.statusCode == 503) return true;
      final dynamic data = err.data;
      if (data is Map && data['code'] == 'CODES_DISABLED') return true;
    }
    return false;
  }

  static String describeError(Object err) {
    if (err is ApiException) return err.message;
    return err.toString().replaceFirst('Exception: ', '');
  }

  Future<void> load({bool forceRefresh = false}) async {
    if (!_visitCaptured) {
      _visitCaptured = true;
      _previousVisitMs = await _repo.cache.readLastVisit();
      await _repo.cache.writeLastVisit(_nowFn());
    }

    _authenticated =
        _isAuthenticatedFn?.call() ?? AuthController.instance.isAuthenticated;

    _pendingActions = await _repo.cache.readPendingActions();
    if (_authenticated) {
      await _absorbAnonPendingActions();
    }
    final CodesSnapshot? cached = await _repo.cache.readSnapshot();

    if (_codes.isEmpty && cached != null) {
      if (_isAuthenticatedFn == null && cached.authenticated) {
        _authenticated = true;
      }
      _applySnapshot(cached);
      _applyPendingOverlay();
      _recomputeLocalStats(aggregateUsersUsed: _stats.aggregateUsersUsed);
      _loading = false;
      _refreshing = true;
      notifyListeners();
    } else {
      _loading = _codes.isEmpty;
      _refreshing = !_loading;
      _error = null;
      notifyListeners();
    }

    try {
      if (_authenticated) {
        await _flushPendingQueueInternal();
      }

      final CodesSnapshot fresh = await _repo.fetchCodes(
        status: 'all',
        useCache: !forceRefresh,
      );
      _authenticated = _isAuthenticatedFn?.call() ??
          (fresh.authenticated || AuthController.instance.isAuthenticated);
      if (_authenticated) {
        await _absorbAnonPendingActions();
        await _flushPendingQueueInternal();
      }

      CodeStatsSummary? fetchedStats;
      try {
        fetchedStats = await _repo.fetchStats();
      } catch (_) {}

      _isOffline = false;
      _isUnavailable = false;
      _error = null;
      _applySnapshot(fresh);
      _applyPendingOverlay();
      _syncCarouselSelection();

      if (fetchedStats != null && _pendingActions.isEmpty) {
        _stats = fetchedStats;
      } else {
        _recomputeLocalStats(
          aggregateUsersUsed: fetchedStats?.aggregateUsersUsed ?? _stats.aggregateUsersUsed,
        );
      }

      await _repo.cache.writeSnapshot(_currentSnapshot());
    } catch (err) {
      if (isUnavailableError(err)) {
        _isUnavailable = true;
        _isOffline = false;
        _error = null;
      } else if (isNetworkError(err) && _codes.isNotEmpty) {
        _isOffline = true;
        _error = null;
      } else if (isNetworkError(err) && cached != null) {
        _applySnapshot(cached);
        _applyPendingOverlay();
        _syncCarouselSelection();
        _recomputeLocalStats(aggregateUsersUsed: _stats.aggregateUsersUsed);
        _isOffline = true;
        _error = null;
      } else {
        _error = describeError(err);
      }
    } finally {
      _loading = false;
      _refreshing = false;
      notifyListeners();
    }
  }

  void _applySnapshot(CodesSnapshot snap) {
    _codes = snap.codes;
    _isStale = snap.stale;
    _updatedAt = snap.updatedAt;
    if (_selectedCode == null || !_codes.any((RedeemCodeEntry c) => c.code == _selectedCode)) {
      final List<RedeemCodeEntry> active = allActiveCodes;
      _selectedCode = active.isNotEmpty ? active.first.code : null;
    }
    _syncCarouselSelection();
  }

  String? _findNextUnusedAfter(String? fromCode) {
    final List<RedeemCodeEntry> active = allActiveCodes;
    if (active.isEmpty) return null;
    final int startIdx = fromCode == null
        ? -1
        : active.indexWhere((RedeemCodeEntry c) => c.code == fromCode);
    for (int offset = 1; offset <= active.length; offset++) {
      final RedeemCodeEntry candidate =
          active[(startIdx + offset) % active.length];
      if (candidate.code != fromCode && !candidate.isUsed) {
        return candidate.code;
      }
    }
    return null;
  }

  void _syncCarouselSelection() {
    final List<RedeemCodeEntry> active = allActiveCodes;
    if (active.isEmpty) {
      _carouselCode = null;
      return;
    }
    if (_carouselCode != null &&
        active.any((RedeemCodeEntry c) => c.code == _carouselCode)) {
      return;
    }
    final List<RedeemCodeEntry> unused = unusedActiveCodes;
    _carouselCode = unused.isNotEmpty ? unused.first.code : null;
  }

  void moveCarousel(int direction, {bool preferUnused = true}) {
    final List<RedeemCodeEntry> active = allActiveCodes;
    if (active.isEmpty) {
      _carouselCode = null;
      notifyListeners();
      return;
    }
    final int currentIdx = _carouselCode == null
        ? (direction < 0 ? active.length : -1)
        : active.indexWhere((RedeemCodeEntry c) => c.code == _carouselCode);

    for (int offset = 1; offset <= active.length; offset++) {
      final int idx =
          ((currentIdx + direction * offset) % active.length + active.length) %
              active.length;
      final RedeemCodeEntry candidate = active[idx];
      if (!preferUnused || !candidate.isUsed) {
        _carouselCode = candidate.code;
        notifyListeners();
        return;
      }
    }

    final List<RedeemCodeEntry> unused = unusedActiveCodes;
    _carouselCode =
        preferUnused ? (unused.isNotEmpty ? unused.first.code : null) : active.first.code;
    notifyListeners();
  }

  Future<CarouselCopyResult> copyAndAdvanceCarousel({
    required Future<void> Function(String code) copyClipboard,
  }) async {
    final RedeemCodeEntry? current = carouselEntry;
    if (current == null) {
      return const CarouselCopyResult();
    }
    final String code = current.code;
    await copyClipboard(code);
    _lastCopiedCode = code;
    final String? nextUnused = _findNextUnusedAfter(code);

    if (current.isUsed) {
      if (nextUnused != null) _carouselCode = nextUnused;
      notifyListeners();
      return CarouselCopyResult(copiedCode: code, nextCode: nextUnused);
    }

    final String? prevCarousel = _carouselCode;
    _carouselCode = nextUnused;
    final String? err = await _setUsedState(code, markAsUsed: true);
    if (err != null) {
      _carouselCode = prevCarousel;
      notifyListeners();
      return CarouselCopyResult(copiedCode: code, error: err);
    }
    return CarouselCopyResult(copiedCode: code, nextCode: nextUnused);
  }

  CodesSnapshot _currentSnapshot() {
    return CodesSnapshot(
      authenticated: isAuthenticated,
      codes: _codes,
      stale: _isStale,
      updatedAt: _updatedAt,
    );
  }

  Future<void> _absorbAnonPendingActions() async {
    final List<PendingCodeAction> anonActions =
        await _repo.cache.readAnonPendingActions();
    if (anonActions.isEmpty) return;

    final Map<String, PendingCodeAction> merged = <String, PendingCodeAction>{};
    for (final PendingCodeAction act in anonActions) {
      if (act.action == 'mark_used') {
        merged[act.code] = act;
      }
    }
    for (final PendingCodeAction act in _pendingActions) {
      merged[act.code] = act;
    }
    _pendingActions = merged.values.toList();
    await _repo.cache.writePendingActions(_pendingActions);
    await _repo.cache.clearAnonPendingActions();
  }

  void _applyPendingOverlay() {
    if (_pendingActions.isEmpty) return;
    final Map<String, PendingCodeAction> byCode = <String, PendingCodeAction>{};
    for (final PendingCodeAction act in _pendingActions) {
      byCode[act.code] = act;
    }
    _codes = _codes.map((RedeemCodeEntry item) {
      final PendingCodeAction? act = byCode[item.code];
      if (act == null) return item;
      if (act.action == 'mark_used') {
        return item.copyWith(usageState: 'used', usageMarkedAt: act.queuedAt, usageSource: 'app');
      }
      if (act.action == 'unmark_used') {
        return item.copyWith(clearUsageState: true);
      }
      if (act.action == 'report_expired') {
        return item.copyWith(usageState: 'reported_expired', usageMarkedAt: act.queuedAt, usageSource: 'app');
      }
      return item;
    }).toList();
  }

  void _recomputeLocalStats({int aggregateUsersUsed = 0}) {
    final int total = activeTotalCount;
    final int used = usedActiveCount;
    _stats = CodeStatsSummary(
      used: used,
      left: (total - used).clamp(0, total),
      total: total,
      expiredTotal: expiredCount,
      aggregateUsersUsed: aggregateUsersUsed,
    );
  }

  Future<void> _enqueueAction(String code, String action) async {
    _pendingActions = <PendingCodeAction>[
      ..._pendingActions.where((PendingCodeAction a) => a.code != code),
      PendingCodeAction(code: code, action: action, queuedAt: _nowFn()),
    ];
    await _repo.cache.writePendingActions(_pendingActions);
  }

  Future<int> flushPendingQueue() async {
    final int replayed = await _flushPendingQueueInternal();
    notifyListeners();
    return replayed;
  }

  Future<int> _flushPendingQueueInternal() async {
    if (_pendingActions.isEmpty) return 0;
    final List<PendingCodeAction> remaining = List<PendingCodeAction>.from(_pendingActions);
    int replayed = 0;

    while (remaining.isNotEmpty) {
      final PendingCodeAction next = remaining.first;
      try {
        if (next.action == 'mark_used') {
          await _repo.markUsed(next.code);
        } else if (next.action == 'unmark_used') {
          await _repo.unmarkUsed(next.code);
        } else if (next.action == 'report_expired') {
          await _repo.reportExpired(next.code);
        }
        remaining.removeAt(0);
        replayed++;
      } catch (err) {
        if (isNetworkError(err)) {
          break;
        }
        // Drop invalid/unknown-code/rate-limited queued action instead of wedging the queue forever.
        remaining.removeAt(0);
      }
    }

    _pendingActions = remaining;
    await _repo.cache.writePendingActions(_pendingActions);
    return replayed;
  }

  /// Optimistically toggles used state. Queues when offline; rolls back on server error.
  Future<String?> toggleUsed(String code) async {
    final int idx = _codes.indexWhere((RedeemCodeEntry c) => c.code == code);
    if (idx < 0 || _inFlightCodes.contains(code)) return null;
    return _setUsedState(code, markAsUsed: !_codes[idx].isUsed);
  }

  Future<String?> _setUsedState(String code, {required bool markAsUsed}) async {
    final int idx = _codes.indexWhere((RedeemCodeEntry c) => c.code == code);
    if (idx < 0 || _inFlightCodes.contains(code)) return null;

    final RedeemCodeEntry previous = _codes[idx];
    if (previous.isUsed == markAsUsed) return null;
    final CodeStatsSummary prevStats = _stats;

    _inFlightCodes.add(code);
    _codes = List<RedeemCodeEntry>.from(_codes);
    _codes[idx] = markAsUsed
        ? previous.copyWith(
            usageState: 'used',
            usageMarkedAt: _nowFn(),
            usageSource: 'app',
          )
        : previous.copyWith(clearUsageState: true);
    if (markAsUsed && _carouselCode == code) {
      _carouselCode = _findNextUnusedAfter(code);
    } else if (!markAsUsed && _carouselCode == null) {
      _carouselCode = code;
    }
    _recomputeLocalStats(aggregateUsersUsed: _stats.aggregateUsersUsed);
    notifyListeners();

    if (!isAuthenticated) {
      try {
        if (!markAsUsed) {
          _pendingActions = _pendingActions
              .where((PendingCodeAction a) => a.code != code)
              .toList();
          await _repo.cache.writePendingActions(_pendingActions);
        } else {
          await _enqueueAction(code, 'mark_used');
        }
        await _repo.cache.writeSnapshot(_currentSnapshot());
        return null;
      } finally {
        _inFlightCodes.remove(code);
        notifyListeners();
      }
    }

    try {
      if (!markAsUsed) {
        await _repo.unmarkUsed(code);
      } else {
        await _repo.markUsed(code);
      }
      _pendingActions =
          _pendingActions.where((PendingCodeAction a) => a.code != code).toList();
      await _repo.cache.writePendingActions(_pendingActions);
      await _repo.cache.writeSnapshot(_currentSnapshot());
      _isOffline = false;
      return null;
    } catch (err) {
      if (isNetworkError(err)) {
        _isOffline = true;
        await _enqueueAction(code, markAsUsed ? 'mark_used' : 'unmark_used');
        await _repo.cache.writeSnapshot(_currentSnapshot());
        return null;
      }
      // Server error (e.g. 404/401/500): roll back optimistic update.
      final int currentIdx = _codes.indexWhere((RedeemCodeEntry c) => c.code == code);
      if (currentIdx >= 0) {
        _codes = List<RedeemCodeEntry>.from(_codes);
        _codes[currentIdx] = previous;
      }
      _stats = prevStats;
      return describeError(err);
    } finally {
      _inFlightCodes.remove(code);
      notifyListeners();
    }
  }

  /// Optimistically reports an active code as expired. Rolls back on server rejection.
  Future<String?> reportExpired(String code) async {
    if (!isAuthenticated) {
      return 'Sign in to report expired codes.';
    }
    final int idx = _codes.indexWhere((RedeemCodeEntry c) => c.code == code);
    if (idx < 0 || _inFlightCodes.contains(code)) return null;

    final RedeemCodeEntry previous = _codes[idx];
    _inFlightCodes.add(code);
    _codes = List<RedeemCodeEntry>.from(_codes);
    _codes[idx] = previous.copyWith(
      usageState: 'reported_expired',
      usageMarkedAt: _nowFn(),
      usageSource: 'app',
    );
    notifyListeners();

    try {
      await _repo.reportExpired(code);
      await _repo.cache.writeSnapshot(_currentSnapshot());
      _isOffline = false;
      return null;
    } catch (err) {
      if (isNetworkError(err)) {
        _isOffline = true;
        await _enqueueAction(code, 'report_expired');
        await _repo.cache.writeSnapshot(_currentSnapshot());
        return null;
      }
      final int currentIdx = _codes.indexWhere((RedeemCodeEntry c) => c.code == code);
      if (currentIdx >= 0) {
        _codes = List<RedeemCodeEntry>.from(_codes);
        _codes[currentIdx] = previous;
      }
      return describeError(err);
    } finally {
      _inFlightCodes.remove(code);
      notifyListeners();
    }
  }
}
