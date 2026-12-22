import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_rewards/reward_choices.dart';

Map<String, dynamic> _item(String id, {int quantity = 3}) => <String, dynamic>{
      'item': <String, dynamic>{'id': id, 'name': 'Reward $id', 'quantity': quantity},
      'counts': <String, dynamic>{'reserved': 1, 'received': 1},
    };

List<RewardChoice> _choices(List<Map<String, dynamic>> claims) =>
    RewardChoice.build(
      <({Map<String, dynamic> campaign, List<dynamic> items})>[
        (
          campaign: <String, dynamic>{'id': 'many', 'allow_multiple_rewards': true},
          items: <dynamic>[_item('a'), _item('b')],
        ),
        (
          campaign: <String, dynamic>{'id': 'one'},
          items: <dynamic>[_item('c'), _item('d', quantity: 1)],
        ),
      ],
      claims,
    );

Map<String, dynamic> _claim(String item, String status) => <String, dynamic>{
      'id': 'claim-$item',
      'reward_item_id': item,
      'status': status,
    };

void main() {
  RewardChoice pick(RewardSelection s, String id) =>
      s.choices.firstWhere((RewardChoice c) => c.itemId == id);

  test('several rewards from several campaigns save together', () async {
    final RewardSelection s = RewardSelection(_choices(const []));
    for (final String id in <String>['a', 'b', 'c']) {
      s.toggle(pick(s, id));
    }
    expect(s.changes, 3);
    final List<String> sent = <String>[];
    final List<String> failed = await s.save(
      withdraw: (RewardChoice c) async => sent.add('-${c.itemId}'),
      claim: (RewardChoice c) async => sent.add('+${c.itemId}'),
      describe: (Object e) => '$e',
    );
    expect(failed, isEmpty);
    expect(sent, <String>['+a', '+b', '+c']);
  });

  test('a one-reward campaign moves the tick and withdraws first', () async {
    final RewardSelection s =
        RewardSelection(_choices(<Map<String, dynamic>>[_claim('c', 'applied')]));
    s.toggle(pick(s, 'd'));
    expect(s.isPicked(pick(s, 'c')), isFalse);
    final List<String> sent = <String>[];
    await s.save(
      withdraw: (RewardChoice c) async => sent.add('-${c.itemId}'),
      claim: (RewardChoice c) async => sent.add('+${c.itemId}'),
      describe: (Object e) => '$e',
    );
    expect(sent, <String>['-c', '+d']);
  });

  test('a reward that was handed out cannot change or be swapped', () {
    final RewardSelection s = RewardSelection(
        _choices(<Map<String, dynamic>>[_claim('c', 'distributed')]));
    s.toggle(pick(s, 'c'));
    s.toggle(pick(s, 'd'));
    expect(s.isPicked(pick(s, 'c')), isTrue);
    expect(s.isPicked(pick(s, 'd')), isFalse);
    expect(s.changes, 0);
  });

  test('one failure does not stop the rest and is named', () async {
    final RewardSelection s = RewardSelection(_choices(const []));
    s.toggle(pick(s, 'a'));
    s.toggle(pick(s, 'b'));
    final List<String> sent = <String>[];
    final List<String> failed = await s.save(
      withdraw: (_) async {},
      claim: (RewardChoice c) async {
        if (c.itemId == 'a') throw 'week closed';
        sent.add(c.itemId);
      },
      describe: (Object e) => '$e',
    );
    expect(failed, <String>['Reward a: week closed']);
    expect(sent, <String>['b']);
  });

  test('unsaved ticks survive a refresh', () {
    final RewardSelection before = RewardSelection(_choices(const []));
    before.toggle(pick(before, 'a'));
    final RewardSelection after = RewardSelection(_choices(const []))
      ..restore(before);
    expect(after.toClaim.single.itemId, 'a');
  });

  test('released claims leave the reward free to tick; stock never negative',
      () {
    final RewardSelection s = RewardSelection(
        _choices(<Map<String, dynamic>>[_claim('a', 'released')]));
    expect(s.isPicked(pick(s, 'a')), isFalse);
    expect(pick(s, 'a').left, 1);
    expect(pick(s, 'd').left, 0);
  });
}
