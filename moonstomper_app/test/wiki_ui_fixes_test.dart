import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_colors.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/wiki/wiki_article_detail.dart';
import 'package:moonstomper_app/features/wiki/wiki_article_list.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_renderer.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/models/wiki_block_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/widgets/markdown_viewer.dart';

Widget _wrap(Widget child, {ThemeData? theme, double width = 500}) {
  return MaterialApp(
    theme: theme ?? AppTheme.lightTheme,
    home: Scaffold(body: SizedBox(width: width, child: child)),
  );
}

SelectableText _selectable(WidgetTester tester, String data) {
  return tester.widget<SelectableText>(
    find.byWidgetPredicate((Widget w) => w is SelectableText && w.data == data),
  );
}

WikiPageModel _page() => WikiPageModel(
      id: 'p1',
      slug: 'guide',
      title: 'Light Theme Guide',
      category: 'Guides',
      authorName: 'saliyan.',
      createdBy: 'author1',
      updatedAt: DateTime(2026, 7, 6),
      version: 3,
      likes: 0,
      tags: const <String>['PvE'],
      contentBlocks: <WikiBlockModel>[
        WikiBlockModel(type: 'text', data: <String, dynamic>{'content': 'English summary line'}),
      ],
    );

WikiCommentModel _longComment() => WikiCommentModel(
      id: 'c1',
      userId: 'u2',
      username: 'A very long commenter username that would overflow narrow layouts',
      content: 'Great guide',
      createdAt: DateTime(2026, 7, 6),
    );

const UserModel _user = UserModel(
  userId: 'u2',
  username: 'Tester',
  avatar: '',
  role: 'user',
  managedGuilds: <String>[],
);

