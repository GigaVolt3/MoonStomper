import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen_logic.dart';
import 'package:moonstomper_app/models/wiki_model.dart';
import 'package:moonstomper_app/widgets/markdown_viewer.dart';

WikiPageModel _page(String slug) => WikiPageModel(
      id: slug,
      slug: slug,
      title: slug,
      category: 'Guides',
      updatedAt: DateTime(2026, 7, 6),
    );

void main() {
  group('phone list-first selection (item 1)', () {
    final List<WikiPageModel> pages = <WikiPageModel>[
      _page('first-guide'),
      _page('second-guide'),
    ];

    test('phone with no slug opens nothing', () {
      expect(
        pickInitialWikiPage(pages: pages, initialSlug: null, isPhone: true),
        isNull,
      );
    });

    test('phone with a slug opens that guide', () {
      final WikiPageModel? picked = pickInitialWikiPage(
        pages: pages,
        initialSlug: 'second-guide',
        isPhone: true,
      );
      expect(picked?.slug, 'second-guide');
    });

    test('wide screen with no slug opens the first guide', () {
      final WikiPageModel? picked = pickInitialWikiPage(
        pages: pages,
        initialSlug: null,
        isPhone: false,
      );
      expect(picked?.slug, 'first-guide');
    });
  });

  group('unknown slug (item 2)', () {
    final List<WikiPageModel> pages = <WikiPageModel>[_page('known')];

    test('unknown slug is not found and opens nothing', () {
      expect(isUnknownWikiSlug(pages, 'missing-guide'), isTrue);
      expect(
        pickInitialWikiPage(
          pages: pages,
          initialSlug: 'missing-guide',
          isPhone: true,
        ),
        isNull,
      );
      expect(
        pickInitialWikiPage(
          pages: pages,
          initialSlug: 'missing-guide',
          isPhone: false,
        ),
        isNull,
      );
    });

    test('known slug is found', () {
      expect(isUnknownWikiSlug(pages, 'known'), isFalse);
      expect(isUnknownWikiSlug(pages, null), isFalse);
      expect(findWikiPageBySlug(pages, 'known')?.slug, 'known');
    });
  });

  group('markdown wiki links (item 9)', () {
    test('parses internal wiki links', () {
      expect(MarkdownViewer.wikiSlugFromLink('/wiki?page=boss-guide'),
          'boss-guide');
      expect(MarkdownViewer.wikiSlugFromLink('/wiki/boss-guide'), 'boss-guide');
      expect(MarkdownViewer.wikiSlugFromLink('/wiki/boss%20guide'),
          'boss guide');
    });

    test('ignores external and other schemes as wiki links', () {
      expect(MarkdownViewer.wikiSlugFromLink('https://example.com/wiki/x'),
          isNull);
      expect(MarkdownViewer.wikiSlugFromLink('javascript:alert(1)'), isNull);
      expect(MarkdownViewer.wikiSlugFromLink('/other/page'), isNull);
      expect(MarkdownViewer.isExternalLink('https://example.com/a'), isTrue);
      expect(MarkdownViewer.isExternalLink('http://example.com/a'), isTrue);
      expect(MarkdownViewer.isExternalLink('javascript:alert(1)'), isFalse);
    });

    testWidgets('tapping an internal wiki link navigates to the guide',
        (WidgetTester tester) async {
      final GoRouter router = GoRouter(
        initialLocation: '/',
        routes: <RouteBase>[
          GoRoute(
            path: '/',
            builder: (BuildContext context, GoRouterState state) =>
                const Scaffold(
              body: MarkdownViewer(
                markdown: 'See [the guide](/wiki/boss-guide) now.',
              ),
            ),
          ),
          GoRoute(
            path: '/wiki',
            builder: (BuildContext context, GoRouterState state) => Scaffold(
              body: Text('wiki:${state.uri.queryParameters['page'] ?? ''}'),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        MaterialApp.router(theme: AppTheme.lightTheme, routerConfig: router),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('the guide'), findsOneWidget);

      await tester.tap(find.textContaining('the guide'));
      await tester.pumpAndSettle();
      expect(find.text('wiki:boss-guide'), findsOneWidget);
    });
  });
}
