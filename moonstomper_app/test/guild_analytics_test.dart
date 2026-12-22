import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_overview_tabs.dart';

void main() {
  testWidgets('analytics with no API data shows No data yet, no invented numbers',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: GuildAdminAnalyticsTab(
          analytics: null,
          overview: null,
          commandLogsCount: 0,
        ),
      ),
    );
    expect(find.text('No data yet'), findsWidgets);
    expect(find.text('42'), findsNothing);
    expect(find.text('168 hrs'), findsNothing);
    expect(find.text('8'), findsNothing);
  });

  testWidgets('analytics shows real API values when present', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: GuildAdminAnalyticsTab(
          analytics: <String, dynamic>{
            'totalCommands': 12,
            'activeUsers': 3,
            'eventsCount': 2,
            'uptimeHours': 5,
            'topCommands': <dynamic>[
              <String, dynamic>{'name': '/ping', 'count': 10},
              <String, dynamic>{'name': '/event', 'count': 5},
            ],
          },
          overview: null,
          commandLogsCount: 0,
        ),
      ),
    );
    expect(find.text('12'), findsOneWidget);
    expect(find.text('/ping'), findsOneWidget);
    expect(find.text('No data yet'), findsNothing);
  });
}
