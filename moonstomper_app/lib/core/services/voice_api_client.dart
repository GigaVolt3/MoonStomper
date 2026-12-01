import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../api/api_client.dart';
import 'voice_signaling.dart';

class VoiceApiClient implements VoiceApi {
  VoiceApiClient({http.Client? streamClient, ApiClient? api})
      : _streamClient = streamClient ?? http.Client(),
        _api = api ?? ApiClient.instance;

  final http.Client _streamClient;
  final ApiClient _api;

  Uri _uri(String path) => Uri.parse('${_api.baseUrl}$path');

  @override
  Future<dynamic> get(String path) async {
    try {
      return await _api.get(path, useCache: false);
    } on ApiException catch (e) {
      _mapSessionError(e);
      rethrow;
    }
  }

  @override
  Future<dynamic> post(String path, {dynamic body}) async {
    try {
      return await _api.post(path, body: body);
    } on ApiException catch (e) {
      _mapSessionError(e);
      rethrow;
    }
  }

  void _mapSessionError(ApiException e) {



    if (e.statusCode == 404 && e.message.contains('Not in room')) {
      throw const VoiceSessionGone();
    }
  }

  @override
  Stream<String> openEvents(String path) async* {
    final http.Request request = http.Request('GET', _uri(path))
      ..headers.addAll(_api.authHeaders)
      ..headers['Accept'] = 'text/event-stream'
      ..headers['Cache-Control'] = 'no-cache'
      ..followRedirects = true;
    final http.StreamedResponse response = await _streamClient
        .send(request)
        .timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      final ApiException error = ApiException(
        statusCode: response.statusCode,
        message: 'Voice events: HTTP ${response.statusCode}',
      );


      _mapSessionError(error);
      throw error;
    }
    try {
      await for (final String line in response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter())) {
        if (line.startsWith('data:')) {

          String payload = line.substring(5);
          if (payload.startsWith(' ')) payload = payload.substring(1);
          yield payload;
        }
      }
    } catch (_) {


    }
  }

  void close() => _streamClient.close();
}
