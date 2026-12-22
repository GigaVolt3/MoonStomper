import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_screen.dart'
    as home;
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_manage_screen.dart'
    as manage;
import 'package:moonstomper_app/features/guild_rewards/reward_choices.dart';

Map<String, dynamic> _entry(String id, String? status) => <String, dynamic>{
      'item': <String, dynamic>{
        'id': id,
        'name': 'Reward $id',
        'quantity': 2,
        if (status != null) 'status': status,
      },
      'counts': <String, dynamic>{},
    };

void main() {
  group('reward choices hide non-active items', () {
    test('paused and draft items are excluded, active kept', () {
      final choices = RewardChoice.build(
        <({Map<String, dynamic> campaign, List<dynamic> items})>[
          (
            campaign: <String, dynamic>{
              'id': 'c1',
              'status': 'open',
              'allow_multiple_rewards': true,
            },
            items: <dynamic>[
              _entry('a', 'active'),
              _entry('b', 'paused'),
              _entry('c', 'draft'),
            ],
          ),
        ],
        const <Map<String, dynamic>>[],
      );
      expect(choices.map((c) => c.itemId), <String>['a']);
    });
  });

  group('points field aliasing matches the server', () {
    final criteria = <String, dynamic>{
      'logic': 'AND',
      'conditions': <dynamic>[
        <String, dynamic>{
          'field': 'last_week_activity',
          'op': '>=',
          'value': 5000,
        },
      ],
    };
    final item = <String, dynamic>{'criteria': criteria};

    test('weekly_activity_table counts for last_week_activity', () {
      final row = <String, dynamic>{'weekly_activity_table': 6100};
      expect(home.evaluateLocalCriteria(criteria, row), isTrue);
      final short = <String, dynamic>{'weekly_activity_table': 4155};
      expect(home.evaluateLocalCriteria(criteria, short), isFalse);
      expect(home.needMoreText(item, short), contains('845'));
    });

    test('last_week_activity counts for weekly_activity_table', () {
      final criteria2 = <String, dynamic>{
        'logic': 'AND',
        'conditions': <dynamic>[
          <String, dynamic>{
            'field': 'weekly_activity_table',
            'op': '>=',
            'value': 5000,
          },
        ],
      };
      final row = <String, dynamic>{'last_week_activity': 6100};
      expect(home.evaluateLocalCriteria(criteria2, row), isTrue);
    });
  });

  group('manage claim labels', () {
    test('applied claim needing leader confirmation is visible', () {
      expect(
        manage.claimLabelFor('applied', <String, dynamic>{
          'eligibility_snapshot': <String, dynamic>{
            'requires_leader_confirmation': true,
          },
        }),
        'Needs leader check',
      );
      expect(
        manage.claimLabelFor('applied', <String, dynamic>{
          'eligibility_snapshot': <String, dynamic>{},
        }),
        'Registered',
      );
      expect(manage.claimLabelFor('reserved'), 'Qualifies');
    });
  });

  group('failed ticks survive a reload', () {
    test('restore re-ticks a claim that failed to save', () {
      List<RewardChoice> buildChoices() => RewardChoice.build(
            <({Map<String, dynamic> campaign, List<dynamic> items})>[
              (
                campaign: <String, dynamic>{
                  'id': 'c1',
                  'status': 'open',
                  'allow_multiple_rewards': true,
                },
                items: <dynamic>[_entry('a', 'active'), _entry('b', 'active')],
              ),
            ],
            const <Map<String, dynamic>>[],
          );
      final before = RewardSelection(buildChoices());
      before.toggle(before.choices.firstWhere((c) => c.itemId == 'a'));
      before.toggle(before.choices.firstWhere((c) => c.itemId == 'b'));
      final after = RewardSelection(buildChoices())..restore(before);
      expect(after.toClaim.map((c) => c.itemId), containsAll(<String>['a', 'b']));
    });
  });
}
