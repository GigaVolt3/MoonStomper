import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_editor_dialog.dart';
import 'package:moonstomper_app/features/wiki/wiki_offline_cache.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/models/wiki_block_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

http.Response _json(Object body, [int status = 200]) {
  return http.Response(jsonEncode(body), status,
      headers: <String, String>{'content-type': 'application/json'});
}

Map<String, dynamic> _guideJson(String slug, String title, String body) =>
    <String, dynamic>{
      'id': slug,
      'slug': slug,
      'title': title,
      'category': 'Guides',
      'version': 1,
      'content': body,
      'content_blocks': <dynamic>[],
      'updated_at': DateTime(2026, 7, 6).millisecondsSinceEpoch,
    };

void _mockWikiServer({required bool missing404}) {
  ApiClient.instance.useHttpClientForTesting(MockClient(
    (http.Request request) async {
      final String path = request.url.path;
      if (path == '/api/wiki/pages') {
        return _json(<dynamic>[_guideJson('guide-a', 'Guide A', 'Guide body.')]);
      }
      if (path == '/api/wiki/categories') return _json(<dynamic>[]);
      if (path == '/api/wiki/pages/guide-a') {
        return _json(_guideJson('guide-a', 'Guide A', 'Guide body.'));
      }
      if (path == '/api/wiki/pages/server-only') {
        return _json(_guideJson(
            'server-only', 'Server Only Guide', 'Server body.'));
      }
      if (path == '/api/wiki/pages/missing') {
        return missing404
            ? _json(<String, dynamic>{'error': 'not found'}, 404)
            : _json(<String, dynamic>{});
      }
      if (path.endsWith('/comments')) return _json(<dynamic>[]);
      return _json(<String, dynamic>{});
    },
  ));
}

Future<void> _pumpFrames(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 600));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 600));
}

List<TextEditingController> _dialogControllers(WidgetTester tester) {
  return tester
      .widgetList<TextFormField>(find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(TextFormField),
      ))
      .map((TextFormField f) => f.controller!)
      .toList();
}

Future<void> _openBlockEditor(
  WidgetTester tester,
  WikiBlockModel block,
) async {
  tester.view.physicalSize = const Size(1400, 900);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  ApiClient.instance.useHttpClientForTesting(MockClient(
    (http.Request request) async => _json(<String, dynamic>{}),
  ));
  final WikiPageModel page = WikiPageModel(
    id: 'p1',
    slug: 'guide',
    title: 'Guide',
    category: 'Guides',
    createdBy: 'author1',
    updatedAt: DateTime(2026, 7, 6),
    version: 1,
    contentBlocks: <WikiBlockModel>[block],
  );
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.lightTheme,
    home: Scaffold(
      body: WikiBlockEditorDialog(
        editPage: page,
        categories: const <WikiCategoryModel>[
          WikiCategoryModel(id: 'c1', name: 'Guides'),
        ],
        onSaved: () {},
      ),
    ),
  ));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
  await tester.tap(find.byTooltip('Edit block fields').first);
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    await WikiOfflineCache.clear();
    ApiClient.instance.clearCacheForTesting();
    AuthController.instance.setUserForTesting(null);
  });

  tearDown(() async {
    AuthController.instance.setUserForTesting(null);
    await WikiOfflineCache.clear();
    ApiClient.instance.clearCacheForTesting();
  });

  testWidgets('tabs keep separate content when edited (A)',
      (WidgetTester tester) async {
    await _openBlockEditor(
      tester,
      WikiBlockModel(type: 'tabs', data: <String, dynamic>{
        'tabs': <dynamic>[
          <String, dynamic>{'label': 'One', 'content': 'alpha-content'},
          <String, dynamic>{'label': 'Two', 'content': 'beta-content'},
        ],
      }),
    );
    expect(find.byType(AlertDialog), findsOneWidget);

    final Finder alphaField = find.byWidgetPredicate(
      (Widget w) => w is TextFormField && w.controller?.text == 'alpha-content',
    );
    await tester.enterText(alphaField, 'alpha-edited');
    await tester.pump();

    final List<String> texts =
        _dialogControllers(tester).map((c) => c.text).toList();
    expect(texts, contains('alpha-edited'));
    expect(texts, contains('beta-content'));

    final Finder betaField = find.byWidgetPredicate(
      (Widget w) => w is TextFormField && w.controller?.text == 'beta-content',
    );
    await tester.enterText(betaField, 'beta-edited');
    await tester.pump();

    final List<String> texts2 =
        _dialogControllers(tester).map((c) => c.text).toList();
    expect(texts2, contains('beta-edited'));
    expect(texts2, contains('alpha-edited'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('deleting first section keeps second section text (B)',
      (WidgetTester tester) async {
    await _openBlockEditor(
      tester,
      WikiBlockModel(type: 'accordion', data: <String, dynamic>{
        'sections': <dynamic>[
          <String, dynamic>{
            'title': 'First section',
            'content': 'first-body',
            'open': false,
          },
          <String, dynamic>{
            'title': 'Second section',
            'content': 'second-body',
            'open': false,
          },
        ],
      }),
    );
    expect(find.byType(AlertDialog), findsOneWidget);

    await tester.tap(
      find
          .descendant(
            of: find.byType(AlertDialog),
            matching: find.byIcon(Icons.delete_outline),
          )
          .first,
    );
    await tester.pumpAndSettle();

    final List<String> texts =
        _dialogControllers(tester).map((c) => c.text).toList();
    expect(texts, contains('second-body'));
    expect(texts, contains('Second section'));
    expect(texts, isNot(contains('first-body')));
    expect(texts, isNot(contains('First section')));
    expect(tester.takeException(), isNull);
  });

  testWidgets('closing block dialog throws no exception (C)',
      (WidgetTester tester) async {
    await _openBlockEditor(
      tester,
      WikiBlockModel(type: 'text', data: <String, dynamic>{
        'content': 'Some paragraph text',
      }),
    );
    expect(find.byType(AlertDialog), findsOneWidget);

    await tester.tap(find.descendant(
      of: find.byType(AlertDialog),
      matching: find.widgetWithText(TextButton, 'Cancel'),
    ));
    await tester.pumpAndSettle();

    expect(find.byType(AlertDialog), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('phone back from open guide returns to list (E)',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    _mockWikiServer(missing404: true);

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      home: const Scaffold(body: WikiScreen(initialSlug: 'guide-a')),
    ));
    await _pumpFrames(tester);

    expect(find.text('Guide body.'), findsOneWidget);
    expect(find.byIcon(Icons.arrow_back), findsOneWidget);

    await tester.binding.handlePopRoute();
    await _pumpFrames(tester);

    expect(find.text('Guide body.'), findsNothing);
    expect(find.byIcon(Icons.arrow_back), findsNothing);
    expect(find.text('All'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('unknown slug shows Guide not found (E/F)',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    _mockWikiServer(missing404: true);

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      home: const Scaffold(body: WikiScreen(initialSlug: 'missing')),
    ));
    await _pumpFrames(tester);

    expect(find.text('Guide not found'), findsOneWidget);
    expect(find.text('Back to list'), findsOneWidget);

    await tester.tap(find.text('Back to list'));
    await _pumpFrames(tester);
    expect(find.text('Guide not found'), findsNothing);
    expect(find.text('All'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('slug missing from list loads from server (F)',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    _mockWikiServer(missing404: true);

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      home: const Scaffold(body: WikiScreen(initialSlug: 'server-only')),
    ));
    await _pumpFrames(tester);

    expect(find.text('Server body.'), findsOneWidget);
    expect(find.text('Guide not found'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
