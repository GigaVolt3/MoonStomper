import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/cache/cache_database.dart';
import '../../state/auth_controller.dart';

typedef CodesTransport = Future<dynamic> Function(
  String path, {
  required String method,
  Map<String, String>? queryParams,
  dynamic body,
  bool useCache,
});

class RedeemCodeEntry {
  final String code;
  final String status;
  final String? addedAt;
  final String? verifiedAt;
  final String? expiresAt;
  final String? expiredAt;
  final String source;
  final int firstSeenAt;
  final int lastSyncedAt;
  final String? usageState;
  final int? usageMarkedAt;
  final String? usageSource;
  final String? reportReason;
  final int? reportedAt;

  const RedeemCodeEntry({
    required this.code,
    required this.status,
    this.addedAt,
    this.verifiedAt,
    this.expiresAt,
    this.expiredAt,
    this.source = 'yar.gg',
    this.firstSeenAt = 0,
    this.lastSyncedAt = 0,
    this.usageState,
    this.usageMarkedAt,
    this.usageSource,
    this.reportReason,
    this.reportedAt,
  });

  bool get isActive => status == 'active';
  bool get isExpired => status == 'expired';
  bool get isUsed => usageState == 'used';
  bool get isReportedExpired => usageState == 'reported_expired';
  bool get isReported => (reportReason ?? '').isNotEmpty;

  RedeemCodeEntry copyWith({
    String? usageState,
    bool clearUsageState = false,
    int? usageMarkedAt,
    String? usageSource,
    String? reportReason,
    int? reportedAt,
    bool clearReport = false,
  }) {
    return RedeemCodeEntry(
      code: code,
      status: status,
      addedAt: addedAt,
      verifiedAt: verifiedAt,
      expiresAt: expiresAt,
      expiredAt: expiredAt,
      source: source,
      firstSeenAt: firstSeenAt,
      lastSyncedAt: lastSyncedAt,
      usageState: clearUsageState ? null : (usageState ?? this.usageState),
      usageMarkedAt: clearUsageState ? null : (usageMarkedAt ?? this.usageMarkedAt),
      usageSource: clearUsageState ? null : (usageSource ?? this.usageSource),
      reportReason: clearReport ? null : (reportReason ?? this.reportReason),
      reportedAt: clearReport ? null : (reportedAt ?? this.reportedAt),
    );
  }

  factory RedeemCodeEntry.fromJson(Map<dynamic, dynamic> json) {
    return RedeemCodeEntry(
      code: (json['code'] ?? '').toString(),
      status: (json['status'] ?? 'active').toString(),
      addedAt: json['addedAt']?.toString(),
      verifiedAt: json['verifiedAt']?.toString(),
      expiresAt: json['expiresAt']?.toString(),
      expiredAt: json['expiredAt']?.toString(),
      source: (json['source'] ?? 'yar.gg').toString(),
      firstSeenAt: json['firstSeenAt'] is num ? (json['firstSeenAt'] as num).toInt() : 0,
      lastSyncedAt: json['lastSyncedAt'] is num ? (json['lastSyncedAt'] as num).toInt() : 0,
      usageState: json['usageState']?.toString(),
      usageMarkedAt: json['usageMarkedAt'] is num ? (json['usageMarkedAt'] as num).toInt() : null,
      usageSource: json['usageSource']?.toString(),
      reportReason: json['reportReason']?.toString(),
      reportedAt: json['reportedAt'] is num ? (json['reportedAt'] as num).toInt() : null,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'code': code,
      'status': status,
      'addedAt': addedAt,
      'verifiedAt': verifiedAt,
      'expiresAt': expiresAt,
      'expiredAt': expiredAt,
      'source': source,
      'firstSeenAt': firstSeenAt,
      'lastSyncedAt': lastSyncedAt,
      'usageState': usageState,
      'usageMarkedAt': usageMarkedAt,
      'usageSource': usageSource,
      'reportReason': reportReason,
      'reportedAt': reportedAt,
    };
  }
}

class CodesSnapshot {
  final bool authenticated;
  final List<RedeemCodeEntry> codes;
  final bool stale;
  final String? updatedAt;
  final String? lastAttemptAt;
  final int? savedAt;

