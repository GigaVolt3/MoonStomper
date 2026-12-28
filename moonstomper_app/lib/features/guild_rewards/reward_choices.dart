import 'reward_week.dart';

/// One reward on the weekly list, with the player's own claim on it.
class RewardChoice {
  final String campaignId;
  final String campaignTitle;
  final bool multiple;
  final Map<String, dynamic> campaign;
  final Map<String, dynamic> item;
  final int left;
  final Map<String, dynamic>? claim;

  const RewardChoice({
    required this.campaignId,
    required this.campaignTitle,
    required this.multiple,
    required this.campaign,
    required this.item,
    required this.left,
    this.claim,
  });

  String get itemId => '${item['id']}';
  String get name => '${item['name'] ?? 'Reward'}';
  int get quantity => (item['quantity'] as num?)?.toInt() ?? 0;
  String get status => '${claim?['status'] ?? ''}';

  /// Already handed out: the choice can no longer change.
  bool get locked => claim != null && !_withdrawable.contains(status);

  static const Set<String> _withdrawable = <String>{
    'applied',
    'not_eligible',
    'waitlisted',
    'reserved',
    'pending_confirmation',
  };
  static const Set<String> _gone = <String>{
    'released',
    'expired',
    'disqualified',
    'withdrawn',
  };

  /// Builds the list from the campaign details and the player's claims.
  static List<RewardChoice> build(
    List<({Map<String, dynamic> campaign, List<dynamic> items})> campaigns,
    List<Map<String, dynamic>> claims,
  ) {
    final Map<String, Map<String, dynamic>> byItem =
        <String, Map<String, dynamic>>{
      for (final Map<String, dynamic> c in claims)
        if (!_gone.contains('${c['status']}')) '${c['reward_item_id']}': c,
    };
    return <RewardChoice>[
      for (final entry in campaigns)
        for (final Map<dynamic, dynamic> raw
            in entry.items.whereType<Map<dynamic, dynamic>>())
          // Paused/draft items are not tickable; the server sends a status
          // on every item (missing status is treated as active for legacy
          // payloads).
          if (_itemStatus(raw) == null || _itemStatus(raw) == 'active')
            _one(entry.campaign, raw, byItem),
    ];
  }

  static String? _itemStatus(Map<dynamic, dynamic> raw) {
    final dynamic item = raw['item'] is Map ? raw['item'] : raw;
    final dynamic status = item is Map ? item['status'] : null;
    return status == null ? null : '$status';
  }

  static RewardChoice _one(Map<String, dynamic> campaign,
      Map<dynamic, dynamic> raw, Map<String, Map<String, dynamic>> claims) {
    final Map<String, dynamic> item =
        Map<String, dynamic>.from(raw['item'] is Map ? raw['item'] as Map : raw);
    final Map<dynamic, dynamic> counts =
        raw['counts'] is Map ? raw['counts'] as Map : const <String, dynamic>{};
    int filled = 0;
    for (final String key in const <String>[
      'reserved',
      'pending_confirmation',
      'distributed',
      'received',
    ]) {
      filled += (counts[key] as num?)?.toInt() ?? 0;
    }
    final int left = ((item['quantity'] as num?)?.toInt() ?? 0) - filled;
    return RewardChoice(
      campaignId: '${campaign['id']}',
      campaignTitle: roundTitle(campaign),
      multiple: campaign['allow_multiple_rewards'] == true,
      campaign: campaign,
      item: item,
      left: left < 0 ? 0 : left,
      claim: claims['${item['id']}'],
    );
  }
}

/// Ticks across every open campaign, saved together with one button.
class RewardSelection {
  final List<RewardChoice> choices;
  final Set<String> _picked;

  RewardSelection(this.choices)
      : _picked = <String>{
          for (final RewardChoice c in choices)
            if (c.claim != null) c.itemId,
        };

  bool isPicked(RewardChoice c) => _picked.contains(c.itemId);

  /// Ticks or unticks [choice]. Where a campaign allows one reward per
  /// player, ticking another one moves the tick.
  void toggle(RewardChoice choice) {
    if (choice.locked) return;
    if (_picked.remove(choice.itemId)) return;
    if (!choice.multiple) {
      for (final RewardChoice other in choices) {
        if (other.campaignId != choice.campaignId) continue;
        // A reward already handed out is the one this player gets.
        if (other.locked) return;
      }
      for (final RewardChoice other in choices) {
        if (other.campaignId == choice.campaignId) _picked.remove(other.itemId);
      }
    }
    _picked.add(choice.itemId);
  }

  List<RewardChoice> get toClaim => <RewardChoice>[
        for (final RewardChoice c in choices)
          if (c.claim == null && isPicked(c)) c,
      ];

  List<RewardChoice> get toWithdraw => <RewardChoice>[
        for (final RewardChoice c in choices)
          if (c.claim != null && !c.locked && !isPicked(c)) c,
      ];

  int get changes => toClaim.length + toWithdraw.length;

  /// Puts ticks the player has not saved yet back after a refresh.
  void restore(RewardSelection previous) {
    for (final RewardChoice c in choices) {
      final RewardChoice? old = previous.choices
          .where((RewardChoice o) => o.itemId == c.itemId)
          .firstOrNull;
      if (old == null || old.status != c.status) continue;
      if (previous.isPicked(old) != isPicked(c)) toggle(c);
    }
  }

  /// Sends every change. Withdraws first, so a one-reward campaign can swap.
  /// One failure does not stop the rest; the names that failed come back.
  Future<List<String>> save({
    required Future<void> Function(RewardChoice) withdraw,
    required Future<void> Function(RewardChoice) claim,
    required String Function(Object error) describe,
  }) async {
    final List<RewardChoice> claims = toClaim;
    final List<String> failed = <String>[];
    Future<void> run(
        RewardChoice c, Future<void> Function(RewardChoice) send) async {
      try {
        await send(c);
      } catch (e) {
        failed.add('${c.name}: ${describe(e)}');
      }
    }

    for (final RewardChoice c in toWithdraw) {
      await run(c, withdraw);
    }
    for (final RewardChoice c in claims) {
      await run(c, claim);
    }
    return failed;
  }
}

/// Heading above the reward at [index]. "Choose one" is only said when the
/// group really offers more than one reward to pick from.
String rewardGroupTitle(List<RewardChoice> choices, int index) {
  final RewardChoice c = choices[index];
  final bool single = choices
          .where((RewardChoice o) => o.campaignId == c.campaignId)
          .length <
      2;
  return c.multiple || single
      ? c.campaignTitle
      : '${c.campaignTitle} (choose one)';
}
