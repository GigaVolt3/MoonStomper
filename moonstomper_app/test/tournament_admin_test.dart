import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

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
}