  const CodesSnapshot({
    required this.authenticated,
    required this.codes,
    required this.stale,
    this.updatedAt,
    this.lastAttemptAt,
    this.savedAt,
  });

  factory CodesSnapshot.fromJson(Map<dynamic, dynamic> json) {
    final dynamic rawCodes = json['codes'];
    final List<RedeemCodeEntry> list = rawCodes is List
        ? rawCodes.whereType<Map<dynamic, dynamic>>().map(RedeemCodeEntry.fromJson).toList()
        : <RedeemCodeEntry>[];
    return CodesSnapshot(
      authenticated: json['authenticated'] == true,
      codes: list,
      stale: json['stale'] == true,
      updatedAt: json['updatedAt']?.toString(),
      lastAttemptAt: json['lastAttemptAt']?.toString(),
      savedAt: json['savedAt'] is num ? (json['savedAt'] as num).toInt() : null,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'authenticated': authenticated,
      'codes': codes.map((RedeemCodeEntry c) => c.toJson()).toList(),
      'stale': stale,
      'updatedAt': updatedAt,
      'lastAttemptAt': lastAttemptAt,
      'savedAt': savedAt,
    };
  }
}

class CodeStatsSummary {
  final int used;
  final int left;
  final int total;
  final int expiredTotal;
  final int aggregateUsersUsed;

  const CodeStatsSummary({
    required this.used,
    required this.left,
    required this.total,
    this.expiredTotal = 0,
    this.aggregateUsersUsed = 0,
  });

  factory CodeStatsSummary.fromJson(Map<dynamic, dynamic> json) {
    int asInt(dynamic v) => v is num ? v.toInt() : 0;
    return CodeStatsSummary(
      used: asInt(json['used']),
      left: asInt(json['left']),
      total: asInt(json['total']),
      expiredTotal: asInt(json['expiredTotal']),
      aggregateUsersUsed: asInt(json['aggregateUsersUsed']),
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'used': used,
      'left': left,
      'total': total,
      'expiredTotal': expiredTotal,
      'aggregateUsersUsed': aggregateUsersUsed,
    };
  }
}

class PendingCodeAction {
  final String code;
  final String action; // 'mark_used' | 'unmark_used' | 'report_expired'
  final int queuedAt;
  final String? reason;

  const PendingCodeAction({
    required this.code,
    required this.action,
    required this.queuedAt,
    this.reason,
  });

  factory PendingCodeAction.fromJson(Map<dynamic, dynamic> json) {
    return PendingCodeAction(
      code: (json['code'] ?? '').toString(),
      action: (json['action'] ?? '').toString(),
      queuedAt: json['queuedAt'] is num ? (json['queuedAt'] as num).toInt() : 0,
      reason: json['reason']?.toString(),
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'code': code,
      'action': action,
      'queuedAt': queuedAt,
      'reason': reason,
    };
  }
}

abstract class CodesCacheStore {
  Future<CodesSnapshot?> readSnapshot();
  Future<void> writeSnapshot(CodesSnapshot snapshot);
  Future<int> readLastVisit();
  Future<void> writeLastVisit(int timestamp);
  Future<List<PendingCodeAction>> readPendingActions();
  Future<void> writePendingActions(List<PendingCodeAction> actions);
  Future<List<PendingCodeAction>> readAnonPendingActions();
  Future<void> clearAnonPendingActions();
}

class CacheDatabaseCodesStore implements CodesCacheStore {
  String get _scope {
    final String? uid = AuthController.instance.user?.userId;
    return (uid != null && uid.isNotEmpty) ? uid : 'anon';
  }

  @override
  Future<CodesSnapshot?> readSnapshot() async {
    await CacheDatabase.instance.init();
    final Map<String, dynamic>? raw = CacheDatabase.instance.getCachedCodesPayload(_scope);
    if (raw == null) return null;
    return CodesSnapshot.fromJson(raw);
  }

  @override
  Future<void> writeSnapshot(CodesSnapshot snapshot) async {
    await CacheDatabase.instance.init();
    await CacheDatabase.instance.saveCachedCodesPayload(_scope, snapshot.toJson());
  }

  @override
  Future<int> readLastVisit() async {
    await CacheDatabase.instance.init();
    return CacheDatabase.instance.getCodesLastVisit(_scope);
  }

