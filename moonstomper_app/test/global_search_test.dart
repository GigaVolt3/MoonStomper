import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/search/global_search_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async {
        if (request.url.path.contains('/api/wiki/search')) {
          return http.Response(
            jsonEncode(<Map<String, dynamic>>[
              <String, dynamic>{
                'id': 'w1',
                'slug': 'silkbind-healer-build',
                'title': 'Silkbind Healer Build',
                'category': 'Guides',
                'summary': 'Healer build guide',
              },
            ]),
            200,
            headers: const <String, String>{'content-type': 'application/json'},
          );
        }
        if (request.url.path.contains('/api/player-search')) {
          return http.Response(
            jsonEncode(<String, dynamic>{
              'results': <Map<String, dynamic>>[
                <String, dynamic>{
                  'userId': 'u1',
                  'username': 'lin',
                  'game_username': 'Lin',
                  'sect': 'Wudang',
                },
              ],
              'total': 1,
              'shown': 1,
            }),
            200,
            headers: const <String, String>{'content-type': 'application/json'},
          );
        }
        return http.Response('{}', 200,
            headers: const <String, String>{'content-type': 'application/json'});
      },
    ));
  });

  testWidgets('global search finds wiki guides and players in one field',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(body: GlobalSearchScreen()),
      ),
    );
    await tester.pump();

    expect(find.text('Search guides and players'), findsWidgets);

    await tester.enterText(find.byType(TextField), 'silk');
    // Debounce is 300 ms of fake time.
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('WIKI GUIDES'), findsOneWidget);
    expect(find.text('Silkbind Healer Build'), findsOneWidget);
    expect(find.text('PLAYERS'), findsOneWidget);
    expect(find.text('Lin'), findsOneWidget);
  });

  testWidgets('global search shows a no-results state for a miss',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async => http.Response(
        request.url.path.contains('/api/player-search')
            ? '{"results":[],"total":0,"shown":0}'
            : '[]',
        200,
        headers: const <String, String>{'content-type': 'application/json'},
      ),
    ));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(body: GlobalSearchScreen()),
      ),
    );
    await tester.pump();

    await tester.enterText(find.byType(TextField), 'zzz');
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('No results'), findsOneWidget);
  });
}
