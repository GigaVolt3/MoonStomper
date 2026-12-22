import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';
import 'package:moonstomper_app/features/messages/messages_screen.dart';

void main() {
  testWidgets('Back in an open chat returns to the list of chats',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request _) async => http.Response('{}', 200)));
    final MessagesController messages = MessagesController.instance;
    addTearDown(messages.reset);

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const MessagesScreen(),
    ));
    await tester.pump(const Duration(seconds: 1));
    bool canPop() => tester
        .widgetList<PopScope<Object?>>(find.byWidgetPredicate(
            (Widget w) => w is PopScope<Object?>))
        .first
        .canPop;
    expect(canPop(), isTrue);

    await messages.selectConversation('c1');
    await tester.pump(const Duration(milliseconds: 300));
    expect(canPop(), isFalse);

    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(milliseconds: 300));
    expect(messages.activeId, isNull);
    expect(canPop(), isTrue);

    messages.reset();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 5));
  });
}
