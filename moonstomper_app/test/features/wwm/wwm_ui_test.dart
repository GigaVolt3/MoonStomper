import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wwm/models/wwm_models.dart';
import 'package:moonstomper_app/features/wwm/wwm_builds_screen.dart';
import 'package:moonstomper_app/features/wwm/wwm_controller.dart';
import 'package:moonstomper_app/features/wwm/widgets/wwm_build_card.dart';
import 'package:moonstomper_app/features/wwm/widgets/wwm_formatters.dart';
import 'package:moonstomper_app/features/wwm/widgets/wwm_home_card.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

const UserModel _testUser = UserModel(
  userId: 'wwm-user',
  username: 'Wwm Tester',
  avatar: '',
  role: 'user',
);

WwmBuildCard _card({
  String id = '1',
  int rank = 1,
  double? dps = 1000,
  num? gearScore,
  String martialMain = 'Blade',
  bool isNew = false,
  List<WwmNamedIcon> innerWays = const <WwmNamedIcon>[],
  String? buildName = 'Volt-Z Import',
  String? path = 'Bolt',
  String? rotationName = 'Dummy 1 Min',
  double? graduationRate = 53.16,
  List<String> martialArts = const <String>['Trialedge Spear', 'Peakwane Spear'],
}) {
  return WwmBuildCard(
    id: id,
    rank: rank,
    dps: dps,
    gearScore: gearScore,
    isNew: isNew,
    martialMain: WwmNamedIcon(id: 'main', name: martialMain),
    innerWays: innerWays,
    buildName: buildName,
    path: path,
    rotationName: rotationName,
    graduationRate: graduationRate,
    martialArts: martialArts,
    matchedBuild: dps == null
        ? null
        : WwmMatchedBuild(
            id: 'mb', name: buildName ?? 'Matched Build', path: path, rotation: rotationName),
  );
}

