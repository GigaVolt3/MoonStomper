import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/models/tournament_model.dart';
import 'dart:io';

void main() {
  group('Tournament admin endpoint contracts', () {
    test('extended host tools map to the web backend routes', () {
      expect(
        ApiEndpoints.tournamentConfirmRoles('evt'),
        '/api/tournament/evt/3v3/confirm-roles',
      );
      expect(
        ApiEndpoints.tournamentGenerateTeams('evt'),
        '/api/tournament/evt/3v3/generate-teams',
      );
      expect(
        ApiEndpoints.tournamentCancelMatch('evt'),
        '/api/tournament/evt/cancel-match',
      );
      expect(
        ApiEndpoints.tournamentReopenMatch('evt'),
        '/api/tournament/evt/reopen-match',
      );
      expect(ApiEndpoints.tournamentEnd('evt'), '/api/tournament/evt/end');
      expect(
        ApiEndpoints.tournamentSkipCooldown('evt'),
        '/api/tournament/evt/skip-cooldown',
      );
      expect(ApiEndpoints.tournamentJudges('evt'), '/api/tournament/evt/judges');
      expect(
        ApiEndpoints.tournamentJudge('evt', '123'),
        '/api/tournament/evt/judges/123',
      );
    });

    test('tournament payload exposes judges, matches and participants for admin dialogs',
        () {
      final TournamentModel model = TournamentModel.fromJson(<String, dynamic>{
        'event': <String, dynamic>{
          'id': 'evt-1',
          'title': '3v3 Arena',
          'tournament_format': '3v3',
          'status': 'active',
        },
        'judges': <dynamic>['111', '222'],
        'matches': <dynamic>[
          <String, dynamic>{
            'id': 'm1',
            'round': 1,
            'players': <dynamic>[
              <String, dynamic>{'key': 'p1', 'ign': 'Wanderer'},
              <String, dynamic>{'key': 'p2', 'ign': 'Nomad'},
            ],
          },
        ],
        'participants': <dynamic>[
          <String, dynamic>{
            'user_id': '111',
            'username': 'healer.one',
            'ign': 'Healer',
          },
        ],
      });

      expect(model.judges, equals(<String>['111', '222']));
      expect(model.matches.single.id, 'm1');
      expect(model.matches.single.players.length, 2);
      expect(model.participants.single.userId, '111');
    });
  });

  group('ORG-1 organizer tools parity', () {
    test('parses 3v3 healer and check-in flags plus action logs', () {
      final TournamentModel model = TournamentModel.fromJson(<String, dynamic>{
        'event': <String, dynamic>{
          'id': 'evt-1',
          'title': '3v3 Arena',
          'tournament_format': '3v3',
          'status': 'active',
        },
        'participants': <dynamic>[
          <String, dynamic>{
            'user_id': '111',
            'username': 'healer.one',
            'ign': 'Healer',
            'is_healer': 1,
            'checked_in': 0,
          },
        ],
        'action_logs': <dynamic>[
          <String, dynamic>{
            'actor_name': 'Mira',
            'action': 'restart',
            'detail': 'Restarted from round 2',
            'created_at': 1,
          },
        ],
      });
      expect(model.participants.single.isHealer, isTrue);
      expect(model.participants.single.checkedIn, isFalse);
      expect(model.actionLogs.single['action'], 'restart');
    });

    test('organizer sheet exposes every action and the audit log', () {
      final String src = File(
        'lib/features/tournaments/organizer_tools_sheet.dart',
      ).readAsStringSync();
      for (final String action in <String>[
        'generate',
        'declare',
        'changeWinner',
        'reopen',
        'noContest',
        'restart',
        'skipCooldown',
        'endTournament',
        'manageJudges',
        'confirmRoles',
      ]) {
        expect(src, contains("'$action'"));
      }
      expect(src, contains('More: Audit log'));
      expect(src, contains('AppButtonVariant.secondary'));
    });

    test('screen keeps restart scope and destructive confirms', () {
      final String src = File(
        'lib/features/tournaments/tournament_screen.dart',
      ).readAsStringSync();
      expect(src, contains('_chooseRestart'));
      expect(src, contains("'all'"));
      expect(src, contains('showDestructiveConfirm('));
      expect(src, contains("'checked_in': checkedIn.contains(p.userId)"));
      expect(src, contains('ThreeVThreeRoleSummary'));
    });

    test('giveaway draw endpoint contract', () {
      expect(
        ApiEndpoints.eventGiveawayDraw('evt'),
        '/api/events/evt/giveaway/draw',
      );
    });
  });
}
