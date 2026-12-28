import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_rewards/reward_week.dart';

void main() {
  final DateTime now = DateTime.utc(2026, 12, 28, 10);

  test('writes a week as dates', () {
    expect(weekRangeText('2026-W50', now), '7–13 Dec');
    expect(weekRangeText('2026-W53', now), '28 Dec – 3 Jan');
    expect(weekRangeText('2025-W10', now), '3–9 Mar 2025');
    expect(weekRangeText('soon', now), 'soon');
  });

  test('names this week and last week, also over New Year', () {
    expect(weekText('2026-W52', '2026-W52', now), 'This week (21–27 Dec)');
    expect(weekText('2026-W51', '2026-W52', now), 'Last week (14–20 Dec)');
    expect(weekText('2026-W50', '2026-W52', now), '7–13 Dec');
    expect(
        weekText('2026-W53', '2027-W01', now), 'Last week (28 Dec – 3 Jan)');
  });

  test('never takes an old score or reward for this week', () {
    final Map<String, dynamic> status = <String, dynamic>{
      'current_week': '2026-W52',
      'current': null,
      'weekly': {'week_key': '2026-W51', 'last_week_activity': 6455},
      'reports': [
        {'week_key': '2026-W50', 'status': 'accepted'}
      ],
    };
    expect(rowForWeek(status, '2026-W52'), isNull);
    expect(rowForWeek(status, '2026-W51')?['last_week_activity'], 6455);
    expect(earlierRow(status)?['week_key'], '2026-W51');
    expect(uploadedThisWeek(status), isFalse);
    (status['reports'] as List)
        .insert(0, {'week_key': '2026-W52', 'status': 'flagged'});
    expect(uploadedThisWeek(status), isTrue);
    (status['reports'] as List).first['status'] = 'awaiting_confirm';
    expect(uploadedThisWeek(status), isFalse);
    expect(
        hasOpenRoundClaim([
          {'status': 'received', 'round_open': false}
        ]),
        isFalse);
    expect(
        hasOpenRoundClaim([
          {'status': 'applied', 'round_open': true}
        ]),
        isTrue);
  });

  test('says when nobody can get a reward', () {
    Map<String, dynamic> round(bool saved, bool open, int reports) =>
        <String, dynamic>{
          'title': 'Repeating rewards',
          'week_key': '2026-W51',
          'points': {'saved': saved, 'upload_open': open, 'reports': reports},
        };
    expect(roundInfo(round(true, false, 1), {'last_week_activity': 1}).note, '');
    expect(roundInfo(round(true, false, 1), null).note,
        contains('You have no saved points'));
    expect(roundInfo(round(false, true, 0), null).canPick, isTrue);
    expect(roundInfo(round(false, false, 2), null).note,
        contains('A leader still has to check'));
    final empty = roundInfo(round(false, false, 0), null);
    expect(empty.canPick, isFalse);
    expect(empty.note, contains('14–20 Dec'));
    expect(leaderRoundNote(round(false, false, 0)),
        contains('nobody can get these rewards'));
    expect(leaderRoundNote(round(false, false, 1)),
        contains('1 screenshot for 14–20 Dec still needs your check'));
    // An older server sends no state: nothing is blocked or claimed.
    expect(roundInfo({'week_key': '2026-W51'}, null), (canPick: true, note: ''));
  });

  test('a round is named by its dates', () {
    expect(roundTitle({'title': 'Repeating rewards', 'week_key': '2026-W51'}),
        'Rewards for 14–20 Dec');
    expect(roundTitle({'title': 'New Year', 'week_key': '2026-W51'}),
        'New Year for 14–20 Dec');
    expect(roundTitle({'title': 'New Year'}), 'New Year');
  });
}