void main() {
  setUp(() {
    AuthController.instance.setUserForTesting(null);
  });

  tearDown(() {
    AuthController.instance.setUserForTesting(null);
  });

  testWidgets('More menu is content-sized on the actions line at 360dp',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(360, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_wrap(
      WikiArticleDetail(
        page: _page(),
        showBackButton: true,
        bookmarkedSlugs: const <String>{},
        comments: const <WikiCommentModel>[],
        isLoadingComments: false,
        commentController: TextEditingController(),
        pages: <WikiPageModel>[_page()],
        onBack: () {},
        onToggleLike: (_) {},
        onToggleBookmark: (_) {},
        onSuggestEdit: (_) {},
        onVerify: (_) {},
        onTogglePin: (_) {},
        onToggleLock: (_) {},
        onTogglePublish: (_) {},
        onDeleteGuide: (_) {},
        onEdit: (_) {},
        onOpenPage: (_) {},
        onPostComment: () {},
        onDeleteComment: (_) {},
        onRefreshWiki: () async {},
      ),
      width: 360,
    ));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final Finder moreButton = find.ancestor(
      of: find.text('More'),
      matching: find.byWidgetPredicate(
          (Widget w) => w is PopupMenuButton<String>),
    );
    expect(moreButton, findsOneWidget);
    expect(tester.getSize(moreButton).width, lessThan(150));
    // Same line as the Like button: no wrap onto its own line.
    expect(
      tester.getCenter(moreButton).dy,
      closeTo(tester.getCenter(find.text('0 likes')).dy, 1),
    );
  });

  testWidgets('All chip starts at the left edge at 360dp',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(360, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final TextEditingController search = TextEditingController();
    addTearDown(search.dispose);

    await tester.pumpWidget(_wrap(
      WikiArticleList(
        pages: <WikiPageModel>[_page()],
        categories: const <WikiCategoryModel>[
          WikiCategoryModel(id: 'c1', name: 'Guides'),
        ],
        selectedCategory: null,
        selectedPageSlug: null,
        searchController: search,
        isRemoteSearching: false,
        onSearchChanged: (_) {},
        onClearSearch: () {},
        onCategorySelected: (_) {},
        onAddCategory: () {},
        onOpenPage: (_) {},
        onAuthor: () {},
      ),
      width: 360,
    ));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final Finder allChip = find.widgetWithText(ChoiceChip, 'All');
    expect(allChip, findsOneWidget);
    expect(tester.getTopLeft(allChip).dx, lessThanOrEqualTo(20));
  });

  test('like count wording is singular only for one like', () {
    expect(wikiLikeLabel(0), '0 likes');
    expect(wikiLikeLabel(1), '1 like');
    expect(wikiLikeLabel(2), '2 likes');
  });

  testWidgets('WikiBlockRenderer uses readable light-theme text colors',
      (WidgetTester tester) async {
    await tester.pumpWidget(_wrap(
      SingleChildScrollView(
        child: WikiBlockRenderer(blocks: <WikiBlockModel>[
          WikiBlockModel(type: 'heading', data: <String, dynamic>{'text': 'Heading', 'level': 1}),
          WikiBlockModel(type: 'heading', data: <String, dynamic>{'text': 'Section', 'level': 2}),
          WikiBlockModel(type: 'text', data: <String, dynamic>{'content': 'Body copy'}),
          WikiBlockModel(type: 'list', data: <String, dynamic>{
            'items': <dynamic>[
              <String, dynamic>{'text': 'Bullet item'},
            ],
          }),
        ]),
      ),
    ));

    final SelectableText body = _selectable(tester, 'Body copy');
    expect(body.style?.color, AppColors.textPrimaryLight);

    final SelectableText bullet = _selectable(tester, 'Bullet item');
    expect(bullet.style?.color, AppColors.textPrimaryLight);

    final Text heading = tester.widget<Text>(find.text('Heading'));
    expect(heading.style?.color, AppColors.textPrimaryLight);

    final Text section = tester.widget<Text>(find.text('Section'));
    expect(section.style?.color, AppColors.goldOnLight);
  });

  testWidgets('MarkdownViewer body text follows the active theme',
      (WidgetTester tester) async {
    await tester.pumpWidget(_wrap(const MarkdownViewer(markdown: 'English summary line')));
    final Iterable<Text> texts = tester.widgetList<Text>(find.byType(Text));
    final Text body = texts.firstWhere((Text t) => t.textSpan != null);
    final TextSpan root = body.textSpan! as TextSpan;
    final TextSpan first = root.children!.first as TextSpan;
    expect(first.style?.color, AppColors.textPrimaryLight);

    await tester.pumpWidget(_wrap(
      const MarkdownViewer(markdown: 'English summary line'),
      theme: AppTheme.darkTheme,
    ));
    await tester.pumpAndSettle();
    final Iterable<Text> darkTexts = tester.widgetList<Text>(find.byType(Text));
    final Text darkBody = darkTexts.firstWhere((Text t) => t.textSpan != null);
    final TextSpan darkRoot = darkBody.textSpan! as TextSpan;
    final TextSpan darkFirst = darkRoot.children!.first as TextSpan;
    expect(darkFirst.style?.color, AppColors.textPrimaryDark);
  });

  testWidgets('WikiArticleDetail hides authoring controls for guests and fits narrow comment rows',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(300, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    Widget detail() => _wrap(
          WikiArticleDetail(
            page: _page(),
            showBackButton: true,
            bookmarkedSlugs: const <String>{},
            comments: <WikiCommentModel>[_longComment()],
            isLoadingComments: false,
            commentController: TextEditingController(),
            pages: <WikiPageModel>[_page()],
            onBack: () {},
            onToggleLike: (_) {},
            onToggleBookmark: (_) {},
            onSuggestEdit: (_) {},
            onVerify: (_) {},
            onTogglePin: (_) {},
            onToggleLock: (_) {},
            onTogglePublish: (_) {},
            onDeleteGuide: (_) {},
            onEdit: (_) {},
            onOpenPage: (_) {},
            onPostComment: () {},
            onDeleteComment: (_) {},
            onRefreshWiki: () async {},
          ),
          width: 300,
        );

    await tester.pumpWidget(detail());
    expect(tester.takeException(), isNull);
    expect(find.text('Edit'), findsNothing);
    expect(find.text('Suggest an edit'), findsNothing);
    expect(find.text('More'), findsOneWidget);
    expect(_selectable(tester, 'English summary line').data, 'English summary line');

    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    expect(find.text('History (v3)'), findsOneWidget);
    expect(find.text('Delete'), findsNothing);
    expect(find.text('Verify'), findsNothing);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();

    AuthController.instance.setUserForTesting(_user);
    await tester.pumpWidget(detail());
    expect(tester.takeException(), isNull);
    expect(find.text('Edit'), findsOneWidget);
    expect(find.text('Suggest an edit'), findsNothing);
  });

  testWidgets('WikiArticleList hides authoring controls for guests and shows them when signed in',
      (WidgetTester tester) async {
    final TextEditingController search = TextEditingController();
    addTearDown(search.dispose);

    Widget list() => _wrap(
          WikiArticleList(
            pages: <WikiPageModel>[_page()],
            categories: const <WikiCategoryModel>[
              WikiCategoryModel(id: 'c1', name: 'Where Winds Meet Guide'),
            ],
            selectedCategory: null,
            selectedPageSlug: null,
            searchController: search,
            isRemoteSearching: false,
            onSearchChanged: (_) {},
            onClearSearch: () {},
            onCategorySelected: (_) {},
            onAddCategory: () {},
            onOpenPage: (_) {},
            onAuthor: () {},
          ),
          width: 320,
        );

    await tester.pumpWidget(list());
    expect(tester.takeException(), isNull);
    expect(find.text('Game Wiki'), findsNothing);
    expect(find.text('Write a guide'), findsNothing);
    expect(find.text('Media'), findsNothing);
    expect(find.text('New category'), findsNothing);

    AuthController.instance.setUserForTesting(_user);
    await tester.pumpWidget(list());
    expect(tester.takeException(), isNull);
    expect(find.text('Write a guide'), findsOneWidget);
    expect(find.text('Media'), findsOneWidget);
    expect(find.text('New category'), findsOneWidget);
  });
}
