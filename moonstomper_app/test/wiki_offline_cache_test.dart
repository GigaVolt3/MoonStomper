import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/wiki/wiki_offline_cache.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

http.Response jsonResponse(Object body) {
  return http.Response(jsonEncode(body), 200,
      headers: <String, String>{'content-type': 'application/json'});
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    await WikiOfflineCache.clear();
    ApiClient.instance.clearCacheForTesting();
  });

  tearDown(() async {
    AuthController.instance.setUserForTesting(null);
    await WikiOfflineCache.clear();
    ApiClient.instance.clearCacheForTesting();
  });

  group('W8 wiki offline cache', () {
    test('snapshot round-trips pages and the sync cursor', () async {
      final DateTime now = DateTime.now();
      final DateTime savedAt =
          DateTime(now.year, now.month, now.day, 12, 3);
      await WikiOfflineCache.saveSnapshot(
        pages: <Map<String, dynamic>>[
          <String, dynamic>{'slug': 'a', 'title': 'A'},
          <String, dynamic>{'slug': 'b', 'title': 'B'},
        ],
        cursor: 1700000000000,
        savedAt: savedAt,
      );

      final WikiOfflineSnapshot? snapshot = WikiOfflineCache.loadSnapshot();
      expect(snapshot, isNotNull);
      expect(snapshot!.pages, hasLength(2));
      expect(snapshot.cursor, 1700000000000);
      expect(snapshot.savedAt, savedAt);
      expect(WikiOfflineCache.formatSavedTime(savedAt), '12:03');
    });

    test('expired snapshots are discarded after seven days', () async {
      final DateTime savedAt =
          DateTime.now().subtract(const Duration(days: 8));
      await WikiOfflineCache.saveSnapshot(
        pages: <Map<String, dynamic>>[
          <String, dynamic>{'slug': 'old', 'title': 'Old'},
        ],
        cursor: 1,
        savedAt: savedAt,
      );
      expect(WikiOfflineCache.loadSnapshot(), isNull);
    });

    test('article cache is capped and clears on demand', () async {
      for (int i = 0; i < WikiOfflineCache.maxArticles + 5; i += 1) {
        await WikiOfflineCache.saveArticle(
          'guide-$i',
          <String, dynamic>{'slug': 'guide-$i', 'title': 'Guide $i'},
          savedAt: DateTime.now().subtract(Duration(minutes: i)),
        );
      }
      expect(WikiOfflineCache.loadArticle('guide-0'), isNotNull);
      expect(WikiOfflineCache.loadArticle('guide-44'), isNull);

      await WikiOfflineCache.clear();
      expect(WikiOfflineCache.loadArticle('guide-0'), isNull);
    });

    test('a decoded snapshot caps stored pages', () async {
      final String raw = jsonEncode(<String, dynamic>{
        'saved_at': DateTime.now().millisecondsSinceEpoch,
        'cursor': 5,
        'pages': List<Map<String, dynamic>>.generate(
          WikiOfflineCache.maxPages + 10,
          (int index) => <String, dynamic>{'slug': 'p$index', 'title': 'P'},
        ),
      });
      final WikiOfflineSnapshot? snapshot =
          WikiOfflineCache.decodeSnapshot(raw);
      expect(snapshot, isNotNull);
      expect(snapshot!.pages.length, WikiOfflineCache.maxPages);
      expect(snapshot.cursor, 5);
    });

    testWidgets('an empty server list never falls back to starter pages',
        (WidgetTester tester) async {
      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async {
          final String path = request.url.path;
          if (path == '/api/wiki/pages') return jsonResponse(<dynamic>[]);
          if (path == '/api/wiki/categories') return jsonResponse(<dynamic>[]);
          return jsonResponse(<dynamic>[]);
        },
      ));

      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(body: WikiScreen()),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Combat mastery & deflection timing'), findsNothing);
    });

    testWidgets('a phone with saved guides still opens the list first',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      await WikiOfflineCache.saveSnapshot(
        pages: <Map<String, dynamic>>[
          <String, dynamic>{'slug': 'pinned', 'title': 'Pinned Guide'},
          <String, dynamic>{'slug': 'other', 'title': 'Other Guide'},
        ],
        cursor: 100,
        savedAt: DateTime.now(),
      );
      await WikiOfflineCache.saveArticle(
        'pinned',
        <String, dynamic>{
          'slug': 'pinned',
          'title': 'Pinned Guide',
          'content': 'Saved article body.',
        },
        savedAt: DateTime.now(),
      );
      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async => throw http.ClientException('offline'),
      ));
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(body: WikiScreen()),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Pinned Guide'), findsOneWidget);
      expect(find.text('Other Guide'), findsOneWidget);
      expect(find.text('Search guides'), findsOneWidget);
    });

    testWidgets('the plain wiki address shows the list after a guide link',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      await WikiOfflineCache.saveSnapshot(
        pages: <Map<String, dynamic>>[
          <String, dynamic>{'slug': 'pinned', 'title': 'Pinned Guide'},
          <String, dynamic>{'slug': 'other', 'title': 'Other Guide'},
        ],
        cursor: 100,
        savedAt: DateTime.now(),
      );
      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async => throw http.ClientException('offline'),
      ));
      Future<void> show(String? slug) async {
        await tester.pumpWidget(MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(body: WikiScreen(initialSlug: slug)),
        ));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 600));
      }

      await show('other');
      expect(find.text('Search guides'), findsNothing);
      await show(null);
      expect(find.text('Search guides'), findsOneWidget);
    });

    testWidgets('relaunch offline shows cached pages, blocks editing and syncs',
        (WidgetTester tester) async {
      // Wide two-pane viewport: the article list pane hosts the Author button.
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      AuthController.instance.setUserForTesting(const UserModel(
        userId: 'wiki-author',
        username: 'Wiki Author',
        avatar: '',
        role: 'user',
        managedGuilds: <String>[],
      ));
      final DateTime savedAt =
          DateTime.now().subtract(const Duration(minutes: 5));
      await WikiOfflineCache.saveSnapshot(
        pages: <Map<String, dynamic>>[
          <String, dynamic>{
            'id': '1',
            'slug': 'cached-guide',
            'title': 'Cached Guide',
            'category': 'Combat Guides',
            'version': 3,
          },
        ],
        cursor: 100,
        savedAt: savedAt,
      );
      await WikiOfflineCache.saveArticle(
        'cached-guide',
        <String, dynamic>{
          'id': '1',
          'slug': 'cached-guide',
          'title': 'Cached Guide',
          'category': 'Combat Guides',
          'content': 'Saved article body.',
          'content_blocks': <dynamic>[],
          'version': 3,
          'updated_at': DateTime.now().millisecondsSinceEpoch,
        },
        savedAt: savedAt,
      );

      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async => throw http.ClientException('offline'),
      ));

      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(body: WikiScreen()),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Cached Guide'), findsWidgets);
      expect(
          find.textContaining('You are reading a saved copy.'), findsOneWidget);
      final ElevatedButton authorButton = tester.widget<ElevatedButton>(
          find.widgetWithText(ElevatedButton, 'Write a guide'));
      expect(authorButton.onPressed, isNull);

      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async {
          final String path = request.url.path;
          if (path == '/api/wiki/sync') {
            return jsonResponse(<String, dynamic>{
              'pages': <dynamic>[
                <String, dynamic>{
                  'id': '1',
                  'slug': 'cached-guide',
                  'title': 'Server Guide',
                  'category': 'Combat Guides',
                  'version': 4,
                },
              ],
              'server_time': 999999,
            });
          }
          if (path == '/api/wiki/categories') return jsonResponse(<dynamic>[]);
          if (path == '/api/wiki/pages/cached-guide') {
            return jsonResponse(<String, dynamic>{
              'id': '1',
              'slug': 'cached-guide',
              'title': 'Server Guide',
              'category': 'Combat Guides',
              'content': 'Fresh article body.',
              'content_blocks': <dynamic>[],
              'version': 4,
            });
          }
          if (path.endsWith('/comments')) return jsonResponse(<dynamic>[]);
          return jsonResponse(<String, dynamic>{});
        },
      ));

      await tester.tap(find.text('Sync'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.textContaining('You are reading a saved copy.'), findsNothing);
      expect(find.text('Server Guide'), findsWidgets);
    });
  });
}
