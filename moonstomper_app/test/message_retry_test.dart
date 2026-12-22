import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/features/ai_chat/ai_chat_screen.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';

const Map<String, String> _json = <String, String>{
  'content-type': 'application/json',
};

void _serve(Future<http.Response> Function(http.Request) handler) =>
    ApiClient.instance.useHttpClientForTesting(MockClient(handler));

Map<String, dynamic> _message(String id, String chat) => <String, dynamic>{
      'id': id,
      'conversationId': chat,
      'content': 'from $chat',
      'mine': true,
    };

void main() {

  group('direct messages', () {
    test('a failed message leaves no second bubble once its text is back',
        () async {
      _serve((http.Request r) async => r.method == 'POST' &&
              r.url.path.endsWith('/messages')
          ? http.Response('{"error":"no"}', 500, headers: _json)
          : http.Response('{}', 200, headers: _json));
      final MessagesController c = MessagesController.instance..clearActiveConversation();
      await c.selectConversation('a');
      expect(await c.sendOrEditMessage('hello'), isFalse);
      expect(c.messages.where((m) => m.failed), hasLength(1));
      c.discardFailed('hello');
      expect(c.messages, isEmpty);
    });

    test('a failed message does not follow the person into another chat',
        () async {
      _serve((http.Request r) async {
        if (r.method == 'POST' && r.url.path.endsWith('/messages')) {
          return http.Response('{"error":"no"}', 500, headers: _json);
        }
        final String chat = r.url.path.contains('/b/') ? 'b' : 'a';
        return http.Response(
            jsonEncode(<String, dynamic>{
              'messages': <dynamic>[_message(chat == 'b' ? '2' : '1', chat)],
            }),
            200,
            headers: _json);
      });
      final MessagesController c = MessagesController.instance..clearActiveConversation();
      await c.selectConversation('a');
      await c.sendOrEditMessage('hello');
      await c.selectConversation('b');
      expect(c.messages.map((m) => m.conversationId).toSet(), <String>{'b'});
    });

    test('a read event names the reader; without one receipts are reloaded',
        () async {
      int loads = 0;
      _serve((http.Request r) async {
        if (r.method == 'GET' && r.url.path.endsWith('/messages')) loads++;
        return http.Response(
            jsonEncode(<String, dynamic>{
              'messages': <dynamic>[_message('1', 'a')],
            }),
            200,
            headers: _json);
      });
      final MessagesController c = MessagesController.instance..clearActiveConversation();
      await c.selectConversation('a');
      final int before = loads;
      c.applyReceiptEvent(<String, dynamic>{
        'type': 'read.updated',
        'conversationId': 'a',
        'readerId': 'friend',
        'lastReadMessageId': 1,
      });
      expect(c.messages.single.seenBy, isNotEmpty);
      expect(loads, before);
      c.applyReceiptEvent(<String, dynamic>{
        'type': 'read.updated',
        'conversationId': 'a',
      });
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(loads, before + 1);
    });
  });

  testWidgets('assistant: a failed question returns to the box, asked once',
      (WidgetTester tester) async {
    _serve((http.Request r) async => http.Response('{}', 200, headers: _json));
    await http.runWithClient(() async {
      await tester.pumpWidget(
          const MaterialApp(home: Scaffold(body: AiChatScreen())));
      await tester.pumpAndSettle();
      for (int i = 0; i < 2; i++) {
        await tester.enterText(find.byType(TextField), 'best sword?');
        await tester.tap(find.byTooltip('Send'));
        await tester.pumpAndSettle();
      }
      expect(find.text('best sword?'), findsOneWidget);
      expect(find.text('Retry'), findsOneWidget);
    }, () => MockClient((http.Request r) async => http.Response('', 500)));
  });
}
