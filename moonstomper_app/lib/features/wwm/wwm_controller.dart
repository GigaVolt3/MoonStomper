import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';

import '../../core/api/api_client.dart';
import '../../core/storage/local_storage.dart';
import '../../state/auth_controller.dart';
import 'models/wwm_models.dart';
import 'models/wwm_pair_options.dart';
import 'wwm_service.dart';
import 'wwm_site_calculator.dart';

enum WwmStatus { unlinked, idle, fetching, needsRelogin, error }

enum WwmFetchResult { fetched, debounced, failed }

class WwmController extends ChangeNotifier with WidgetsBindingObserver {
  static final WwmController instance = WwmController._();

  WwmController._();

  static const Duration autoFetchInterval = Duration(hours: 3);
  static const Duration manualDebounce = Duration(minutes: 5);
  static const String _autoFetchKey = 'wwm_auto_fetch';
  static const String _lastFetchKey = 'wwm_last_fetch_at';
  static const String _pairOptionsPrefix = 'wwm_dps_options_';

  WwmStatus _status = WwmStatus.unlinked;
  WwmLink? _link;
  WwmMeta? _meta;
  List<WwmBuildCard> _builds = const <WwmBuildCard>[];
  String _sort = 'dps';
  String? _error;
  DateTime? _lastFetchAt;
  DateTime? _lastManualFetchAt;
  WwmSnapshotResult? _lastSnapshotResult;
  bool _autoFetch = true;
  final Map<String, WwmPairOptions> _seededPairOptions =
      <String, WwmPairOptions>{};
  bool _inFlight = false;
  bool _initializing = false;
  bool _observerAdded = false;
  int _epoch = 0;
  Timer? _timer;

  WwmStatus get status => _status;
  WwmLink? get link => _link;
  WwmMeta? get meta => _meta;
  List<WwmBuildCard> get builds => List<WwmBuildCard>.unmodifiable(_builds);
  String get sort => _sort;
  String? get error => _error;
  DateTime? get lastFetchAt => _lastFetchAt;
  bool get autoFetch => _autoFetch;
  WwmSnapshotResult? get lastSnapshotResult => _lastSnapshotResult;
  bool get isLoggedIn => AuthController.instance.isAuthenticated;

  bool get _hasActiveAuth =>
      AuthController.instance.isAuthenticated;

  /// Called once at app startup after auth is ready, and again on login.
  /// Safe to call repeatedly: the observer and timer are created at most once.
  Future<void> init() async {
    if (_initializing) return;
    _initializing = true;
    try {
      if (!_observerAdded) {
        WidgetsBinding.instance.addObserver(this);
        _observerAdded = true;
      }
      _autoFetch = LocalStorage.instance.getBool(_autoFetchKey) ?? true;
      final String? storedLast =
          LocalStorage.instance.getString(_lastFetchKey);
      if (storedLast != null) {
        _lastFetchAt = DateTime.tryParse(storedLast);
      }

      if (!_hasActiveAuth) {
        _stopTimer();
        _status = WwmStatus.unlinked;
        _link = null;
        _builds = const <WwmBuildCard>[];
        _error = null;
        notifyListeners();
        return;
      }

      final String? token = await WwmService.instance.readGameToken();
      if (token == null || token.isEmpty) {
        _stopTimer();
        _status = WwmStatus.unlinked;
        _link = null;
        _builds = const <WwmBuildCard>[];
        _error = null;
        notifyListeners();
        return;
      }

      await loadBuilds();
      if (_hasActiveAuth && _status != WwmStatus.needsRelogin) {
        _startTimer();
        await _maybeAutoFetch();
      }
    } finally {
      _initializing = false;
    }
  }

