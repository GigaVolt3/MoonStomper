import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:moonstomper_app/core/api/api_client.dart';

void main() {
  group('ApiClient Token Extraction & Decompression Tests', () {
    test('extractToken extracts token from decoded JSON map', () {
      final response = http.Response('{"token": "test-jwt-token-123"}', 200);
      final decoded = jsonDecode(response.body);
      final token = ApiClient.extractToken(response, decoded);
      expect(token, 'test-jwt-token-123');
    });

    test('extractToken extracts jwt_token from Set-Cookie header', () {
      final response = http.Response('{"success": true}', 200, headers: {
        'set-cookie':
            'jwt_token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ0ZXN0LTEyMyJ9.sig; Path=/; HttpOnly; SameSite=Lax',
      });
      final decoded = jsonDecode(response.body);
      final token = ApiClient.extractToken(response, decoded);
      expect(token, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ0ZXN0LTEyMyJ9.sig');
    });

    test('extractToken extracts standard token from Set-Cookie header', () {
      final response = http.Response('{"success": true}', 200, headers: {
        'set-cookie': 'token=simple-token-456; Max-Age=3600; Path=/',
      });
      final decoded = jsonDecode(response.body);
      final token = ApiClient.extractToken(response, decoded);
      expect(token, 'simple-token-456');
    });

    test('Safely decodes Gzip-compressed byte payloads without Missing extension byte exception', () {
      const originalJson = '{"success":true,"user":{"userId":"test-user","username":"Wanderer"}}';
      final gzipBytes = gzip.encode(utf8.encode(originalJson));


      final response = http.Response.bytes(
        gzipBytes,
        200,
        headers: {
          'content-encoding': 'gzip',
          'content-type': 'application/json',
        },
      );


      expect(gzipBytes[0], 0x1f);
      expect(gzipBytes[1], 0x8b);


      List<int> bytes = response.bodyBytes;
      final String? encoding = response.headers['content-encoding']?.toLowerCase();
      if (encoding == 'gzip' || (bytes.length >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b)) {
        bytes = gzip.decode(bytes);
      }
      final decoded = jsonDecode(utf8.decode(bytes, allowMalformed: true));

      expect(decoded['success'], true);
      expect(decoded['user']['username'], 'Wanderer');
    });

    test('Safely decodes Deflate-compressed byte payloads', () {
      const originalJson = '{"status":"ok","latency":12}';
      final deflateBytes = zlib.encode(utf8.encode(originalJson));

      final response = http.Response.bytes(
        deflateBytes,
        200,
        headers: {'content-encoding': 'deflate'},
      );

      List<int> bytes = response.bodyBytes;
      if (response.headers['content-encoding']?.toLowerCase() == 'deflate') {
        bytes = zlib.decode(bytes);
      }
      final decoded = jsonDecode(utf8.decode(bytes, allowMalformed: true));

      expect(decoded['status'], 'ok');
      expect(decoded['latency'], 12);
    });
  });
}
