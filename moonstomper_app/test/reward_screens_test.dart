import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_manage_screen.dart';
import 'package:moonstomper_app/features/guild_rewards/guild_rewards_screen.dart';
import 'package:moonstomper_app/features/guilds/guild_roster_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/state/guild_controller.dart';

// The state of a real guild at the end of a week in which nobody uploaded:
// the newest saved points are two weeks old and the open rewards are judged on
// the week in between.
const String _g = '/api/guilds/g1';
const Map<String, dynamic> _oldRow = <String, dynamic>{
  'week_key': '2026-W50',
  'user_id': 'u1',
  'last_week_activity': 6455,
};

Map<String, dynamic> _round(String id, {required int reports}) =>
    <String, dynamic>{
      'id': id,
      'title': 'Repeating rewards',
      'week_key': '2026-W51',
      'status': 'open',
      'allow_multiple_rewards': true,
      'points': <String, dynamic>{
        'week_key': '2026-W51',
        'saved': false,
        'upload_open': false,
        'reports': reports,
      },
    };

Map<String, dynamic> _items(String name) => <String, dynamic>{
      'items': <dynamic>[
        <String, dynamic>{
          'item': <String, dynamic>{
            'id': 'i-$name',
            'name': name,
            'quantity': 5,
            'status': 'active',
            'criteria': <String, dynamic>{
              'conditions': <dynamic>[
                <String, dynamic>{
                  'field': 'last_week_activity',
                  'op': '>=',
                  'value': 3500,
                },
              ],
            },
          },
          'counts': <String, dynamic>{},
        },
      ],
      'claims': <dynamic>[],
    };

List<String> _serve({required bool leader, int reports = 0}) {
  final List<String> asked = <String>[];
  ApiClient.instance.useHttpClientForTesting(MockClient((r) async {
    final String path = r.url.path;
    final Map<String, String> q = r.url.queryParameters;
    asked.add(r.url.query.isEmpty ? path : '$path?${r.url.query}');
    final Object body = switch (path) {
      '/api/guild-rewards/my-guilds' => <String, dynamic>{
          'resolvedMainGuildId': 'g1',
          'guilds': <dynamic>[
            <String, dynamic>{
              'id': 'g1',
              'name': 'MoonStep',
              'approved': true,
              'joined': true,
              'leader': leader,
            },
          ],
        },
      '/api/guild-rewards/nameplate' => <String, dynamic>{
          'hasNameplate': true,
          'nameplate': <String, dynamic>{'ign': 'Volt-Z', 'uid': '1'},
        },
      '$_g/activity/my-status' => <String, dynamic>{
          'current_week': '2026-W52',
          'current': null,
          'weekly': _oldRow,
          'saved_weeks': <dynamic>[_oldRow],
          'reports': <dynamic>[
            <String, dynamic>{'week_key': '2026-W50', 'status': 'accepted'},
          ],
          'claims': <dynamic>[
            <String, dynamic>{
              'id': 'c0',
              'reward_item_id': 'gone',
              'status': 'received',
              'round_open': false,
            },
          ],
        },
      '$_g/rewards/campaigns' => <String, dynamic>{
          'campaigns': q['status'] == 'open'
              ? <dynamic>[
                  _round('a', reports: reports),
                  _round('b', reports: reports),
                ]
              : <dynamic>[],
        },
      '$_g/rewards/campaigns/a' => _items('Profile Screen'),
      '$_g/rewards/campaigns/b' => _items('Idle pose'),
      '$_g/activity/weeks' => <String, dynamic>{
          'current_week': '2026-W52',
          'weeks': <dynamic>[
            <String, dynamic>{
              'week_key': '2026-W50',
              'players': 5,
              'locked': true,
            },
          ],
        },
      '/api/public/guilds/g1/roster' => <String, dynamic>{
          'guild_name': 'MoonStep',
          'week_key': q['week'] ?? '2026-W52',
          'current_week': '2026-W52',
          'latest_week': '2026-W50',
          'available_weeks': <dynamic>['2026-W50'],
          'members': q['week'] == '2026-W50'
              ? <dynamic>[
                  <String, dynamic>{'ign': 'Msid', 'last_week_activity': 6585},
                ]
              : <dynamic>[],
        },
      _ => <String, dynamic>{},
    };
    return http.Response.bytes(utf8.encode(jsonEncode(body)), 200,
        headers: const <String, String>{'content-type': 'application/json'});
  }));
  return asked;
}

Future<void> _show(WidgetTester tester, Widget screen) async {
  tester.view.physicalSize = const Size(420, 2600);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.darkTheme,
    home: Scaffold(body: screen),
  ));
  for (int i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

void main() {
  testWidgets('member: old points are not this week\'s, each reward shows once',
      (tester) async {
    _serve(leader: false);
    await _show(tester, const GuildRewardsScreen());
    expect(tester.takeException(), isNull);
    expect(find.textContaining('This week (21–27 Dec'), findsOneWidget);
    expect(find.text('No screenshot yet'), findsOneWidget);
    expect(find.textContaining('Last saved: 6,455 for 7–13 Dec'),
        findsOneWidget);
    expect(find.text('Profile Screen'), findsOneWidget);
    expect(find.text('Idle pose'), findsOneWidget);
    expect(find.textContaining('Rewards for 14–20 Dec'), findsOneWidget);
    expect(find.textContaining('Nobody uploaded points for 14–20 Dec'),
        findsOneWidget);
    // Nobody can win these, so they cannot be ticked.
    for (final CheckboxListTile box in tester
        .widgetList<CheckboxListTile>(find.byType(CheckboxListTile))) {
      expect(box.onChanged, isNull);
    }
  });

  testWidgets('member: can tick while a leader still has screenshots to check',
      (tester) async {
    _serve(leader: false, reports: 1);
    await _show(tester, const GuildRewardsScreen());
    expect(find.textContaining('A leader still has to check'), findsOneWidget);
    await tester.tap(find.text('Profile Screen'));
    await tester.pump();
    expect(
        tester
            .widgetList<CheckboxListTile>(find.byType(CheckboxListTile))
            .where((b) => b.value == true),
        hasLength(1));
  });

  testWidgets('roster: opens on this week and offers the newest saved one',
      (tester) async {
    final List<String> asked = _serve(leader: false);
    await _show(tester, const GuildRosterScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('No screenshots for these dates'), findsOneWidget);
    await tester.tap(find.textContaining('Show 7–13 Dec'));
    for (int i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(asked.last, endsWith('/roster?week=2026-W50'));
    expect(find.text('Msid'), findsOneWidget);
  });

  testWidgets('leader: sees which dates the rewards are for and what is missing',
      (tester) async {
    _serve(leader: true);
    const GuildModel guild = GuildModel(id: 'g1', name: 'MoonStep');
    GuildController.instance
        .setGuildsForTesting(const <GuildModel>[guild], currentGuild: guild);
    await _show(
        tester, const GuildRewardsManageScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Open rewards'), findsOneWidget);
    expect(find.text('Rewards for 14–20 Dec'), findsOneWidget);
    expect(find.textContaining('nobody can get these rewards'), findsOneWidget);
    expect(find.text('Close week'), findsNothing);
    await tester.tap(find.text('All players'));
    for (int i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.textContaining('14–20 Dec'), findsWidgets);
    expect(find.textContaining('2026-W'), findsNothing);
  });
}
