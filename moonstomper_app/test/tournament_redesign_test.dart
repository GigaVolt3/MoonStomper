import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/tournaments/tournament_bracket_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_directory_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_header_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_logic.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

TournamentParticipantModel _participant(
  String id, {
  String status = 'accepted',
  int wins = 0,
  int losses = 0,
  int placement = 0,
}) {
  return TournamentParticipantModel(
    userId: id,
    username: 'user_$id',
    ign: 'Fighter $id',
    display: 'Fighter $id',
    uid: '100000000$id',
    status: status,
    wins: wins,
    losses: losses,
    finalPlacement: placement,
  );
}

TournamentModel _tourney({
  List<TournamentParticipantModel>? participants,
  List<TournamentMatchModel>? matches,
  String status = 'active',
}) {
  return TournamentModel(
    eventId: 'evt-1',
    title: 'Weekly 3v3 Cup',
    format: '3v3',
    status: status,
    maxLives: 2,
    participants: participants ??
        <TournamentParticipantModel>[
          _participant('1', wins: 2),
          _participant('2', wins: 1, losses: 1),
          _participant('3', status: 'declined'),
          _participant('4', status: 'waitlist'),
        ],
    matches: matches ??
        <TournamentMatchModel>[
          TournamentMatchModel(
            id: 'm1',
            round: 1,
            status: 'completed',
            players: <TournamentPlayerModel>[
              TournamentPlayerModel(key: '1', userId: '1', ign: 'Fighter 1'),
              TournamentPlayerModel(key: '2', userId: '2', ign: 'Fighter 2'),
            ],
            winner: TournamentPlayerModel(
                key: '1', userId: '1', ign: 'Fighter 1'),
          ),
        ],
  );
}

