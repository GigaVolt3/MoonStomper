import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';



typedef PersonalTransport = Future<dynamic> Function(
  String path, {
  required String method,
  dynamic body,
});

class ContributedKey {
  final String id;
  final String provider;
  final String status;
  final int requestsHelped;
  final int tokensContributed;
  final DateTime? addedAt;

  const ContributedKey({
    required this.id,
    required this.provider,
    required this.status,
    required this.requestsHelped,
    required this.tokensContributed,
    required this.addedAt,
  });

  bool get isActive => status.toUpperCase() == 'ACTIVE';
  bool get isSystemManaged => id == 'DEFAULT';
}

class AiMemory {
  final String text;
  final String type;
  final int importance;
  final double? confidence;
  final int usageCount;

  const AiMemory({
    required this.text,
    required this.type,
    required this.importance,
    required this.confidence,
    required this.usageCount,
  });
}

class MemoryOverview {
  final List<AiMemory> memories;
  final DateTime? updatedAt;

  const MemoryOverview({required this.memories, required this.updatedAt});
}

class CommandEntry {
  final String command;
  final bool success;
  final int executionMs;
  final String error;
  final DateTime? timestamp;

  const CommandEntry({
    required this.command,
    required this.success,
    required this.executionMs,
    required this.error,
    required this.timestamp,
  });
}

class TopCommand {
  final String command;
  final int count;

  const TopCommand({required this.command, required this.count});
}

class CommandOverview {
  final List<CommandEntry> history;
  final int total;
  final int successes;
  final List<TopCommand> topCommands;

  const CommandOverview({
    required this.history,
    required this.total,
    required this.successes,
    required this.topCommands,
  });

  int get successPercent => total == 0 ? 100 : (successes * 100 ~/ total);
}




class PersonalRepository {
  final PersonalTransport _transport;

  PersonalRepository({PersonalTransport? transport})
      : _transport = transport ?? _defaultTransport;

  static Future<dynamic> _defaultTransport(
    String path, {
    required String method,
    dynamic body,
  }) {
    final ApiClient api = ApiClient.instance;
    switch (method) {
      case 'GET':
        return api.get(path);
      case 'POST':
        return api.post(path, body: body);
      case 'DELETE':
        return api.delete(path);
      default:
        throw ArgumentError('Unsupported personal transport method: $method');
    }
  }

  Future<List<ContributedKey>> loadKeys() async {
    final dynamic response = await _transport(ApiEndpoints.userKeys, method: 'GET');
    final List<dynamic> rows = _list(_field(response, 'keys'));
    return rows.whereType<Map<dynamic, dynamic>>().map((Map<dynamic, dynamic> row) {
      return ContributedKey(
        id: _string(_field(row, 'key_id')),
        provider: _string(_field(row, 'provider'), fallback: 'groq'),
        status: _string(_field(row, 'status'), fallback: 'DISABLED'),
        requestsHelped: _int(_field(row, 'requests_helped')),
        tokensContributed: _int(_field(row, 'tokens_contributed')),
        addedAt: _date(_field(row, 'added_at')),
      );
    }).toList();
  }

  Future<void> submitKey(String apiKey) async {
    final String trimmed = apiKey.trim();
    if (trimmed.isEmpty) {
      throw const FormatException('Enter a Groq API key first.');
    }
    final dynamic response = await _transport(
      ApiEndpoints.userKeysSubmit,
      method: 'POST',
      body: <String, dynamic>{'apiKey': trimmed, 'provider': 'groq'},
    );
    _requireSuccess(response, 'Failed to submit API key.');
  }

  Future<void> setKeyStatus(String keyId, bool active) async {
    if (keyId.isEmpty) {
      throw const FormatException('Missing key id.');
    }
    final dynamic response = await _transport(
      ApiEndpoints.userKeysToggle,
      method: 'POST',
      body: <String, dynamic>{
        'keyId': keyId,
        'status': active ? 'ACTIVE' : 'DISABLED',
      },
    );
    _requireSuccess(response, 'Failed to update key status.');
  }