  Future<void> loadBuilds() async {
    if (!_hasActiveAuth) {
      _status = WwmStatus.unlinked;
      notifyListeners();
      return;
    }
    final int epoch = _epoch;
    try {
      final WwmBuildsResponse res =
          await WwmService.instance.getBuilds(sort: _sort);
      if (epoch != _epoch) return;
      _link = res.link;
      _meta = res.meta;
      _builds = res.builds;
      _error = null;
      if (epoch != _epoch) return;
      if (res.link?.lastFetchAt != null &&
          (_lastFetchAt == null ||
              res.link!.lastFetchAt!.isAfter(_lastFetchAt!))) {
        _lastFetchAt = res.link!.lastFetchAt;
      }
      final String? token = await WwmService.instance.readGameToken();
      if (epoch != _epoch) return;
      if (res.link == null) {
        _status = WwmStatus.unlinked;
        _stopTimer();
      } else if (token == null || token.isEmpty) {
        _status = WwmStatus.needsRelogin;
        _stopTimer();
      } else if (_status != WwmStatus.fetching) {
        _status = WwmStatus.idle;
        _startTimer();
      }
      notifyListeners();
    } on WwmTokenExpired {
      if (epoch != _epoch) return;
      _handleTokenExpired();
    } catch (e) {
      if (epoch != _epoch) return;
      _error = _messageFor(e);
      if (_status != WwmStatus.fetching &&
          _status != WwmStatus.needsRelogin) {
        _status = WwmStatus.error;
      }
      notifyListeners();
    }
  }

  /// Fetches the role snapshot from the game API and posts it to the backend.
  /// Manual taps are debounced to once per 5 minutes; [manual] false is used by
  /// the background 3-hour timer/resume hook. The returned result explains
  /// whether the fetch ran, was debounced, or failed.
  Future<WwmFetchResult> fetchNow({bool manual = true}) async {
    final DateTime? before = _lastManualFetchAt;
    final int epoch = _epoch;
    final WwmFetchResult result = await _fetchNow(manual: manual);
    // Only a fetch that worked starts the waiting time.
    if (manual && result == WwmFetchResult.failed && epoch == _epoch) {
      _lastManualFetchAt = before;
    }
    return result;
  }

  Future<WwmFetchResult> _fetchNow({required bool manual}) async {
    if (!_hasActiveAuth) {
      _status = WwmStatus.unlinked;
      notifyListeners();
      return WwmFetchResult.failed;
    }
    if (_inFlight || _status == WwmStatus.fetching) {
      return WwmFetchResult.failed;
    }
    if (!manual && _status == WwmStatus.needsRelogin) {
      return WwmFetchResult.failed;
    }

    final DateTime now = DateTime.now();
    if (manual &&
        _lastManualFetchAt != null &&
        now.difference(_lastManualFetchAt!) < manualDebounce) {
      return WwmFetchResult.debounced;
    }

    final int epoch = _epoch;
    _inFlight = true;
    if (manual) _lastManualFetchAt = now;
    _status = WwmStatus.fetching;
    _error = null;
    notifyListeners();

    try {
      final String? token = await WwmService.instance.readGameToken();
      if (epoch != _epoch) return WwmFetchResult.failed;
      if (token == null || token.isEmpty) {
        _status = _link != null ? WwmStatus.needsRelogin : WwmStatus.unlinked;
        _stopTimer();
        notifyListeners();
        return WwmFetchResult.failed;
      }

      final Map<String, dynamic> roleData =
          await WwmService.instance.fetchRoleInfo(token);
      if (epoch != _epoch) return WwmFetchResult.failed;
      final WwmSiteResult siteResult;
      try {
        siteResult = await WwmSiteCalculator.instance.calculate(
          roleData,
          optionsForPair: (List<String> martialArts) =>
              pairOptionsFor(martialArts),
        );
      } on WwmSiteCalculationException catch (e) {
        if (epoch != _epoch) return WwmFetchResult.failed;
        _status = WwmStatus.error;
        _error =
            'Calculator site changed - will retry. (${e.step})';
        notifyListeners();
        return WwmFetchResult.failed;
      }
      if (epoch != _epoch) return WwmFetchResult.failed;
      final WwmSnapshotResult result =
          await WwmService.instance.postSnapshot(roleData, siteResult);
      if (epoch != _epoch) return WwmFetchResult.failed;

      _lastFetchAt = DateTime.now();
      await LocalStorage.instance.setString(
        _lastFetchKey,
        _lastFetchAt!.toUtc().toIso8601String(),
      );

      try {
        final WwmBuildsResponse res =
            await WwmService.instance.getBuilds(sort: _sort);
        if (epoch != _epoch) return WwmFetchResult.failed;
        _link = res.link ?? _link;
        _meta = res.meta;
        _builds = res.builds;
      } catch (_) {
        // Snapshot succeeded; keep the old list until the next load.
      }

      if (epoch != _epoch) return WwmFetchResult.failed;
      _lastSnapshotResult = result;
      _status = WwmStatus.idle;
      _error = null;
      _startTimer();
      notifyListeners();
      return WwmFetchResult.fetched;
    } on WwmTokenExpired {
      if (epoch != _epoch) return WwmFetchResult.failed;
      _handleTokenExpired();
      return WwmFetchResult.failed;
    } on WwmException catch (e) {
      if (epoch != _epoch) return WwmFetchResult.failed;
      _status = WwmStatus.error;
      _error = e.message;
      notifyListeners();
      return WwmFetchResult.failed;
    } catch (e) {
      if (epoch != _epoch) return WwmFetchResult.failed;
      _status = WwmStatus.error;
      _error = _messageFor(e);
      notifyListeners();
      return WwmFetchResult.failed;
    } finally {
      if (epoch == _epoch) _inFlight = false;
    }
  }

