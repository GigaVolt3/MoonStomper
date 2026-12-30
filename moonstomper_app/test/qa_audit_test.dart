import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/notifications/notification_settings_cache.dart';
import 'package:moonstomper_app/core/notifications/push_payload.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_parsers.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_settings_tabs.dart';
import 'package:moonstomper_app/features/notifications/notification_settings_logic.dart';
import 'package:moonstomper_app/features/owner/owner_parsers.dart';
import 'package:moonstomper_app/features/settings/settings_logic.dart';
import 'package:moonstomper_app/features/tournaments/tournament_bracket_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_logic.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_editor_widgets.dart';
import 'package:moonstomper_app/models/tournament_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';

Map<String, dynamic> _side(String key) => <String, dynamic>{
      'key': key,
      if (!key.contains('|')) 'userId': key.split('§').first,
      if (!key.contains('|')) 'discordName': key.split('§')[1],
      if (!key.contains('|')) 'ign': key.split('§')[2],
    };

const String _teamA = '11§ann§Ann|12§ben§Ben|13§cid§Cid';
const String _teamB = '21§dan§Dan|22§eve§Eve|23§fay§Fay';

TournamentMatchModel _match(
  List<String> sides, {
  int round = 1,
  int number = 1,
  String status = 'pending',
  String? winner,
  bool placement = false,
}) =>
    TournamentMatchModel.fromJson(<String, dynamic>{
      'id': 'match_e_${round}_$number',
      'round': round,
      'match_number': number,
      'status': status,
      'is_placement_match': placement ? 1 : 0,
      'players': sides.map(_side).toList(),
      if (winner != null) 'winner': _side(winner),
    });

TournamentModel _tourney(List<TournamentMatchModel> matches) => TournamentModel(
      eventId: 'e',
      title: 'Cup',
      format: '3v3',
      status: 'active',
      maxLives: 2,
      participants: const <TournamentParticipantModel>[],
      matches: matches,
    );

Widget _host(Widget child) => MaterialApp(
      home: Scaffold(body: SingleChildScrollView(child: child)),
    );

Widget _card(TournamentMatchModel match) => _host(TournamentMatchCard(
      match: match,
      tourney: _tourney(<TournamentMatchModel>[match]),
      canDeclare: true,
      onDeclareWinner: (_, __, ___) {},
    ));

