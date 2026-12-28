import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

void main() {
  test('a 3v3 champion is three names, never an id', () {
    final TournamentModel t = TournamentModel.fromJson(<String, dynamic>{
      'id': 't',
      'title': '3v3',
      'podium': <String, dynamic>{
        '1st':
            '691648784811294812§Wangjiahu§Wangjiahu|520442219774083093§namath§namath|1230717920162615400§Raqa§Raqa',
        '2nd': '537174509166264321§NvN§NvN',
      },
    });
    expect(t.firstPlace, 'Wangjiahu, namath, Raqa');
    expect(t.secondPlace, 'NvN');
  });
}