  void setSort(String value) {
    if (_sort == value) return;
    _sort = value;
    notifyListeners();
    unawaited(loadBuilds());
  }

  Future<void> setAutoFetch(bool enabled) async {
    _autoFetch = enabled;
    await LocalStorage.instance.setBool(_autoFetchKey, enabled);
    if (enabled) {
      if (_hasActiveAuth && _link != null) {
        _startTimer();
        await _maybeAutoFetch();
      }
    } else {
      _stopTimer();
    }
    notifyListeners();
  }

  /// Saved calculator setup for a martial-art pair (combo). Returns
  /// [WwmPairOptions.empty] when the user never configured that pair;
  /// unset options (breakthrough included) keep the site's live values.
  WwmPairOptions pairOptionsFor(List<String> martialArts) {
    final String key = wwmPairKey(martialArts);
    if (key.isEmpty) return WwmPairOptions.empty;
    final WwmPairOptions? seeded = _seededPairOptions[key];
    if (seeded != null) return seeded;
    final String? raw =
        LocalStorage.instance.getString('$_pairOptionsPrefix$key');
    if (raw == null || raw.isEmpty) return WwmPairOptions.empty;
    try {
      final dynamic decoded = jsonDecode(raw);
      if (decoded is Map) {
        return WwmPairOptions.fromJson(Map<String, dynamic>.from(decoded));
      }
    } catch (_) {}
    return WwmPairOptions.empty;
  }

  /// Persists the setup for a martial-art pair so every later fetch for
  /// the same pair re-applies it. Other pairs keep their own selections.
  Future<void> savePairOptions(
      List<String> martialArts, WwmPairOptions options) async {
    final String key = wwmPairKey(martialArts);
    if (key.isEmpty) return;
    _seededPairOptions[key] = options;
    await LocalStorage.instance
        .setString('$_pairOptionsPrefix$key', jsonEncode(options.toJson()));
    notifyListeners();
  }

  /// Saves the captured game token, then immediately loads builds and fetches
  /// a fresh snapshot. Never throws to the UI; errors land on [error]/[status].
  Future<void> onLinked(String token) async {
    final String trimmed = token.trim();
    if (trimmed.isEmpty) return;
    if (!_hasActiveAuth) {
      _status = WwmStatus.unlinked;
      notifyListeners();
      return;
    }
    await WwmService.instance.saveGameToken(trimmed);
    _status = WwmStatus.idle;
    _error = null;
    _lastManualFetchAt = null;
    notifyListeners();
    _startTimer();
    await loadBuilds();
    await fetchNow(manual: false);
  }