  @override
  Future<void> writeLastVisit(int timestamp) async {
    await CacheDatabase.instance.init();
    await CacheDatabase.instance.setCodesLastVisit(_scope, timestamp);
  }

  @override
  Future<List<PendingCodeAction>> readPendingActions() async {
    await CacheDatabase.instance.init();
    return CacheDatabase.instance
        .getPendingCodeActions(_scope)
        .map(PendingCodeAction.fromJson)
        .where((PendingCodeAction a) => a.code.isNotEmpty && a.action.isNotEmpty)
        .toList();
  }

  @override
  Future<void> writePendingActions(List<PendingCodeAction> actions) async {
    await CacheDatabase.instance.init();
    await CacheDatabase.instance.savePendingCodeActions(
      _scope,
      actions.map((PendingCodeAction a) => a.toJson()).toList(),
    );
  }

  @override
  Future<List<PendingCodeAction>> readAnonPendingActions() async {
    if (_scope == 'anon') return <PendingCodeAction>[];
    await CacheDatabase.instance.init();
    return CacheDatabase.instance
        .getPendingCodeActions('anon')
        .map(PendingCodeAction.fromJson)
        .where((PendingCodeAction a) => a.code.isNotEmpty && a.action.isNotEmpty)
        .toList();
  }

  @override
  Future<void> clearAnonPendingActions() async {
    if (_scope == 'anon') return;
    await CacheDatabase.instance.init();
    await CacheDatabase.instance.savePendingCodeActions(
      'anon',
      const <Map<String, dynamic>>[],
    );
  }
}

class CodeRepository {
  final CodesTransport _transport;
  final CodesCacheStore cache;

  CodeRepository({
    CodesTransport? transport,
    CodesCacheStore? cache,
  })  : _transport = transport ?? _defaultTransport,
        cache = cache ?? CacheDatabaseCodesStore();

  static Future<dynamic> _defaultTransport(
    String path, {
    required String method,
    Map<String, String>? queryParams,
    dynamic body,
    bool useCache = true,
  }) {
    final ApiClient api = ApiClient.instance;
    switch (method) {
      case 'GET':
        return api.get(path, queryParams: queryParams, useCache: useCache);
      case 'POST':
        api.invalidateCache('/api/codes');
        return api.post(path, body: body);
      case 'DELETE':
        api.invalidateCache('/api/codes');
        return api.delete(path, body: body is Map<String, dynamic> ? body : null);
      default:
        throw ArgumentError('Unsupported codes transport method: $method');
    }
  }

  Future<CodesSnapshot> fetchCodes({
    String status = 'all',
    String? query,
    bool useCache = true,
  }) async {
    // Without a limit the server stops at 1000 codes, and there are almost that many.
    final Map<String, String> params = <String, String>{
      'status': status,
      'limit': '5000',
    };
    if (query != null && query.trim().isNotEmpty) {
      params['q'] = query.trim();
    }
    final dynamic response = await _transport(
      ApiEndpoints.codes,
      method: 'GET',
      queryParams: params,
      useCache: useCache,
    );
    if (response is! Map<dynamic, dynamic>) {
      throw const FormatException('Unexpected codes payload.');
    }
    return CodesSnapshot.fromJson(response);
  }

  Future<CodeStatsSummary> fetchStats() async {
    final dynamic response = await _transport(
      ApiEndpoints.codesStats,
      method: 'GET',
      useCache: false,
    );
    if (response is! Map<dynamic, dynamic>) {
      throw const FormatException('Unexpected codes stats payload.');
    }
    return CodeStatsSummary.fromJson(response);
  }

  Future<void> markUsed(String code) async {
    await _transport(
      ApiEndpoints.codeUsed(code),
      method: 'POST',
      body: const <String, dynamic>{'source': 'app'},
      useCache: false,
    );
  }

  Future<void> unmarkUsed(String code) async {
    await _transport(
      ApiEndpoints.codeUsed(code),
      method: 'DELETE',
      useCache: false,
    );
  }

  Future<void> reportExpired(String code, {String reason = 'expired'}) async {
    await _transport(
      ApiEndpoints.codeReport(code),
      method: 'POST',
      body: <String, dynamic>{'source': 'app', 'reason': reason},
      useCache: false,
    );
  }
}