void main() {
  group('matches with teams and three players', () {
    test('a team has its players as members', () {
      final TournamentPlayerModel team =
          TournamentPlayerModel.fromJson(_side(_teamA));
      expect(team.isTeam, isTrue);
      expect(team.display, 'Ann, Ben, Cid');
      expect(team.matches('12'), isTrue);
      expect(team.matches(_teamA), isTrue);
      expect(team.matches(_teamB), isFalse);
      expect(team.matches('99'), isFalse);
    });

    testWidgets('a 3v3 card names all six players and marks the winners',
        (WidgetTester tester) async {
      await tester.pumpWidget(_card(_match(<String>[_teamA, _teamB],
          status: 'completed', winner: _teamB)));
      expect(find.text('Ann, Ben, Cid'), findsOneWidget);
      expect(find.text('Dan, Eve, Fay'), findsOneWidget);
      expect(find.text('WIN'), findsOneWidget);
      expect(find.text('Out'), findsOneWidget);
      expect(find.text('Who won?'), findsNothing);
    });

    testWidgets('a 1v1v1 card shows three players and three winner buttons',
        (WidgetTester tester) async {
      await tester.pumpWidget(_card(
          _match(<String>['1§ann§Ann', '2§ben§Ben', '3§cid§Cid'])));
      expect(find.text('VS'), findsNWidgets(2));
      expect(find.byType(OutlinedButton), findsNWidgets(3));
      expect(find.widgetWithText(OutlinedButton, 'Cid'), findsOneWidget);
    });

    testWidgets('no winner buttons on a bye or a cancelled match',
        (WidgetTester tester) async {
      await tester.pumpWidget(_card(_match(
          <String>['1§ann§Ann', 'BYE§BYE§BYE (Auto-Advance)'])));
      expect(find.byType(OutlinedButton), findsNothing);
      await tester.pumpWidget(_card(_match(
          <String>['1§ann§Ann', '2§ben§Ben'],
          status: 'cancelled')));
      expect(find.byType(OutlinedButton), findsNothing);
    });

    test('placement matches do not count as round 0 or as the final', () {
      final TournamentModel tourney = _tourney(<TournamentMatchModel>[
        _match(<String>['1§a§A', '2§b§B']),
        _match(<String>['3§c§C', '4§d§D'], number: 2),
        _match(<String>['1§a§A', '3§c§C'], round: 2, number: 3),
        _match(<String>['2§b§B', '4§d§D'],
            round: 0, number: 4, placement: true),
      ]);
      expect(maxRoundFor(tourney), 2);
      expect(displayRoundFor(tourney.matches.last), kPlacementRound);
      expect(roundLabelFor(tourney, kPlacementRound), 'Placement');
      expect(roundLabelFor(tourney, 2), 'Grand Final');
      expect(roundLabelFor(tourney, 1), 'Semi-final');
    });

    test('the first of many rounds is not called the final', () {
      final TournamentModel tourney = _tourney(<TournamentMatchModel>[
        _match(<String>['1§a§A', '2§b§B']),
        _match(<String>['3§c§C', '4§d§D'], number: 2),
      ]);
      expect(roundLabelFor(tourney, 1), 'Round 1');
    });
  });

  group('server features', () {
    Widget tab({
      required bool owner,
      Map<String, dynamic> modules = const <String, dynamic>{'nameplate': true},
      List<String> requests = const <String>[],
      void Function(String, bool)? onToggle,
      void Function(String, String)? onRequest,
    }) =>
        MaterialApp(
          home: Scaffold(
            body: GuildAdminModulesTab(
              modules: modules,
              requests: requests,
              isOwner: owner,
              onToggleModule: onToggle ?? (_, __) {},
              onRequestModule: onRequest ?? (_, __) {},
              onResolveModule: (_, __) {},
            ),
          ),
        );

    testWidgets('an admin switches profiles and asks for AI chat',
        (WidgetTester tester) async {
      final List<String> calls = <String>[];
      await tester.pumpWidget(tab(
        owner: false,
        onToggle: (String key, bool value) => calls.add('$key=$value'),
        onRequest: (String key, String label) => calls.add('ask $key $label'),
      ));
      expect(find.byType(Switch), findsOneWidget);
      await tester.tap(find.byType(Switch));
      await tester.tap(find.text('Ask the bot owner'));
      expect(calls, <String>['nameplate=false', 'ask ai AI chat']);
    });

    testWidgets('an open request is shown instead of the button',
        (WidgetTester tester) async {
      await tester.pumpWidget(tab(owner: false, requests: <String>['ai']));
      expect(find.text('Requested'), findsOneWidget);
      expect(find.text('Ask the bot owner'), findsNothing);
    });

    testWidgets('the bot owner decides about a request',
        (WidgetTester tester) async {
      await tester.pumpWidget(tab(owner: true, requests: <String>['ai']));
      expect(find.byType(Switch), findsNWidgets(2));
      expect(find.text('Approve'), findsOneWidget);
      expect(find.text('Reject'), findsOneWidget);
    });

    testWidgets('an unknown joining rule cannot be overwritten',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: GuildAdminJoiningRequestsTab(
            joiningPolicy: const <String, dynamic>{},
            isLoadingRequests: false,
            joinRequests: const <dynamic>[],
            onUpdatePolicy: null,
            onRefreshRequests: () {},
            onApproveRequest: (_) {},
            onRejectRequest: (_) {},
          ),
        ),
      ));
      expect(find.textContaining('could not be loaded'), findsOneWidget);
      final Iterable<RadioListTile<String>> choices =
          tester.widgetList(find.byType(RadioListTile<String>));
      expect(choices.every((RadioListTile<String> c) => c.onChanged == null),
          isTrue);
    });
  });

  group('owner answers', () {
    test('kept files are read by their id', () {
      expect(
        OwnerParsers.keptFileIds(<String, dynamic>{
          'skippedReferenced': <dynamic>[
            <String, dynamic>{'id': 'm1', 'remainingRefs': 2},
          ],
        }),
        <String>['m1'],
      );
    });

    test('sync state and failures come from the fields the server sends', () {
      expect(
        OwnerParsers.syncOf(<String, dynamic>{
          'turso': <String, dynamic>{
            'memory': <String, dynamic>{'status': 'success'},
          },
        }, 'memory')['status'],
        'success',
      );
      expect(
        OwnerParsers.recentFailures(<String, dynamic>{
          'failuresHistory': <dynamic>[
            <String, dynamic>{'fails': 2},
            <String, dynamic>{'fails': 1},
          ],
        }),
        3,
      );
    });
  });

  test('one quick switch sends only its own setting', () {
    expect(buildQuickNotificationPatch('soundEnabled', false),
        <String, dynamic>{'soundEnabled': false});
  });

  test('errors read like sentences', () {
    expect(ApiException(statusCode: 403, message: 'Not allowed.').toString(),
        'Not allowed.');
    expect('Save failed: ${ApiException(statusCode: 0, message: kNoConnectionMessage)}',
        isNot(contains('ApiException')));
  });

  test('alerts inside the app can be switched off on a phone', () async {
    final NotificationSettingsCache cache = NotificationSettingsCache.instance;
    final PushPayload payload = parsePushData(
      <String, dynamic>{'notificationId': 'n1', 'category': 'events'},
    );
    await cache.update(parseNotificationSettings(
        <String, dynamic>{'inAppEnabled': false, 'pushEnabled': true}));
    expect(cache.shouldPresentOsNotification(payload, isDesktop: false),
        isFalse);
    await cache.update(parseNotificationSettings(
        <String, dynamic>{'inAppEnabled': true, 'pushEnabled': true}));
    expect(
        cache.shouldPresentOsNotification(payload, isDesktop: false), isTrue);
  });

  testWidgets('people who cannot choose the status do not see the field',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    Widget bar(ValueChanged<String>? onStatus) => _host(WikiEditorMetadataBar(
          titleCtrl: TextEditingController(),
          gameVerCtrl: TextEditingController(),
          summaryCtrl: TextEditingController(),
          tagsCtrl: TextEditingController(),
          categories: const <WikiCategoryModel>[],
          selectedCategory: 'Bosses',
          selectedStatus: 'archived',
          onCategoryChanged: (_) {},
          onStatusChanged: onStatus,
        ));
    await tester.pumpWidget(bar(null));
    expect(find.text('Status'), findsNothing);
    await tester.pumpWidget(bar((_) {}));
    expect(find.text('Status'), findsOneWidget);
    expect(find.text('Archived'), findsOneWidget);
  });

  test('server and guild requests are listed together with readable names', () {
    final List<Map<String, dynamic>> rows = GuildAdminParsers.waitingRequests(
      <dynamic>[
        <String, dynamic>{
          'id': 'r1',
          'userId': '100',
          'status': 'pending',
          'createdAt': 5,
          'requester': <String, dynamic>{'username': 'ann', 'ign': null},
        },
      ],
      <dynamic>[
        <String, dynamic>{
          'user_id': '200',
          'status': 'pending',
          'ign_snapshot': 'Ben',
          'requested_at': 9,
        },
        <String, dynamic>{'user_id': '300', 'status': 'approved'},
      ],
    );
    expect(rows.map((Map<String, dynamic> r) => r['name']),
        <String>['ann', 'Ben']);
    expect(GuildAdminParsers.guildRequestUserId('r1'), isNull);
    expect(GuildAdminParsers.guildRequestUserId('${rows[1]['id']}'), '200');
    expect(rows[1]['createdAt'], 9);
    expect(GuildAdminParsers.waitingRequests(null, null), isEmpty);
  });
}
