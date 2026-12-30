import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../cache/lru_cache.dart';
import '../security/url_policy.dart';
import '../storage/local_storage.dart';
import 'api_endpoints.dart';

/// Shown when the request never reached the server.
const String kNoConnectionMessage =
    'No connection to MoonStomper. Check your internet and try again.';

/// Shown when the server did not answer in time.
const String kTimeoutMessage =
    'The connection timed out because the server took too long. Try again.';

/// A failed request. Screens put this into their messages, so the text is only
/// what a person can read; the status code is in [statusCode].
class ApiException implements Exception {
  final int statusCode;
  final String message;
  final dynamic data;

  ApiException({required this.statusCode, required this.message, this.data});

  @override
  String toString() => message;
}




class ApiClient {
  static ApiClient? _instance;
  static ApiClient get instance => _instance ??= ApiClient._();

  ApiClient._({http.Client? httpClient, LruCache<String, dynamic>? cache})
      : _httpClient = httpClient ?? http.Client(),
        _cache = cache ?? LruCache<String, dynamic>(maxEntries: 120);



  @visibleForTesting
  static ApiClient createForTest({
    http.Client? httpClient,
    Duration cacheTtl = const Duration(minutes: 5),
  }) {
    return ApiClient._(
      httpClient: httpClient,
      cache: LruCache<String, dynamic>(maxEntries: 120, defaultTtl: cacheTtl),
    );
  }

  http.Client _httpClient;
  final LruCache<String, dynamic> _cache;
  final Map<String, Future<dynamic>> _inFlightRequests = <String, Future<dynamic>>{};




  String? _cacheNamespace;

  String _baseUrl = ApiEndpoints.defaultBaseUrl;
  String? _authToken;
  void Function()? onSessionExpired;

  String get baseUrl => _baseUrl;
  String? get authToken => _authToken ?? LocalStorage.instance.getSecureToken('auth_token');
  String? get cacheNamespace => _cacheNamespace;






  static const List<String> _sessionPaths = <String>[
    '/auth/user',
    '/auth/me',
    '/auth/session',
  ];

  static bool isSessionExpiryPath(String path) {
    final String clean = path.startsWith('/') ? path : '/$path';
    for (final String candidate in _sessionPaths) {
      if (clean == candidate || clean.startsWith('$candidate/')) return true;
    }
    return false;
  }



  void setUserScope(String? userId) {
    final String? next = (userId == null || userId.isEmpty) ? null : userId;
    if (next == _cacheNamespace) return;
    _cacheNamespace = next;
    clearCache();
  }


  void clearCache() {
    _cache.clear();
    _inFlightRequests.clear();
  }


  @visibleForTesting
  void useHttpClientForTesting(http.Client client) {
    _httpClient = client;
  }

  @visibleForTesting
  int get cacheEntryCount => _cache.length;

  @visibleForTesting
  void clearCacheForTesting() => clearCache();

  String _scopedKey(String url) => '${_cacheNamespace ?? '-'}|$url';