  Future<void> deleteKey(String keyId) async {
    if (keyId.isEmpty) {
      throw const FormatException('Missing key id.');
    }
    final dynamic response = await _transport(
      ApiEndpoints.userKey(keyId),
      method: 'DELETE',
    );
    _requireSuccess(response, 'Failed to delete key.');
  }

  Future<MemoryOverview> loadMemories() async {
    final dynamic response =
        await _transport(ApiEndpoints.userMemories, method: 'GET');
    final List<AiMemory> memories = _list(_field(response, 'memories'))
        .map(_parseMemory)
        .whereType<AiMemory>()
        .toList();
    return MemoryOverview(
      memories: memories,
      updatedAt: _date(_field(response, 'updatedAt')),
    );
  }

  Future<CommandOverview> loadActivity() async {
    final dynamic response =
        await _transport(ApiEndpoints.userCommands, method: 'GET');
    final List<CommandEntry> history =
        _list(_field(response, 'history')).whereType<Map<dynamic, dynamic>>().map(
      (Map<dynamic, dynamic> row) {
        return CommandEntry(
          command: _string(_field(row, 'command_name')),
          success: _bool(_field(row, 'success')),
          executionMs: _int(_field(row, 'execution_time')),
          error: _string(_field(row, 'error_message')),
          timestamp: _date(_field(row, 'timestamp')),
        );
      },
    ).toList();
    final Map<dynamic, dynamic> totals =
        _field(response, 'totals') is Map<dynamic, dynamic>
            ? _field(response, 'totals') as Map<dynamic, dynamic>
            : <dynamic, dynamic>{};
    final List<TopCommand> top = _list(_field(response, 'topCommands'))
        .whereType<Map<dynamic, dynamic>>()
        .map(
      (Map<dynamic, dynamic> row) => TopCommand(
        command: _string(_field(row, 'command_name')),
        count: _int(_field(row, 'count')),
      ),
    ).toList();
    return CommandOverview(
      history: history,
      total: _int(_field(totals, 'total')),
      successes: _int(_field(totals, 'successes')),
      topCommands: top,
    );
  }

  static AiMemory? _parseMemory(dynamic raw) {
    if (raw is String) {
      return AiMemory(
        text: raw,
        type: '',
        importance: 5,
        confidence: null,
        usageCount: 0,
      );
    }
    if (raw is! Map<dynamic, dynamic>) return null;
    final double? confidence = _field(raw, 'confidence') is num
        ? (_field(raw, 'confidence') as num).toDouble()
        : null;
    return AiMemory(
      text: _string(_field(raw, 'text')),
      type: _string(_field(raw, 'type')),
      importance: _int(_field(raw, 'importance'), fallback: 5),
      confidence: confidence,
      usageCount: _int(_field(raw, 'usage_count')),
    );
  }

  static void _requireSuccess(dynamic response, String fallback) {
    if (response is Map<dynamic, dynamic> && response['success'] == true) return;
    if (response is Map<dynamic, dynamic> && response['error'] is String) {
      throw Exception(response['error'] as String);
    }
    throw Exception(fallback);
  }

  static dynamic _field(dynamic value, String key) {
    if (value is Map<dynamic, dynamic>) return value[key];
    return null;
  }

  static List<dynamic> _list(dynamic value) =>
      value is List<dynamic> ? value : <dynamic>[];

  static String _string(dynamic value, {String fallback = ''}) =>
      value == null ? fallback : value.toString();

  static int _int(dynamic value, {int fallback = 0}) {
    if (value is num) return value.toInt();
    if (value is String) return int.tryParse(value) ?? fallback;
    return fallback;
  }

  static bool _bool(dynamic value) =>
      value == true || value == 1 || value == '1' || value == 'true';

  static DateTime? _date(dynamic value) {
    if (value is num) {
      return DateTime.fromMillisecondsSinceEpoch(value.toInt());
    }
    if (value is String) return DateTime.tryParse(value);
    return null;
  }
}
