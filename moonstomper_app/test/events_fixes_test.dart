import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/events/event_admin_parsers.dart';
import 'package:moonstomper_app/features/events/event_editor_dialog.dart';
import 'package:moonstomper_app/features/events/events_logic.dart';
import 'package:moonstomper_app/features/events/events_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_bracket_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_header_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_logic.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

void main() {
  test('an event time is sent with its zone, so the server keeps the hour', () {
    final DateTime picked = DateTime(2026, 12, 31, 18, 30);
    final String sent = eventTimeForServer(picked);
    expect(sent, endsWith('Z'));
    expect(DateTime.parse(sent).toLocal(), picked);
  });

  group('event details IGN gate (item 1-2)', () {
    test('failed fetch (null) does not block details', () {
      expect(ignGateBlocks(null), isFalse);
    });

    test('successful fetch with no name still gates', () {
      expect(ignGateBlocks(''), isTrue);
      expect(ignGateBlocks('   '), isTrue);
      expect(ignGateBlocks('Lin'), isFalse);
    });

    test('inline required-field validation picks first missing field', () {
      const fields = <EventCustomFieldModel>[
        EventCustomFieldModel(id: 'f1', label: 'Weapon', required: true),
        EventCustomFieldModel(id: 'f2', label: 'Note', required: true),
        EventCustomFieldModel(id: 'f3', label: 'Extra', required: false),
      ];
      expect(
        missingRequiredFieldLabel(fields, {'f1': 'Sword', 'f2': ' '}),
        'Note',
      );
      expect(
        missingRequiredFieldLabel(fields, {'f1': 'Sword', 'f2': 'hi'}),
        isNull,
      );
    });
  });

  group('editor roles payload (item 6)', () {
    test('empty role list is sent as an empty list', () {
      expect(
        rolesPayloadFor(const <Map<String, dynamic>>[]),
        {'roles': <Map<String, dynamic>>[]},
      );
      expect(shouldSyncRoles('e1', true), isTrue);
      expect(shouldSyncRoles('e1', false), isFalse);
      expect(shouldSyncRoles('', true), isFalse);
    });
  });

  group('admin template validation (item 5)', () {
    test('blank name is invalid inline, real name is valid', () {
      expect(EventAdminParsers.templateNameError('  '),
          'Template name is required.');
      expect(EventAdminParsers.templateNameError('Raid night'), isNull);
    });
  });

  group('tournament header fallbacks (item 9)', () {
    test('missing reward/leader show Not set, never invented values', () {
      expect(tournamentFieldOrNotSet(null), 'Not set');
      expect(tournamentFieldOrNotSet('  '), 'Not set');
      expect(tournamentFieldOrNotSet('Gold Crown'), 'Gold Crown');
    });

    testWidgets('hero shows Not set and players, sentence-case labels',
        (tester) async {
      const tourney = TournamentModel(
        eventId: 't1',
        title: 'Weekly Cup',
        format: '3v3',
        status: 'published',
        participants: <TournamentParticipantModel>[
          TournamentParticipantModel(
            userId: '1',
            username: 'a',
            ign: 'Alpha',
            display: 'Alpha',
            uid: '1000000001',
            status: 'accepted',
          ),
        ],
      );
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
                child: TournamentHeroHeader(tourney: tourney)),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Not set'), findsNWidgets(2));
      expect(find.textContaining('50,000'), findsNothing);
      expect(find.textContaining('Guild Master'), findsNothing);
      expect(find.text('1 player'), findsOneWidget);
      expect(find.text('Reward'), findsOneWidget);
      expect(find.text('Leader / host'), findsOneWidget);
      expect(find.text('REWARD'), findsNothing);
    });
  });

  group('event card banner (item 4)', () {
    testWidgets('no bannerUrl shows no image box', (tester) async {
      const ev = EventModel(
        id: 'e1',
        guildId: 'g1',
        guildName: 'Guild One',
        title: 'Raid Night',
        eventType: 'standard',
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: EventCard(
              ev: ev,
              isHistory: false,
              canManage: false,
              onOpenDetails: (_) {},
              onEdit: (_) {},
              onDelete: (_) {},
              onRegister: (_) {},
              onRoster: (_) {},
              onCancelRegistration: (_) {},
            ),
          ),
        ),
      );
      expect(find.byType(Image), findsNothing);
      expect(find.text('Raid Night'), findsOneWidget);
    });
  });

  group('bracket winner confirmation (item 8)', () {
    testWidgets('tapping a player asks first and names the winner',
        (tester) async {
      String? declaredKey;
      const tourney = TournamentModel(
        eventId: 't1',
        title: 'Weekly Cup',
        format: '1v1',
        status: 'in_progress',
        maxLives: 1,
        matches: <TournamentMatchModel>[
          TournamentMatchModel(
            id: 'm1',
            round: 1,
            status: 'pending',
            players: <TournamentPlayerModel>[
              TournamentPlayerModel(key: 'k1', userId: '1', ign: 'Alpha'),
              TournamentPlayerModel(key: 'k2', userId: '2', ign: 'Beta'),
            ],
          ),
        ],
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: TournamentMatchCard(
                match: tourney.matches.single,
                tourney: tourney,
                canDeclare: true,
                onDeclareWinner: (_, __, key) => declaredKey = key,
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Alpha').last);
      await tester.pumpAndSettle();
      expect(find.textContaining('Alpha'), findsWidgets);
      expect(
        find.text('Mark Alpha as the winner of this match?'),
        findsOneWidget,
      );
      expect(declaredKey, isNull);
      await tester.tap(find.text('Declare winner'));
      await tester.pumpAndSettle();
      expect(declaredKey, 'k1');
    });
  });
}