void main() {
  group('TOUR-3 standings logic', () {
    test('keeps unavailable people out of the ranking and explains why', () {
      final TournamentModel tourney = _tourney();
      final List<TournamentParticipantModel> ranked =
          rankedParticipantsFor(tourney);
      final List<TournamentParticipantModel> unavailable =
          unavailableParticipantsFor(tourney);

      expect(ranked.map((p) => p.userId), <String>['1', '2']);
      expect(unavailable.map((p) => p.userId), <String>['3', '4']);
      expect(unavailableReasonFor('declined'),
          'Declined the invitation');
      expect(unavailableReasonFor('waitlist'), 'Waiting for a free spot');
    });

    test('computes furthest round and match history from the bracket', () {
      final TournamentModel tourney = _tourney(
        matches: <TournamentMatchModel>[
          TournamentMatchModel(
            id: 'm1',
            round: 1,
            status: 'completed',
            players: <TournamentPlayerModel>[
              TournamentPlayerModel(key: '1', userId: '1', ign: 'Fighter 1'),
              TournamentPlayerModel(key: '2', userId: '2', ign: 'Fighter 2'),
            ],
            winner: TournamentPlayerModel(
                key: '1', userId: '1', ign: 'Fighter 1'),
          ),
          TournamentMatchModel(
            id: 'm2',
            round: 2,
            status: 'completed',
            players: <TournamentPlayerModel>[
              TournamentPlayerModel(key: '1', userId: '1', ign: 'Fighter 1'),
              TournamentPlayerModel(key: '3', userId: '3', ign: 'Fighter 3'),
            ],
            winner: TournamentPlayerModel(
                key: '1', userId: '1', ign: 'Fighter 1'),
          ),
        ],
      );
      final TournamentParticipantModel first = tourney.participants.first;

      expect(furthestRoundFor(tourney, first), 2);
      expect(matchesForParticipant(tourney, first), hasLength(2));
      expect(roundLabelFor(tourney, 2), 'Grand Final');
      expect(roundLabelFor(tourney, 1), 'Semi-final');
      expect(winPercentFor(first), 100);
    });

    test('completed filter is the championship archive', () {
      final List<TournamentModel> all = <TournamentModel>[
        _tourney(),
        _tourney(status: 'completed'),
      ];
      final List<TournamentModel> done = filteredTournamentsFor(
        availableTournaments: all,
        directoryFilter: 'completed',
        query: '',
      );
      expect(done, hasLength(1));
      expect(done.single.status, 'completed');
    });
  });

  group('TOUR-3 model parity', () {
    test('parses cooldown breaks and check-in times', () {
      final TournamentMatchModel match = TournamentMatchModel.fromJson(
        <String, dynamic>{
          'id': 'm1',
          'round': 2,
          'status': 'in_progress',
          'cooldown_until': 1999,
        },
      );
      expect(match.cooldownUntil, 1999);

      final TournamentParticipantModel p =
          TournamentParticipantModel.fromJson(<String, dynamic>{
        'user_id': '9',
        'username': 'wanderer',
        'ign': 'Wanderer',
        'check_in_time': 12345,
        'status': 'absent',
      });
      expect(p.checkInTime, 12345);
      expect(isParticipantUnavailable(p), isTrue);
    });
  });

  group('TOUR-3 widgets', () {
    testWidgets('tabs are Bracket map, Rounds, Players, Standings and Rules',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: DefaultTabController(
          length: 5,
          child: Scaffold(
            body: Builder(
              builder: (BuildContext ctx) => TournamentTabsBar(
                controller: DefaultTabController.of(ctx),
                onTabChanged: () {},
              ),
            ),
          ),
        ),
      ));
      expect(find.text('Bracket map'), findsOneWidget);
      expect(find.text('Rounds'), findsOneWidget);
      expect(find.text('Players'), findsOneWidget);
      expect(find.text('Standings'), findsOneWidget);
      expect(find.text('Rules'), findsOneWidget);
      expect(find.text('Championship Archive'), findsNothing);
    });

    testWidgets('directory lists tournaments with View bracket and Copy link',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: TournamentDirectoryView(
            availableTournaments: <TournamentModel>[_tourney(status: 'published')],
            directoryFilter: 'all',
            searchController: TextEditingController(),
            onFilterSelected: (_) {},
            onSearchChanged: () {},
            onSwitch: (_) {},
            onRefresh: () async {},
          ),
        ),
      ));
      expect(find.textContaining('Weekly 3v3 Cup'), findsWidgets);
      expect(find.text('Register'), findsOneWidget);
      expect(find.text('View bracket'), findsOneWidget);
      expect(find.byTooltip('Copy link'), findsOneWidget);
      expect(find.textContaining('Open and upcoming'), findsOneWidget);
    });

    testWidgets('rules view explains tie-breaks',
        (WidgetTester tester) async {
      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(child: TournamentRulesView()),
        ),
      ));
      expect(find.text('How this tournament works'), findsOneWidget);
      expect(find.text('Tie-break order'), findsOneWidget);
      expect(find.text('3v3 role rule'), findsOneWidget);
    });

    testWidgets('standings offer Why and History and keep Unavailable apart',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: TournamentStandingsView(tourney: _tourney()),
          ),
        ),
      ));
      expect(find.text('Scoreboard'), findsOneWidget);
      expect(find.text('Unavailable'), findsOneWidget);
      expect(find.text('Why'), findsNWidgets(2));
      expect(find.text('History'), findsNWidgets(2));
    });

    testWidgets('players view lists participants without standings',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: TournamentPlayersView(tourney: _tourney()),
          ),
        ),
      ));
      expect(find.textContaining('Players ('), findsOneWidget);
      expect(find.text('Why'), findsNothing);
    });

    testWidgets('bracket map exposes zoom and trace controls',
        (WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: SizedBox(
              height: 900,
              child: TournamentBracketView(
                tourney: _tourney(),
                canDeclare: false,
                onDeclareWinner: (_, __, ___) {},
              ),
            ),
          ),
        ),
      ));
      expect(find.text('Smaller'), findsOneWidget);
      expect(find.text('Larger'), findsOneWidget);
      expect(find.text('Fit'), findsOneWidget);
      expect(find.text('Reset'), findsOneWidget);
      expect(find.text('Trace path'), findsOneWidget);
    });
  });
}
