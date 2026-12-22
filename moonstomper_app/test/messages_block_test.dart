import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';

const Map<String, String> _json = <String, String>{
  'content-type': 'application/json',
};

void main() {
  group('message blocks', () {
    test('endpoint contract matches the server routes', () {
      expect(ApiEndpoints.messagesBlocks, '/api/messages/blocks');
      expect(ApiEndpoints.messagesBlock('100000000000000302'),
          '/api/messages/blocks/100000000000000302');
    });

    test('loads, adds and removes blocks', () async {
      final List<String> requests = <String>[];
      ApiClient.instance.setAuthToken('test-token');
      ApiClient.instance.useHttpClientForTesting(MockClient((http.Request r) async {
        requests.add('${r.method} ${r.url.path}');
        if (r.method == 'GET' && r.url.path == '/api/messages/blocks') {
          return http.Response(
            jsonEncode(<String, dynamic>{
              'blocks': <dynamic>[
                <String, dynamic>{'userId': 'friend-1', 'displayName': 'One'},
              ],
            }),
            200,
            headers: _json,
          );
        }
        if (r.method == 'POST' &&
            r.url.path == '/api/messages/blocks/friend-2') {
          return http.Response('{"ok":true,"blocked":true}', 200, headers: _json);
        }
        if (r.method == 'DELETE' &&
            r.url.path == '/api/messages/blocks/friend-1') {
          return http.Response('{"ok":true,"blocked":false}', 200, headers: _json);
        }
        return http.Response('{"error":"unexpected"}', 500, headers: _json);
      }));

      final MessagesController controller =
          MessagesController.instance..clearActiveConversation();
      await controller.loadBlocks();
      expect(controller.isBlocked('friend-1'), isTrue);
      expect(controller.isBlocked('friend-2'), isFalse);

      expect(await controller.blockUser('friend-2'), isTrue);
      expect(controller.isBlocked('friend-2'), isTrue);
      expect(await controller.unblockUser('friend-1'), isTrue);
      expect(controller.isBlocked('friend-1'), isFalse);

      expect(requests, <String>[
        'GET /api/messages/blocks',
        'POST /api/messages/blocks/friend-2',
        'DELETE /api/messages/blocks/friend-1',
      ]);
    });
  });
}
