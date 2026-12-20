import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import 'models/wwm_models.dart';
import 'wwm_site_calculator.dart';

/// The official WWM game token expired or was rejected (codes -1..-4).
class WwmTokenExpired implements Exception {
  final String message;

  const WwmTokenExpired([this.message = 'WWM login expired']);

  @override
  String toString() => 'WwmTokenExpired: $message';
}

/// Any other WWM failure (bad payload, network, backend error).
class WwmException implements Exception {
  final String message;
  final int? statusCode;

  const WwmException(this.message, {this.statusCode});

  @override
  String toString() => 'WwmException: $message';
}

/// Talks to the official WWM data API (token stays on device) and to the
/// MoonStomper backend WWM endpoints (authenticated via ApiClient).
class WwmService {
  static const String roleInfoUrl =
      'https://s2.easebar.com/78ae9d90792a3e9b/role/roleInfo';
  static const String _tokenKey = 'wwm_game_token';

  static final WwmService instance = WwmService._();

  WwmService._({http.Client? client}) : _http = client ?? http.Client();

  @visibleForTesting
  factory WwmService.forTest({required http.Client client}) {
    return WwmService._(client: client);
  }

  final http.Client _http;

  Future<String?> readGameToken() async {
    final String? token = LocalStorage.instance.getSecureToken(_tokenKey);
    if (token == null || token.isEmpty) return null;
    return token;
  }

  Future<void> saveGameToken(String token) async {
    await LocalStorage.instance.saveSecureToken(_tokenKey, token);
  }

  Future<void> clearGameToken() async {
    await LocalStorage.instance.removeSecureToken(_tokenKey);
  }

  /// Fetches the raw roleInfo `data` object straight from the official API.
  /// The game token is only sent in the `access_token` header and never logged.
  Future<Map<String, dynamic>> fetchRoleInfo(String token) async {
    http.Response response;
    try {
      response = await _http.get(
        Uri.parse(roleInfoUrl),
        headers: <String, String>{
          'access_token': token,
          'Accept': 'application/json, text/plain, */*',
        },
      ).timeout(const Duration(seconds: 20));
    } on TimeoutException {
      throw const WwmException('Official WWM server timed out.');
    } catch (_) {
      throw const WwmException('Could not reach the official WWM server.');
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw WwmException(
        'Official WWM server returned HTTP ${response.statusCode}.',
        statusCode: response.statusCode,
      );
    }

    dynamic decoded;
    try {
      decoded = jsonDecode(utf8.decode(response.bodyBytes));
    } catch (_) {
      throw const WwmException('Official WWM server returned invalid data.');
    }
    if (decoded is! Map) {
      throw const WwmException('Official WWM server returned invalid data.');
    }
    final Map<String, dynamic> body = Map<String, dynamic>.from(decoded);
    final dynamic rawCode = body['code'];
    final int? code = rawCode is num
        ? rawCode.toInt()
        : int.tryParse(rawCode?.toString() ?? '');
    if (code != null && code >= -4 && code <= -1) {
      throw const WwmTokenExpired();
    }
    if (code != null && code != 200) {
      throw WwmException('Official WWM error (code $code).');
    }
    final dynamic data = body['data'];
    if (data is! Map) {
      if (code == null) {
        throw const WwmException('Official WWM server returned no data.');
      }
      throw const WwmException('Official WWM server returned no data.');
    }
    return Map<String, dynamic>.from(data);
  }

  Future<WwmSnapshotResult> postSnapshot(
    Map<String, dynamic> roleData, [
    WwmSiteResult? result,
  ]) async {
    final Map<String, dynamic> res = await _request(
      () => ApiClient.instance.post(
        ApiEndpoints.wwmSnapshot,
        body: <String, dynamic>{
          'roleInfo': roleData,
          if (result != null) 'result': result.toJson(),
        },
      ),
    );
    return WwmSnapshotResult.fromJson(res);
  }

  Future<WwmSiteRecipe> getSiteRecipe() =>
      WwmSiteCalculator.instance.loadRecipe(force: true);

  Future<WwmBuildsResponse> getBuilds({String sort = 'dps'}) async {
    final Map<String, dynamic> res = await _request(
      () => ApiClient.instance.get(
        ApiEndpoints.wwmBuilds,
        queryParams: <String, String>{'sort': sort},
        useCache: false,
      ),
    );
    return WwmBuildsResponse.fromJson(res);
  }

  Future<WwmBuildDetail> getBuild(String id) async {
    final Map<String, dynamic> res = await _request(
      () => ApiClient.instance.get(
        ApiEndpoints.wwmBuild(id),
        useCache: false,
      ),
    );
    final dynamic build = res['build'];
    if (build is Map) {
      return WwmBuildDetail.fromJson(Map<String, dynamic>.from(build));
    }
    return WwmBuildDetail.fromJson(res);
  }

  /// Saved gear snapshot for [id], used to test gear changes in the calculator.
  Future<Map<String, dynamic>> getBuildRoleInfo(String id) async {
    final Map<String, dynamic> res = await _request(
      () => ApiClient.instance.get(
        ApiEndpoints.wwmBuildRoleInfo(id),
        useCache: false,
      ),
    );
    final dynamic roleInfo = res['roleInfo'];
    if (roleInfo is! Map) {
      throw const WwmException('Saved gear snapshot not found.');
    }
    return Map<String, dynamic>.from(roleInfo);
  }

  Future<WwmBuildCard> updateBuild(
    String id, {
    String? label,
    bool? pinned,
    String? matchedBuildId,
  }) async {
    final Map<String, dynamic> body = <String, dynamic>{};
    if (label != null) body['label'] = label;
    if (pinned != null) body['pinned'] = pinned;
    if (matchedBuildId != null) body['matchedBuildId'] = matchedBuildId;
    final Map<String, dynamic> res = await _request(
      () => ApiClient.instance.patch(
        ApiEndpoints.wwmBuild(id),
        body: body,
      ),
    );
    final dynamic build = res['build'];
    if (build is Map) {
      return WwmBuildCard.fromJson(Map<String, dynamic>.from(build));
    }
    return WwmBuildCard.fromJson(res);
  }

  Future<void> deleteBuild(String id) async {
    await _request(
      () => ApiClient.instance.delete(ApiEndpoints.wwmBuild(id)),
    );
  }

  Future<void> unlink() async {
    await _request(
      () => ApiClient.instance.delete(ApiEndpoints.wwmLink),
    );
  }

  Future<Map<String, dynamic>> _request(Future<dynamic> Function() call) async {
    final dynamic res = await call();
    if (res is! Map) {
      throw const WwmException('Unexpected server response.');
    }
    final Map<String, dynamic> map = Map<String, dynamic>.from(res);
    if (map['ok'] == false) {
      throw WwmException(map['error']?.toString() ?? 'Request failed.');
    }
    return map;
  }
}