void main() {
  setUp(() {
    AuthController.instance.setUserForTesting(_testUser);
    WwmController.instance.seedForTesting(status: WwmStatus.unlinked);
  });

  tearDown(() {
    WwmController.instance.seedForTesting(status: WwmStatus.unlinked);
    AuthController.instance.setUserForTesting(null);
  });

  group('Formatters and recalculated helper', () {
    test('formatWwmDpsFull groups thousands and keeps one decimal', () {
      expect(formatWwmDpsFull(48200.5), '48,200.5');
      expect(formatWwmDpsFull(1234567), '1,234,567.0');
      expect(formatWwmDpsFull(950), '950.0');
      expect(formatWwmDpsFull(1234.56), '1,234.6');
      expect(formatWwmDpsFull(null), '--');
      expect(formatWwmDpsFull(double.nan), '--');
      expect(formatWwmDpsFull(double.infinity), '--');
    });

    test('formatWwmGearScore formats ints and decimals', () {
      expect(formatWwmGearScore(4321), '4,321');
      expect(formatWwmGearScore(1234.5), '1,234.5');
      expect(formatWwmGearScore(null), '--');
    });

    test('recalculated chip shows for recent recalc', () {
      final DateTime now = DateTime.utc(2026, 12, 19, 12);
      expect(
        wwmShowRecalculatedChip(
          WwmMeta(recalculatedAt: now.subtract(const Duration(hours: 2))),
          now: now,
        ),
        isTrue,
      );
      expect(
        wwmShowRecalculatedChip(
          WwmMeta(recalculatedAt: now.subtract(const Duration(days: 30))),
          now: now,
        ),
        isFalse,
      );
      expect(wwmShowRecalculatedChip(const WwmMeta(), now: now), isFalse);
    });
  });

  group('Build card', () {
    testWidgets('shows only 4 inner ways', (tester) async {
      final List<WwmNamedIcon> inner = List<WwmNamedIcon>.generate(
        12,
        (int i) => WwmNamedIcon(id: 'in$i', name: 'iw$i'),
      );
      final WwmBuildCard card = _card(innerWays: inner);

      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WwmBuildCardTile(card: card, bestDps: 5000),
          ),
        ),
      ));
      await tester.pump();

      final List<WwmNamedIconChip> chips =
          tester.widgetList<WwmNamedIconChip>(find.byType(WwmNamedIconChip))
              .toList();
      final List<String> names = chips
          .map((WwmNamedIconChip c) => (c.named as WwmNamedIcon).name)
          .toList();

      final List<String> shownInner =
          names.where((String n) => n.startsWith('iw')).toList();

      expect(shownInner, <String>['iw0', 'iw1', 'iw2', 'iw3']);
    });

    testWidgets('custom build with null dps shows gear score instead of DPS bar',
        (tester) async {
      final WwmBuildCard card = _card(
        id: 'custom',
        dps: null,
        gearScore: 4321,
        martialMain: 'Unmatched Art',
      );

      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WwmBuildCardTile(card: card),
          ),
        ),
      ));
      await tester.pump();

      expect(find.text('Gear score 4,321'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(find.textContaining('DPS'), findsNothing);
    });

    testWidgets('card shows site path, rotation, graduation and martial arts', (tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(child: WwmBuildCardTile(card: _card())),
        ),
      ));
      await tester.pump();
      expect(find.text('Bolt'), findsOneWidget);
      expect(find.text('Dummy 1 Min'), findsOneWidget);
      expect(find.textContaining('53.2% graduation'), findsOneWidget);
      expect(find.text('Trialedge Spear / Peakwane Spear'), findsOneWidget);
      expect(find.textContaining('match'), findsNothing);
    });

    testWidgets('new builds animate with fade and slide', (tester) async {
      await tester.pumpWidget(const MaterialApp(
        home: WwmNewBuildReveal(
          isNew: true,
          child: Text('new build'),
        ),
      ));
      final Finder reveal = find.byType(WwmNewBuildReveal);
      expect(
        find.descendant(
          of: reveal,
          matching: find.byType(FadeTransition),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: reveal,
          matching: find.byType(SlideTransition),
        ),
        findsOneWidget,
      );
      await tester.pumpAndSettle();

      await tester.pumpWidget(const MaterialApp(
        home: WwmNewBuildReveal(
          isNew: false,
          child: Text('old build'),
        ),
      ));
      final Finder oldReveal = find.byType(WwmNewBuildReveal);
      expect(
        find.descendant(
          of: oldReveal,
          matching: find.byType(FadeTransition),
        ),
        findsNothing,
      );
      expect(
        find.descendant(
          of: oldReveal,
          matching: find.byType(SlideTransition),
        ),
        findsNothing,
      );
    });
  });

  group('Martial art filter', () {
    test('options are distinct martialMain names plus All', () {
      final List<WwmBuildCard> builds = <WwmBuildCard>[
        _card(id: '1', martialMain: 'Spear'),
        _card(id: '2', martialMain: 'Blade'),
        _card(id: '3', martialMain: 'Spear'),
        _card(id: '4', martialMain: ''),
      ];
      expect(wwmMartialFilterOptions(builds), <String>[
        'all',
        'Blade',
        'Peakwane Spear',
        'Spear',
        'Trialedge Spear',
      ]);
      final List<WwmBuildCard> filtered =
          filterWwmBuildCards(builds, martial: 'Spear');
      expect(filtered.map((WwmBuildCard b) => b.id), <String>['1', '3']);
      final List<WwmBuildCard> customOnly = filterWwmBuildCards(
        builds,
        filter: 'custom',
        martial: 'Spear',
      );
      expect(customOnly, isEmpty);
    });

    testWidgets('builds screen renders dynamic martial chips and filters list',
        (tester) async {
      tester.view.physicalSize = const Size(800, 1800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      WwmController.instance.seedForTesting(
        status: WwmStatus.idle,
        link: const WwmLink(roleName: 'Hero'),
        builds: <WwmBuildCard>[
          _card(id: 'b1', martialMain: 'Blade'),
          _card(id: 's1', rank: 2, dps: 800, martialMain: 'Spear'),
        ],
        lastFetchAt: DateTime.now(),
      );

      await tester.pumpWidget(const MaterialApp(home: WwmBuildsScreen()));
      await tester.pumpAndSettle();

      expect(find.text('Blade'), findsOneWidget);
      expect(find.text('Spear'), findsOneWidget);
      expect(find.byType(WwmBuildCardTile), findsNWidgets(2));

      await tester.tap(find.text('Spear'));
      await tester.pumpAndSettle();

      final List<WwmBuildCardTile> tiles =
          tester.widgetList<WwmBuildCardTile>(find.byType(WwmBuildCardTile))
              .toList();
      expect(tiles.length, 1);
      expect(tiles.single.card.id, 's1');
    });
  });

  group('Manual fetch debounce', () {
    test('fetchNow returns debounced inside 5-minute manual window', () async {
      WwmController.instance.seedForTesting(
        status: WwmStatus.idle,
        link: const WwmLink(roleName: 'Hero'),
        lastManualFetchAt: DateTime.now(),
      );
      final WwmFetchResult result =
          await WwmController.instance.fetchNow(manual: true);
      expect(result, WwmFetchResult.debounced);
    });

    testWidgets('home card refresh shows Fetched just now when debounced',
        (tester) async {
      WwmController.instance.seedForTesting(
        status: WwmStatus.idle,
        link: const WwmLink(roleName: 'Hero'),
        builds: <WwmBuildCard>[_card()],
        lastFetchAt: DateTime.now(),
        lastManualFetchAt: DateTime.now(),
      );

      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(child: WwmHomeCard()),
        ),
      ));
      await tester.pump();

      await tester.tap(find.byTooltip('Refresh DPS'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Fetched just now'), findsOneWidget);
    });

    testWidgets('builds screen Fetch now shows Fetched just now when debounced',
        (tester) async {
      tester.view.physicalSize = const Size(800, 1800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      WwmController.instance.seedForTesting(
        status: WwmStatus.idle,
        link: const WwmLink(roleName: 'Hero'),
        builds: <WwmBuildCard>[_card()],
        lastFetchAt: DateTime.now(),
        lastManualFetchAt: DateTime.now(),
      );

      await tester.pumpWidget(const MaterialApp(home: WwmBuildsScreen()));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Fetch now'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Fetched just now'), findsOneWidget);
    });
  });
}
