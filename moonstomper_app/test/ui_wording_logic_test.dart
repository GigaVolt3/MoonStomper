import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/utils/formatters.dart';
import 'package:moonstomper_app/features/events/events_logic.dart';
import 'package:moonstomper_app/features/events/events_widgets.dart';
import 'package:moonstomper_app/features/guild_rewards/reward_choices.dart';
import 'package:moonstomper_app/features/home/home_logic.dart';
import 'package:moonstomper_app/models/event_model.dart';

EventModel _ev({DateTime? start, String status = 'published'}) => EventModel(
      id: 'e1',
      guildId: 'g1',
      guildName: 'Moonlit',
      title: 'Guild war',
      eventType: 'standard',
      status: status,
      startTime: start,
      myStatus: 'accepted',
      myRole: 'Healer',
    );

Future<void> _pumpCard(WidgetTester tester, EventModel ev,
        {bool canManage = false}) =>
    tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: EventCard(
            ev: ev,
            isHistory: false,
            canManage: canManage,
            onOpenDetails: (_) {},
            onEdit: (_) {},
            onDelete: (_) {},
            onRegister: (_) {},
            onRoster: (_) {},
            onCancelRegistration: (_) {},
          ),
        ),
      ),
    ));

void main() {
  final DateTime now = DateTime(2026, 12, 22, 20);

  test('counts use the right word', () {
    expect(Formatters.count(1, 'player'), '1 player');
    expect(Formatters.count(0, 'match', 'matches'), '0 matches');
  });

  test('assistant text loses raw mentions and split bold marks', () {
    expect(Formatters.tidyAssistantText('<@123> Hello'), 'Hello');
    expect(Formatters.tidyAssistantText('**One\nTwo**'), '**One**\n**Two**');
    expect(Formatters.tidyAssistantText('**One** and **two**'),
        '**One** and **two**');
  });

  test('late joiners keep three hours, closed events are over', () {
    bool over(EventModel e) => isEventOver(e, now);
    expect(over(_ev(start: now.subtract(const Duration(hours: 2)))), isFalse);
    expect(over(_ev(start: now.subtract(const Duration(hours: 4)))), isTrue);
    expect(over(_ev(start: now.add(const Duration(days: 1)))), isFalse);
    expect(over(_ev(status: 'cancelled')), isTrue);
  });

  testWidgets('a past event offers the roster but no sign-up actions',
      (WidgetTester tester) async {
    await _pumpCard(tester,
        _ev(start: DateTime.now().subtract(const Duration(days: 3))));
    expect(find.text('Roster'), findsOneWidget);
    expect(find.text('Edit signup'), findsNothing);
    expect(find.text('Cancel signup'), findsNothing);
  });

  testWidgets('event options show only to managers',
      (WidgetTester tester) async {
    final EventModel ev =
        _ev(start: DateTime.now().add(const Duration(days: 3)));
    await _pumpCard(tester, ev);
    expect(find.byTooltip('Event options'), findsNothing);
    expect(find.text('Cancel signup'), findsOneWidget);
    await _pumpCard(tester, ev, canManage: true);
    await tester.tap(find.byTooltip('Event options'));
    await tester.pumpAndSettle();
    expect(find.text('Edit event'), findsOneWidget);
    expect(find.text('Delete event'), findsOneWidget);
  });

  test('Home counts a score or a fresh screenshot as uploaded', () {
    expect(hasGuildScore(<String, dynamic>{'user_id': '1'}), isFalse);
    expect(hasGuildScore(<String, dynamic>{'weekly_activity_table': 0}), isTrue);
    Map<String, dynamic> report(String status, Duration age) =>
        <String, dynamic>{
          'status': status,
          'created_at': now.subtract(age).millisecondsSinceEpoch,
        };
    expect(isReportWaiting(report('queued', const Duration(days: 1)), now),
        isTrue);
    expect(isReportWaiting(report('queued', const Duration(days: 9)), now),
        isFalse);
    expect(isReportWaiting(report('withdrawn', Duration.zero), now), isFalse);
  });

  test('"choose one" is only said when there is a choice', () {
    Map<String, dynamic> item(String id) => <String, dynamic>{
          'item': <String, dynamic>{'id': id, 'name': id, 'quantity': 1},
        };
    final List<RewardChoice> choices = RewardChoice.build(
      <({Map<String, dynamic> campaign, List<dynamic> items})>[
        (
          campaign: <String, dynamic>{'id': 'a', 'title': 'Weekly'},
          items: <dynamic>[item('1')]
        ),
        (
          campaign: <String, dynamic>{'id': 'b', 'title': 'Weekly'},
          items: <dynamic>[item('2'), item('3')]
        ),
      ],
      const <Map<String, dynamic>>[],
    );
    expect(
      <String>[
        for (int i = 0; i < choices.length; i++) rewardGroupTitle(choices, i)
      ],
      <String>['Weekly', 'Weekly (choose one)', 'Weekly (choose one)'],
    );
  });
}