  /// Throws when the server could not remove the link. It then stays on this
  /// device too, so the person can try again.
  Future<void> unlink() async {
    if (_hasActiveAuth) await WwmService.instance.unlink();
    _epoch++;
    _inFlight = false;
    await WwmService.instance.clearGameToken();
    await LocalStorage.instance.remove(_lastFetchKey);
    _stopTimer();
    _link = null;
    _meta = null;
    _builds = const <WwmBuildCard>[];
    _error = null;
    _lastFetchAt = null;
    _lastManualFetchAt = null;
    _lastSnapshotResult = null;
    _status = WwmStatus.unlinked;
    notifyListeners();
  }

  /// Stops timers and clears session state on app logout.
  Future<void> reset() async {
    _epoch++;
    _stopTimer();
    _removeObserver();
    _inFlight = false;
    _link = null;
    _meta = null;
    _builds = const <WwmBuildCard>[];
    _error = null;
    _lastFetchAt = null;
    _lastManualFetchAt = null;
    _lastSnapshotResult = null;
    _status = WwmStatus.unlinked;
    try {
      await WwmService.instance.clearGameToken();
      await LocalStorage.instance.remove(_lastFetchKey);
    } catch (_) {}
    notifyListeners();
  }

  /// Test-only helper to seed controller state without network or storage I/O.
  @visibleForTesting
  void seedForTesting({
    WwmStatus? status,
    WwmLink? link,
    WwmMeta? meta,
    List<WwmBuildCard>? builds,
    DateTime? lastFetchAt,
    DateTime? lastManualFetchAt,
    WwmSnapshotResult? lastSnapshotResult,
    Map<String, WwmPairOptions>? pairOptions,
  }) {
    _stopTimer();
    if (pairOptions != null) _seededPairOptions.addAll(pairOptions);
    if (status != null) _status = status;
    _link = link;
    _meta = meta;
    _builds = builds ?? const <WwmBuildCard>[];
    _lastFetchAt = lastFetchAt;
    _lastManualFetchAt = lastManualFetchAt;
    _lastSnapshotResult = lastSnapshotResult;
    _inFlight = false;
    _error = null;
    notifyListeners();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_maybeAutoFetch());
    }
  }

  @override
  void dispose() {
    _stopTimer();
    _removeObserver();
    super.dispose();
  }

  Future<void> _maybeAutoFetch() async {
    if (!_autoFetch || !_hasActiveAuth) return;
    if (_inFlight || _status == WwmStatus.fetching) return;
    if (_status == WwmStatus.needsRelogin) return;
    if (_lastFetchAt != null &&
        DateTime.now().difference(_lastFetchAt!) < autoFetchInterval) {
      return;
    }
    final String? token = await WwmService.instance.readGameToken();
    if (token == null || token.isEmpty) {
      _status = _link != null ? WwmStatus.needsRelogin : WwmStatus.unlinked;
      _stopTimer();
      notifyListeners();
      return;
    }
    await fetchNow(manual: false);
  }

  void _handleTokenExpired() {
    _status = WwmStatus.needsRelogin;
    _error = 'WWM login expired. Re-link to continue.';
    _stopTimer();
    notifyListeners();
  }

  void _startTimer() {
    if (_timer != null || !_autoFetch) return;
    if (!_hasActiveAuth || _status == WwmStatus.needsRelogin) return;
    _timer = Timer.periodic(autoFetchInterval, (_) {
      // Auto attempts stop once the app logs out or the token is expired.
      if (!_hasActiveAuth || _status == WwmStatus.needsRelogin) {
        _stopTimer();
        return;
      }
      unawaited(fetchNow(manual: false));
    });
  }

  void _stopTimer() {
    _timer?.cancel();
    _timer = null;
  }

  void _removeObserver() {
    if (!_observerAdded) return;
    WidgetsBinding.instance.removeObserver(this);
    _observerAdded = false;
  }

  String _messageFor(Object e) {
    if (e is ApiException) return e.message;
    if (e is WwmException) return e.message;
    if (e is WwmTokenExpired) return 'WWM login expired. Re-link to continue.';
    return 'Something went wrong. Please try again.';
  }
}
