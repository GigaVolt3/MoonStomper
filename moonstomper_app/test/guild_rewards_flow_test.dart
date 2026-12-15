import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_screen.dart' as home;
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_upload_screen.dart' as upload;
import 'package:moonstomper_app/features/guild_rewards/rewards_upload_queue.dart' as queue;

void main() {
  group('reward reason map parity (R3)', () {
    bool isOwn(Map<String, dynamic> r) => r['mine'] == true;
    final mine = <String, dynamic>{
      'mine': true,
      'name_raw': 'Lin',
      'weekly_activity_table': 1180,
      'flags': <String>[],
    };

    test('wrong tab, duplicate and name-not-found carry fixes', () {
      String codes(Map<String, dynamic> report, List<Map<String, dynamic>> rows) =>
          upload.rewardProblemsFor(report, rows, isOwn).map((p) => p.$1).join('|');
      expect(
        codes({'verification': {'status': 'rejected', 'reasons': ['wrong_week_tab']}}, [mine]),
        contains('wrong tab'),
      );
      expect(
        codes({'verification': {'status': 'rejected', 'reasons': ['duplicate_content']}}, [mine]),
        contains('already submitted'),
      );
      expect(
        codes({'verification': {'status': 'flagged', 'reasons': ['claimed_ign_not_in_screenshot']}}, [mine]),
        contains("couldn't find your name"),
      );
      // Every mapped reason has a non-empty fix.
      for (final fix in upload.rewardReasonFixes.values) {
        expect(fix.$1, isNotEmpty);
        expect(fix.$2, isNotEmpty);
      }
    });

    test('cropped/unreadable own row and missing own row are problems', () {
      final unreadable = upload.rewardProblemsFor(
        {'verification': {'status': 'partial'}},
        [{...mine, 'flags': ['activity_missing']}],
        isOwn,
      );
      expect(unreadable.map((p) => p.$1).join('|'), contains("couldn't read the required details"));
      final missing = upload.rewardProblemsFor(
        {'verification': {'status': 'verified'}},
        const [],
        isOwn,
      );
      expect(missing.map((p) => p.$1).join('|'), contains("couldn't find your game name"));
    });

    test('clean result has no problems', () {
      expect(
        upload.rewardProblemsFor({'verification': {'status': 'verified'}}, [mine], isOwn),
        isEmpty,
      );
    });
  });

  group('points label from activity_kind (G7)', () {
    test('both screens agree', () {
      for (final row in <Map<String, dynamic>>[
        {'activity_kind': 'last_week', 'weekly_activity_table': 5},
        {'activity_kind': 'weekly_current', 'last_week_activity': 5},
        {'last_week_activity': 5},
        {'weekly_activity_table': 5},
      ]) {
        expect(home.pointsLabelForRow(row), upload.pointsLabelForRow(row));
      }
      expect(home.pointsLabelForRow({'activity_kind': 'last_week'}), 'last week');
      expect(upload.pointsLabelForRow({'activity_kind': 'weekly_current'}), 'this week');
    });
  });

  group('pending report persistence (R4/G9)', () {
    test('round-trips a saved report id', () {
      final entry = queue.PendingReport.fromJson(<String, dynamic>{
        'guildId': 'g1',
        'reportId': 'r1',
        'savedAt': 1000,
      });
      expect(entry, isNotNull);
      expect(entry!.guildId, 'g1');
      expect(entry.reportId, 'r1');
      expect(entry.toJson()['savedAt'], 1000);
    });

    test('rejects malformed entries instead of resuming them', () {
      expect(queue.PendingReport.fromJson(null), isNull);
      expect(queue.PendingReport.fromJson(<String, dynamic>{}), isNull);
      expect(queue.PendingReport.fromJson(<String, dynamic>{'guildId': 'g1', 'reportId': ''}), isNull);
      expect(queue.PendingReport.fromJson(<String, dynamic>{'guildId': 'g1', 'reportId': 'r1'}), isNull);
    });
  });

  group('manage players filter chips', () {
    test('only All / Left / Given / Unverified, defaulting to Left', () {
      final src = File(
        'lib/features/guild_rewards/guild_rewards_manage_screen.dart',
      ).readAsStringSync();
      expect(src, contains("String _playerFilter = 'left'"));
      expect(src, contains("('all', 'All', _players.length)"));
      expect(src, contains("('left', 'Left', left)"));
      expect(src, contains("('given', 'Given', given)"));
      expect(src, contains("('unverified', 'Unverified', unverified)"));
      // Left = verified players only (own screenshot + OCR sent directly),
      // who still have a reward to hand out.
      expect(
        src,
        contains(
          'Left = verified players who still have a reward to hand out.',
        ),
      );
      expect(src, contains('_verified(p) &&'));
      // Given = ALL rewards given, not just any given.
      expect(
        src,
        contains(r"mine.every((c) => _givenClaims.contains('${c['status']}'))"),
      );
      expect(src, isNot(contains("'Uploaded', uploadedCount")));
      expect(src, isNot(contains("'Want a reward'")));
      expect(src, isNot(contains("'Not rewarded yet'")));
    });
  });
}
