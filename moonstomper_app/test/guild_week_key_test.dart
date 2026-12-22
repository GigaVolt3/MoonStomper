import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_manage_screen.dart';

void main() {
  group('ISO week key (matches backend rewardEngine isoWeekKeyFromYmd)', () {
    final cases = <(DateTime, String)>[
      (DateTime.utc(2026, 1, 1), '2026-W01'),
      (DateTime.utc(2025, 12, 29), '2026-W01'),
      (DateTime.utc(2023, 1, 1), '2022-W52'),
      (DateTime.utc(2024, 12, 30), '2025-W01'),
      (DateTime.utc(2020, 12, 31), '2020-W53'),
      (DateTime.utc(2021, 1, 1), '2020-W53'),
      (DateTime.utc(2026, 12, 22), '2026-W52'),
      (DateTime.utc(2026, 6, 15), '2026-W25'),
    ];
    for (final (date, expected) in cases) {
      test('$date -> $expected', () {
        expect(isoWeekKeyOf(date), expected);
      });
    }

    test('never produces month 0 style invalid keys around Jan 1', () {
      for (var y = 2019; y <= 2031; y++) {
        for (var d = DateTime.utc(y, 1, 1);
            d.isBefore(DateTime.utc(y, 1, 10));
            d = d.add(const Duration(days: 1))) {
          expect(isoWeekKeyOf(d), matches(RegExp(r'^\d{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$')));
        }
      }
    });
  });

  group('bulk give continues after a failure', () {
    test('reports failed names and tries the rest', () async {
      final tried = <String>[];
      final failed = await giveClaimsToPlayers(
        claims: <Map<String, dynamic>>[
          {'id': '1', 'ign_registered': 'Anna'},
          {'id': '2', 'ign_registered': 'Ben'},
          {'id': '3', 'ign_registered': 'Cara'},
        ],
        give: (c) async {
          tried.add('${c['ign_registered']}');
          if (c['id'] == '2') throw Exception('no');
        },
        nameOf: (c) => '${c['ign_registered']}',
      );
      expect(tried, <String>['Anna', 'Ben', 'Cara']);
      expect(failed, <String>['Ben']);
    });
  });
}