  Map<String, String> get authHeaders {
    final Map<String, String> headers = <String, String>{};
    final String? token = authToken;
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
      headers['Cookie'] = 'jwt_token=$token; token=$token';
    }
    return headers;
  }

  void init() {
    // An explicit --dart-define=API_BASE_URL wins over any saved server URL.
    const String forcedUrl = String.fromEnvironment('API_BASE_URL');
    if (forcedUrl.isNotEmpty) {
      _baseUrl = UrlPolicy.normalizeBaseUrl(forcedUrl) ?? forcedUrl;
      return;
    }
    final String? savedUrl = LocalStorage.instance.getString('server_url');
    final String? normalized = savedUrl == null ? null : UrlPolicy.normalizeBaseUrl(savedUrl);
    if (normalized != null &&
        !normalized.contains('localhost') &&
        !normalized.contains('127.0.0.1')) {
      _baseUrl = normalized;
    } else {
      _baseUrl = ApiEndpoints.defaultBaseUrl;
      LocalStorage.instance.setString('server_url', _baseUrl);
    }
  }



  bool setBaseUrl(String url) {
    final String? normalized = UrlPolicy.normalizeBaseUrl(url);
    if (normalized == null) return false;
    _baseUrl = normalized;
    LocalStorage.instance.setString('server_url', _baseUrl);
    _cache.clear();
    return true;
  }

  void setAuthToken(String? token) {
    _authToken = token;
  }

  Map<String, String> _buildHeaders({String? etag, Map<String, String>? extraHeaders}) {
    final Map<String, String> headers = <String, String>{
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
    };

    final String? token = _authToken ?? LocalStorage.instance.getSecureToken('auth_token');
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
      headers['Cookie'] = 'jwt_token=$token; token=$token';
    }

    if (etag != null) {
      headers['If-None-Match'] = etag;
    }

    if (extraHeaders != null) {
      headers.addAll(extraHeaders);
    }

    return headers;
  }



  static dynamic _decodeResponseBody(http.Response response) {
    if (response.bodyBytes.isEmpty) return null;

    List<int> bytes = response.bodyBytes;



    if (bytes.length >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b) {
      try {
        bytes = gzip.decode(bytes);
      } catch (_) {}
    } else if (bytes.length >= 2 && bytes[0] == 0x78 && (bytes[1] == 0x01 || bytes[1] == 0x9c || bytes[1] == 0xda)) {
      try {
        bytes = zlib.decode(bytes);
      } catch (_) {}
    }

    String text;
    try {
      text = utf8.decode(bytes, allowMalformed: true);
    } catch (_) {
      try {
        text = latin1.decode(bytes);
      } catch (_) {
        return null;
      }
    }

    if (text.trim().isEmpty) return null;

    try {
      return jsonDecode(text);
    } catch (_) {

      return text;
    }
  }


  static String? extractToken(http.Response response, dynamic decoded) {
    if (decoded is Map<String, dynamic>) {
      if (decoded['token'] != null && decoded['token'].toString().isNotEmpty) {
        return decoded['token'].toString();
      }
    }
    final String? setCookie = response.headers['set-cookie'];
    if (setCookie != null && setCookie.isNotEmpty) {
      final RegExp reg = RegExp(r'(?:jwt_token|token)=([^;,\s]+)');
      final Match? m = reg.firstMatch(setCookie);
      if (m != null) {
        return m.group(1);
      }
    }
    return null;
  }


  Future<dynamic> get(
    String path, {
    bool useCache = true,
    Map<String, String>? queryParams,
    bool followRedirects = true,
  }) async {
    final Uri uri = _buildUri(path, queryParams);
    final String cacheKey = _scopedKey(uri.toString());


    if (_inFlightRequests.containsKey(cacheKey) && followRedirects) {
      return _inFlightRequests[cacheKey]!;
    }

    final Future<dynamic> requestFuture = _executeGet(uri, cacheKey, useCache, followRedirects);
    if (followRedirects) {
      _inFlightRequests[cacheKey] = requestFuture;
    }

    try {
      final dynamic result = await requestFuture;
      return result;
    } finally {
      if (followRedirects) {
        _inFlightRequests.remove(cacheKey);
      }
    }
  }







  /// Raw bytes for binary GET endpoints (guild screenshots). Bypasses the
  /// JSON cache and never runs the body through [_decodeResponseBody].
  Future<Uint8List> getBytes(
    String path, {
    Map<String, String>? queryParams,
  }) async {
    final Uri uri = _buildUri(path, queryParams);
    try {
      final http.Response response = await _sendGet(uri, _buildHeaders(), true);
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return response.bodyBytes;
      }
      final dynamic errorData = _decodeResponseBody(response);
      throw _createApiException(response, errorData, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }

  Future<dynamic> _executeGet(
    Uri uri,
    String cacheKey,
    bool useCache,
    bool followRedirects,
  ) async {
    String? etag;
    if (useCache) {
      etag = _cache.getEtag(cacheKey);
    }

    try {
      http.Response response = await _sendGet(uri, _buildHeaders(etag: etag), followRedirects);


      if (response.statusCode == HttpStatus.notModified && useCache) {
        final dynamic cached = _cache.get(cacheKey);
        if (cached != null) return cached;


        response = await _sendGet(uri, _buildHeaders(), followRedirects);
        if (response.statusCode == HttpStatus.notModified) {
          throw ApiException(
            statusCode: 304,
            message: 'Server returned 304 for an unconditional request.',
          );
        }
      }


      if (response.statusCode == 302 || response.statusCode == 303 || response.statusCode == 307) {
        final dynamic decoded = _decodeResponseBody(response);
        final String? token = extractToken(response, decoded);
        final String? location = response.headers['location'];
        return <String, dynamic>{
          'statusCode': response.statusCode,
          'location': location,
          'token': token,
          '_extracted_token': token,
          'headers': response.headers,
        };
      }

      if (response.statusCode >= 200 && response.statusCode < 300) {
        final dynamic decoded = _decodeResponseBody(response);
        if (decoded is Map<String, dynamic>) {
          final String? token = extractToken(response, decoded);
          if (token != null && decoded['token'] == null) {
            decoded['token'] = token;
          }
        }

        if (useCache && decoded != null) {
          final String? newEtag = response.headers['etag'];
          _cache.put(cacheKey, decoded, etag: newEtag);
        }

        return decoded;
      }

      final dynamic errorData = _decodeResponseBody(response);
      throw _createApiException(response, errorData, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }



  /// Reads are sent again once when the server had already closed the idle
  /// connection we reused. Writes are never repeated.
  Future<http.Response> _sendGet(
    Uri uri,
    Map<String, String> headers,
    bool followRedirects,
  ) async {
    try {
      return await _sendGetOnce(uri, headers, followRedirects);
    } on http.ClientException {
      return _sendGetOnce(uri, headers, followRedirects);
    }
  }

  Future<http.Response> _sendGetOnce(
    Uri uri,
    Map<String, String> headers,
    bool followRedirects,
  ) {
    if (!followRedirects) {
      final http.Request request = http.Request('GET', uri)
        ..followRedirects = false
        ..headers.addAll(headers);
      return _httpClient
          .send(request)
          .timeout(const Duration(seconds: 15))
          .then(http.Response.fromStream);
    }
    return _httpClient.get(uri, headers: headers).timeout(const Duration(seconds: 15));
  }


  Future<dynamic> post(String path, {dynamic body, Map<String, String>? queryParams}) async {
    final Uri uri = _buildUri(path, queryParams);
    final Map<String, String> headers = _buildHeaders();

    try {
      final http.Response response = await _httpClient
          .post(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(const Duration(seconds: 25));

      return _processResponse(response, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }


  Future<dynamic> put(String path, {dynamic body}) async {
    final Uri uri = _buildUri(path, null);
    final Map<String, String> headers = _buildHeaders();

    try {
      final http.Response response = await _httpClient
          .put(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(const Duration(seconds: 25));

      return _processResponse(response, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }


  Future<dynamic> patch(String path, {dynamic body}) async {
    final Uri uri = _buildUri(path, null);
    final Map<String, String> headers = _buildHeaders();

    try {
      final http.Response response = await _httpClient
          .patch(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(const Duration(seconds: 25));

      return _processResponse(response, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }


  Future<dynamic> delete(String path, {Map<String, dynamic>? body}) async {
    final Uri uri = _buildUri(path, null);
    final Map<String, String> headers = _buildHeaders();

    try {
      final http.Response response = await _httpClient
          .delete(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(const Duration(seconds: 15));

      return _processResponse(response, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: kTimeoutMessage);
    }
  }


  Future<dynamic> uploadMultipart(
    String path, {
    required List<int> fileBytes,
    required String filename,
    String fieldName = 'file',
    Map<String, String>? fields,
  }) async {
    final Uri uri = _buildUri(path, null);
    final http.MultipartRequest request = http.MultipartRequest('POST', uri);

    final Map<String, String> baseHeaders = _buildHeaders();
    baseHeaders.remove('Content-Type');
    request.headers.addAll(baseHeaders);

    if (fields != null) {
      request.fields.addAll(fields);
    }

    final http.MultipartFile multipartFile = http.MultipartFile.fromBytes(
      fieldName,
      fileBytes,
      filename: filename,
    );
    request.files.add(multipartFile);

    try {
      final http.StreamedResponse streamedRes = await request.send().timeout(const Duration(seconds: 45));
      final http.Response response = await http.Response.fromStream(streamedRes);
      return _processResponse(response, path: uri.path);
    } on SocketException {
      throw ApiException(statusCode: 0, message: kNoConnectionMessage);
    } on TimeoutException {
      throw ApiException(statusCode: 408, message: 'The upload timed out. Try again on a better connection.');
    }
  }

  dynamic _processResponse(http.Response response, {String? path}) {
    final dynamic decoded = _decodeResponseBody(response);

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (decoded is Map<String, dynamic>) {
        final String? token = extractToken(response, decoded);
        if (token != null && decoded['token'] == null) {
          decoded['token'] = token;
        }
      }
      return decoded;
    }

    throw _createApiException(response, decoded, path: path);
  }

  ApiException _createApiException(http.Response response, dynamic decoded, {String? path}) {



    final bool sessionExpired =
        response.statusCode == 401 && path != null && isSessionExpiryPath(path);

    if (sessionExpired) {
      _authToken = null;
      LocalStorage.instance.remove('sec_auth_token');
      onSessionExpired?.call();
    }

    String message = switch (response.statusCode) {
      401 => 'Sign in to continue.',
      403 => 'You do not have permission to do that.',
      404 => 'This was not found. It may have been removed.',
      413 => 'This is too large to send.',
      429 => 'Too many tries. Wait a moment and try again.',
      >= 500 => 'The server had a problem. Try again in a moment.',
      _ => 'The request did not work (${response.statusCode}). Try again.',
    };
    if (decoded is Map<String, dynamic>) {
      if (decoded['error'] != null && decoded['error'].toString().isNotEmpty) {
        message = decoded['error'].toString();
      } else if (decoded['message'] != null && decoded['message'].toString().isNotEmpty) {
        message = decoded['message'].toString();
      }
    } else if (sessionExpired) {
      message = 'Session expired or unauthorized. Please sign in again.';
    }

    return ApiException(
      statusCode: response.statusCode,
      message: message,
      data: decoded,
    );
  }

  Uri _buildUri(String path, Map<String, String>? queryParams) {
    final String cleanPath = path.startsWith('/') ? path : '/$path';
    final String fullUrl = '$_baseUrl$cleanPath';
    final Uri parsed = Uri.parse(fullUrl);
    if (queryParams != null && queryParams.isNotEmpty) {
      return parsed.replace(queryParameters: queryParams);
    }
    return parsed;
  }

  void invalidateCache(String pathPrefix) {
    _cache.clear();
  }
}
