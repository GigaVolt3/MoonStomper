import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_typography.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/app_stepper.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../events/events_section_tabs.dart';
import '../notifications/date_sort.dart';
import 'guild_rewards_service.dart';

final NumberFormat _num = NumberFormat('#,##0');

String _fmtNum(Object? v) {
  final num? n = v is num ? v : num.tryParse('$v');
  return n == null ? '-' : _num.format(n);
}

DateTime? _parseDate(Object? v) {
  if (v == null) return null;
  if (v is num) return DateTime.fromMillisecondsSinceEpoch(v.toInt());
  return DateTime.tryParse('$v')?.toLocal();
}

/// Score label from activity_kind when present, else field heuristic (G7).
/// Mirror of pointsLabelForRow() in web rewardsFlow.js.
String pointsLabelForRow(Map<String, dynamic>? row) {
  if (row == null) return 'this week';
  final kind = '${row['activity_kind'] ?? ''}';
  if (kind == 'last_week') return 'last week';
  if (kind.isNotEmpty) return 'this week';
  return row['last_week_activity'] != null ? 'last week' : 'this week';
}

/// Mirror of criteriaText() in guildRewards.js.
String criteriaText(Map<String, dynamic>? c) {
  if (c == null || c['conditions'] is! List) return '';
  const names = <String, String>{
    'last_week_activity': 'points',
    'weekly_activity_table': 'points',
    'hero_realm_clears': 'hero clears',
    'level': 'level',
    'activity_rank': 'rank',
  };
  final conditions = c['conditions'] as List;
  return conditions.map((raw) {
    final x = Map<String, dynamic>.from(raw as Map);
    final value = x['value'];
    final valText = value is List ? value.join(', ') : '$value';
    final label = names[x['field']] ?? '${x['field']}'.replaceAll('_', ' ');
    if (x['op'] == '>=') {
      return '${_fmtNum(num.tryParse(valText) ?? valText)} $label';
    }
    if (x['op'] == '<=') {
      return 'at most ${_fmtNum(num.tryParse(valText) ?? valText)} $label';
    }
    return '$label ${x['op']} $valText';
  }).join(c['logic'] == 'OR' ? ' or ' : ' + ');
}

/// Mirror of evaluateLocalCriteria() in guildRewards.js.
bool evaluateLocalCriteria(
    Map<String, dynamic>? criteria, Map<String, dynamic>? row) {
  if (criteria == null ||
      criteria['conditions'] is! List ||
      (criteria['conditions'] as List).isEmpty ||
      row == null) {
    return false;
  }
  Object? val(String field) {
    if (row[field] != null) return row[field];
    final card = row['card'];
    if (card is Map && card[field] != null) return card[field];
    return null;
  }

  bool passOne(Map<String, dynamic> cond) {
    final actual = val('${cond['field']}');
    if (actual == null) return false;
    if (cond['op'] == 'in') {
      final list = cond['value'];
      return list is List && list.map((e) => '$e').contains('$actual');
    }
    if (cond['op'] == '=') return '$actual' == '${cond['value']}';
    final a = actual is num ? actual.toDouble() : double.tryParse('$actual');
    final eRaw = cond['value'];
    final e = eRaw is num ? eRaw.toDouble() : double.tryParse('$eRaw');
    if (a == null || e == null) return false;
    switch (cond['op']) {
      case '>=':
        return a >= e;
      case '<=':
        return a <= e;
      case '>':
        return a > e;
      case '<':
        return a < e;
      default:
        return false;
    }
  }

  final conditions = (criteria['conditions'] as List)
      .map((e) => Map<String, dynamic>.from(e as Map))
      .toList();
  return criteria['logic'] == 'OR'
      ? conditions.any(passOne)
      : conditions.every(passOne);
}

/// Mirror of needMoreText() in guildRewards.js.
String needMoreText(Map<String, dynamic> item, Map<String, dynamic>? row) {
  final criteria = item['criteria'] is Map
      ? Map<String, dynamic>.from(item['criteria'] as Map)
      : null;
  final conditions = criteria?['conditions'] is List
      ? criteria!['conditions'] as List
      : const [];
  for (final raw in conditions) {
    final cond = Map<String, dynamic>.from(raw as Map);
    Object? actual = row?['${cond['field']}'];
    if (actual == null && row?['card'] is Map) {
      actual = (row!['card'] as Map)['${cond['field']}'];
    }
    if (actual == null) continue;
    if (cond['op'] == '>=' && cond['value'] is num && actual is num) {
      if (actual < (cond['value'] as num)) {
        final diff = (cond['value'] as num) - actual;
        final isPoints = const ['last_week_activity', 'weekly_activity_table']
            .contains(cond['field']);
        return isPoints
            ? 'Need ${_num.format(diff)} more points'
            : 'Requirement not met';
      }
    }
  }
  return 'Requirement not met';
}

class _RewardEntry {
  final Map<String, dynamic> campaign;
  final Map<String, dynamic> item;
  final Map<String, dynamic> counts;
  const _RewardEntry(this.campaign, this.item, this.counts);
}

class GuildRewardsScreen extends StatefulWidget {
  const GuildRewardsScreen({super.key});

  @override
  State<GuildRewardsScreen> createState() => _GuildRewardsScreenState();
}

class _GuildRewardsScreenState extends State<GuildRewardsScreen> {
  final GuildRewardsService _svc = GuildRewardsService();
  bool _loading = true;
  String? _error;
  String _guildId = '';
  String _guildName = '';
  String? _closesText;
  Map<String, dynamic>? _weekly;
  Map<String, dynamic>? _current;
  Map<String, dynamic>? _nameplate;
  List<Map<String, dynamic>> _claims = <Map<String, dynamic>>[];
  List<_RewardEntry> _entries = <_RewardEntry>[];
  String? _busyKey;
  bool _autoRetried = false;
  // Guilds the user is in but has not been accepted to yet (null = accepted).
  List<Map<String, dynamic>>? _joinGuilds;
  Timer? _pendingTimer;
  String _joinQuery = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _pendingTimer?.cancel();
    super.dispose();
  }

  // R1/G8: while a join request is pending, refresh by itself (15s) so an
  // approval appears without a manual pull-to-refresh.
  void _syncPendingPoll() {
    final hasPending = (_joinGuilds ?? const <Map<String, dynamic>>[])
        .any((g) => '${g['membershipStatus']}' == 'pending');
    if (!hasPending) {
      _pendingTimer?.cancel();
      _pendingTimer = null;
      return;
    }
    _pendingTimer ??= Timer.periodic(const Duration(seconds: 15), (_) {
      if (!mounted || _loading || _busyKey != null) return;
      _load(silent: true);
    });
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final ctrl = GuildController.instance;
      if (ctrl.currentGuild == null && ctrl.guilds.isEmpty) {
        await ctrl.fetchGuilds();
      }
      // Use the guild the server says is accepted for this user, not whichever
      // guild the app happens to have selected (a different account may not be
      // in that one, which used to show a bare permission error).
      Map<String, dynamic> mine = <String, dynamic>{};
      try {
        mine = await _svc.getMyGuilds();
      } catch (_) {}
      final all = (mine['guilds'] is List ? mine['guilds'] as List : const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      if (all.isNotEmpty) {
        final approved = all.where((g) => g['approved'] == true).toList();
        final pickId = '${mine['resolvedMainGuildId'] ?? ''}'.isNotEmpty
            ? '${mine['resolvedMainGuildId']}'
            : (approved.isNotEmpty ? '${approved.first['id']}' : '');
        if (pickId.isEmpty) {
          final joined = all.where((g) => g['joined'] == true).toList();
          if (!mounted) return;
          setState(() {
            _joinGuilds = joined.isNotEmpty ? joined : all;
            _error = null;
            _loading = false;
          });
          _syncPendingPoll();
          return;
        }
        final picked = all.firstWhere((g) => '${g['id']}' == pickId,
            orElse: () => <String, dynamic>{});
        _guildId = pickId;
        _guildName = '${picked['name'] ?? ''}';
        _joinGuilds = null;
      } else {
        final guild = ctrl.currentGuild;
        _guildId = guild?.id ?? '';
        _guildName = guild?.name ?? '';
        _joinGuilds = null;
      }
      if (_guildId.isEmpty) {
        if (mounted) {
          setState(() {
            _loading = false;
            _error = 'No guild selected.';
          });
        }
        return;
      }

      // Independent calls run together so a slow first request doesn't stack up.
      final deadlineFuture = _svc
          .getDeadline(_guildId)
          .then<Map<String, dynamic>?>((v) => v)
          .catchError((_) => null);
      final status = await _svc.getMyStatus(_guildId);
      final Map<String, dynamic>? deadlineData = await deadlineFuture;

      List<Map<String, dynamic>> campaigns = <Map<String, dynamic>>[];
      for (final st in ['open', 'distributing']) {
        try {
          final res = await _svc.listCampaigns(_guildId, status: st);
          final list = res['campaigns'];
          if (list is List) {
            campaigns.addAll(
                list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)));
          }
        } catch (_) {}
      }

      campaigns = sortMapRowsByDateAsc(
        campaigns,
        keys: const <String>['closes_at', 'closesAt', 'opens_at', 'opensAt'],
      );
      final entries = <_RewardEntry>[];
      for (final c in campaigns) {
        try {
          final detail = await _svc.getCampaign(_guildId, '${c['id']}');
          final items = detail['items'];
          if (items is List) {
            for (final raw in items) {
              if (raw is Map) {
                final m = Map<String, dynamic>.from(raw);
                final item = m['item'] is Map
                    ? Map<String, dynamic>.from(m['item'] as Map)
                    : m;
                final counts = m['counts'] is Map
                    ? Map<String, dynamic>.from(m['counts'] as Map)
                    : <String, dynamic>{};
                entries.add(_RewardEntry(c, item, counts));
              }
            }
          }
        } catch (_) {}
      }

      final closesAt = _parseDate(deadlineData?['closesAt']);
      if (!mounted) return;
      setState(() {
        _error = null;
        _entries = entries;
        _weekly = status['weekly'] is Map
            ? Map<String, dynamic>.from(status['weekly'] as Map)
            : null;
        _current = status['current'] is Map
            ? Map<String, dynamic>.from(status['current'] as Map)
            : null;
        _nameplate = status['nameplate'] is Map
            ? Map<String, dynamic>.from(status['nameplate'] as Map)
            : null;
        final claims = status['claims'];
        _claims = claims is List
            ? claims
                .whereType<Map>()
                .map((e) => Map<String, dynamic>.from(e))
                .toList()
            : <Map<String, dynamic>>[];
        _closesText = closesAt == null
            ? null
            : 'Closes ${DateFormat('EEE, MMM d, h:mm a').format(closesAt)}';
        _loading = false;
        _autoRetried = false;
      });
      _joinGuilds = null;
      _syncPendingPoll();
    } catch (e) {
      if (!mounted) return;
      // The first request after the server idles can time out; try once more
      // quietly before showing an error.
      if (!_autoRetried) {
        _autoRetried = true;
        await Future<void>.delayed(const Duration(seconds: 1));
        if (mounted) return _load();
        return;
      }
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : 'Couldn\'t load rewards.';
      });
    }
  }

  Future<void> _act(
      String key, Future<void> Function() fn, String okMsg) async {
    setState(() => _busyKey = key);
    try {
      await fn();
      if (!mounted) return;
      showAppSnackBar(context, okMsg);
      await _load();
    } catch (e) {
      if (!mounted) return;
      showAppSnackBar(context,
          e is ApiException ? e.message : 'Something went wrong. Try again.',
          isError: true);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  Widget _actionFor(_RewardEntry entry) {
    final item = entry.item;
    final campaign = entry.campaign;
    final itemId = '${item['id']}';
    final campaignId = '${campaign['id']}';
    final filled = (entry.counts['reserved'] as num? ?? 0) +
        (entry.counts['pending_confirmation'] as num? ?? 0) +
        (entry.counts['distributed'] as num? ?? 0) +
        (entry.counts['received'] as num? ?? 0);
    final qty = (item['quantity'] as num?)?.toInt() ?? 0;

    Map<String, dynamic>? claim;
    for (final c in _claims) {
      if ('${c['reward_item_id']}' == itemId) {
        claim = c;
        break;
      }
    }

    Widget fullButton(String label, String key, Future<void> Function() fn) {
      return SizedBox(
        width: double.infinity,
        child: AppButton(
          label: label,
          variant: AppButtonVariant.primary,
          isLoading: _busyKey == key,
          onPressed: _busyKey != null
              ? null
              : () => _act(
                  key,
                  fn,
                  label == 'Reserve' ||
                          label == 'Join waitlist' ||
                          label == 'Join standby'
                      ? 'Reserved.'
                      : 'Done.'),
        ),
      );
    }

    const grey = TextStyle(
        color: AppColors.textSecondaryDark, fontSize: 13, height: 1.4);

    if (claim != null) {
      final st = '${claim['status'] ?? ''}';
      final claimId = '${claim['id']}';
      if (st == 'pending_confirmation') {
        return fullButton('Confirm', claimId, () async {
          await _svc.confirmPromotion(_guildId, claimId);
        });
      }
      if (st == 'distributed') {
        return fullButton('Confirm received', claimId, () async {
          await _svc.confirmReceived(_guildId, claimId);
        });
      }
      if (st == 'received') return const Text('Received', style: grey);
      if (st == 'reserved') {
        final until = _parseDate(claim['reserved_expires_at']);
        final untilText = until == null
            ? ''
            : ' Held until ${DateFormat('EEE, h:mm a').format(until)}.';
        return Text(
          'Reserved, slot #${claim['slot_number'] ?? ''}.$untilText',
          style:
              const TextStyle(color: AppColors.jade, fontSize: 13, height: 1.4),
        );
      }
      if (st == 'waitlisted') {
        final standby = '${claim['queue_kind']}' == 'standby';
        return Text(
          standby
              ? 'Standby #${claim['waitlist_position'] ?? ''}. You get next priority if a slot opens.'
              : 'Waitlist #${claim['waitlist_position'] ?? ''}. We\'ll tell you if a slot opens.',
          style: grey,
        );
      }
      if (st == 'applied') {
        return const Text('Applied. Waiting for week lock.', style: grey);
      }
      return Text(st, style: grey);
    }

    final criteria = item['criteria'] is Map
        ? Map<String, dynamic>.from(item['criteria'] as Map)
        : null;
    final locked = campaign['snapshot_version'] != null;
    if (!locked) {
      return const Text('Rewards open after the week closes', style: grey);
    }
    if (_weekly == null) {
      return const Text('Points not locked yet', style: grey);
    }
    if (!evaluateLocalCriteria(criteria, _weekly)) {
      return Text(needMoreText(item, _weekly), style: grey);
    }

    if (campaign['allow_multiple_rewards'] != true) {
      Map<String, dynamic>? held;
      for (final c in _claims) {
        if ('${c['campaign_id']}' == campaignId &&
            '${c['reward_item_id']}' != itemId &&
            const [
              'applied',
              'reserved',
              'pending_confirmation',
              'waitlisted',
              'distributed',
              'received'
            ].contains('${c['status']}')) {
          held = c;
          break;
        }
      }
      if (held != null) {
        String heldName = 'another reward';
        for (final e in _entries) {
          if ('${e.item['id']}' == '${held['reward_item_id']}') {
            heldName = '${e.item['name'] ?? heldName}';
          }
        }
        return Text('One reward per player. You hold $heldName.', style: grey);
      }
    }

    if (qty > 0 && filled >= qty) {
      final standby = campaign['allow_waitlist'] != true;
      return fullButton(standby ? 'Join standby' : 'Join waitlist', itemId,
          () async {
        await _svc.claimReward(
            guildId: _guildId, campaignId: campaignId, itemId: itemId);
      });
    }
    return fullButton('Reserve', itemId, () async {
      await _svc.claimReward(
          guildId: _guildId, campaignId: campaignId, itemId: itemId);
    });
  }

  Widget _scoreCard() {
    // The live score of the running week beats the frozen snapshot of the
    // finished week, otherwise a fresh upload never changes the number.
    final currentPoints =
        _current?['last_week_activity'] ?? _current?['weekly_activity_table'];
    final points = currentPoints ??
        _weekly?['last_week_activity'] ??
        _weekly?['weekly_activity_table'];
    final hasPoints = points != null;
    final ign = '${_nameplate?['ign'] ?? ''}'.trim();
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Your score ${pointsLabelForRow(_current ?? _weekly)}',
            style: AppTypography.label13SemiBold,
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            hasPoints ? _fmtNum(points) : '-',
            style: const TextStyle(
                fontSize: 44, fontWeight: FontWeight.bold, height: 1.1),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            hasPoints
                ? 'Confirmed.${ign.isEmpty ? '' : ' $ign'}'
                : 'No confirmed score yet.',
            style: AppTypography.bodyMediumDark,
          ),
          const SizedBox(height: AppSpacing.lg),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Upload new screenshot',
              variant: AppButtonVariant.secondary,
              onPressed: () async {
                await context.push('/guild-rewards/upload');
                if (mounted) _load();
              },
            ),
          ),
        ],
      ),
    );
  }

  /// Short checklist so the next action is always obvious (mirrors the website).
  Future<void> _requestJoin(String guildId) => _act('join_$guildId', () async {
        await _svc.requestMembership(guildId);
      }, 'Request sent. A guild leader will accept you.');

  Widget _joinView() {
    final all = _joinGuilds ?? const <Map<String, dynamic>>[];
    final guilds = _joinQuery.trim().isEmpty
        ? all
        : all
            .where((g) => '${g['name'] ?? ''}'
                .toLowerCase()
                .contains(_joinQuery.trim().toLowerCase()))
            .toList();
    final anyRejected =
        all.any((g) => '${g['membershipStatus']}' == 'rejected');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: [
          const Text('Weekly rewards', style: AppTypography.displayLargeDark),
          const SizedBox(height: AppSpacing.sm),
          const Text(
            'Join a guild to upload your screenshot and claim rewards. A guild leader has to accept you first.',
            style: AppTypography.bodyMediumDark,
          ),
          const SizedBox(height: AppSpacing.md),
          AppStepper(steps: [
            AppStep(
                label: 'Join guild',
                state:
                    anyRejected ? AppStepState.blocked : AppStepState.current),
            const AppStep(label: 'Prepare'),
            const AppStep(label: 'Upload'),
            const AppStep(label: 'Claim'),
          ]),
          const SizedBox(height: AppSpacing.lg),
          TextField(
            decoration: const InputDecoration(
              labelText: 'Guild name',
              hintText: 'Search detected guilds by name',
              helperText: 'Not sure? Ask your guild leader for the exact name.',
            ),
            onChanged: (v) => setState(() => _joinQuery = v),
          ),
          const SizedBox(height: AppSpacing.lg),
          if (guilds.isEmpty)
            const Text(
                'No guilds match that name. Check the spelling, or ask your guild leader.',
                style: AppTypography.bodyMediumDark),
          for (final g in guilds)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.md),
              child: AppCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('${g['name'] ?? 'Guild'}',
                              style: AppTypography.label13SemiBold),
                          if ('${g['membershipStatus']}' == 'pending')
                            const Text(
                                'Waiting for a leader — this screen refreshes by itself.',
                                style: TextStyle(
                                    color: AppColors.gold, fontSize: 13)),
                          if ('${g['membershipStatus']}' == 'rejected')
                            const Text(
                                'Declined. Set your in-game name first, then ask again.',
                                style: AppTypography.bodyMediumDark),
                        ],
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    if ('${g['membershipStatus']}' != 'pending')
                      AppButton(
                        label: '${g['membershipStatus']}' == 'rejected'
                            ? 'Ask again'
                            : 'Request to join',
                        variant: AppButtonVariant.primary,
                        isLoading: _busyKey == 'join_${g['id']}',
                        onPressed: _busyKey != null
                            ? null
                            : () => _requestJoin('${g['id']}'),
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _stepsCard() {
    // R1: shared 4-step stepper, always visible (mirrors web rewardsFlow).
    final hasScore = (_current?['last_week_activity'] ??
            _current?['weekly_activity_table'] ??
            _weekly?['last_week_activity'] ??
            _weekly?['weekly_activity_table']) !=
        null;
    final tipsSeen =
        LocalStorage.instance.getBool('gr_rewards_tips_seen') ?? false;
    const activeClaim = <String>{
      'applied',
      'reserved',
      'pending_confirmation',
      'waitlisted',
      'distributed',
      'received',
      'not_eligible'
    };
    final hasClaim = _claims.any((c) => activeClaim.contains('${c['status']}'));
    final List<AppStepState> states;
    if (!tipsSeen && !hasScore) {
      states = const [
        AppStepState.done,
        AppStepState.current,
        AppStepState.upcoming,
        AppStepState.upcoming
      ];
    } else if (!hasScore) {
      states = const [
        AppStepState.done,
        AppStepState.done,
        AppStepState.current,
        AppStepState.upcoming
      ];
    } else if (hasClaim) {
      states = const [
        AppStepState.done,
        AppStepState.done,
        AppStepState.done,
        AppStepState.done
      ];
    } else {
      states = const [
        AppStepState.done,
        AppStepState.done,
        AppStepState.done,
        AppStepState.current
      ];
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.md),
      child: AppStepper(steps: [
        AppStep(label: 'Join guild', state: states[0]),
        AppStep(label: 'Prepare', state: states[1]),
        AppStep(label: 'Upload', state: states[2]),
        AppStep(label: 'Claim', state: states[3]),
      ]),
    );
  }

  int _leftOf(_RewardEntry entry) {
    final qty = (entry.item['quantity'] as num?)?.toInt() ?? 0;
    final filled = ((entry.counts['reserved'] as num? ?? 0) +
            (entry.counts['pending_confirmation'] as num? ?? 0) +
            (entry.counts['distributed'] as num? ?? 0) +
            (entry.counts['received'] as num? ?? 0))
        .toInt();
    final left = qty - filled;
    return left < 0 ? 0 : left;
  }

  Widget _rewardList() {
    if (_entries.isEmpty) {
      return const Padding(
        padding: AppSpacing.all16,
        child: Text(
          'No rewards are open right now. Check back after the week locks.',
          style: AppTypography.bodyMediumDark,
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final entry in _entries) ...[
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${entry.item['name'] ?? ''}',
                        style: const TextStyle(
                            fontSize: 16, fontWeight: FontWeight.bold),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        color: (_leftOf(entry) > 0
                                ? AppColors.jade
                                : AppColors.crimson)
                            .withValues(alpha: 0.15),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        _leftOf(entry) > 0
                            ? '${_leftOf(entry)} left'
                            : 'All taken',
                        style: TextStyle(
                          fontSize: 12,
                          color: _leftOf(entry) > 0
                              ? AppColors.jade
                              : AppColors.crimson,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.xxs),
                Text(
                  '${criteriaText(entry.item['criteria'] is Map ? Map<String, dynamic>.from(entry.item['criteria'] as Map) : null)} · '
                  '${_leftOf(entry)} of ${entry.item['quantity'] ?? 0} left',
                  style: AppTypography.bodyMediumDark,
                ),
                const SizedBox(height: AppSpacing.md),
                _actionFor(entry),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.md),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    // Same Events / Tournaments / Guild Rewards pill row as the other two pages.
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 20, 24, 0),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1400),
              child: const Align(
                alignment: Alignment.centerLeft,
                child: EventsSectionTabs(activeSegment: 'guild-rewards'),
              ),
            ),
          ),
        ),
        Expanded(child: _buildBody(context)),
      ],
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const [
          SkeletonLoader(width: 160, height: 14),
          SizedBox(height: 12),
          SkeletonLoader(width: 240, height: 32),
          SizedBox(height: 16),
          SkeletonLoader(width: double.infinity, height: 170),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
        ],
      );
    }
    if (_joinGuilds != null) return _joinView();
    if (_error != null && _entries.isEmpty && _weekly == null) {
      return EmptyState(
        icon: Icons.card_giftcard,
        title: 'Weekly rewards',
        message: _error == 'No guild selected.'
            ? 'No guild selected. Choose a guild first, then come back.'
            : _error!,
        actionLabel: _error == 'No guild selected.' ? null : 'Retry',
        onAction: _error == 'No guild selected.' ? null : _load,
      );
    }

    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_guildName.isNotEmpty)
          Text(_guildName, style: AppTypography.bodyMediumDark),
        const Text('Weekly rewards', style: AppTypography.displayLargeDark),
        if (_closesText != null) ...[
          const SizedBox(height: AppSpacing.xs),
          Text(_closesText!,
              style: const TextStyle(color: AppColors.gold, fontSize: 13)),
        ],
      ],
    );

    final wide = MediaQuery.of(context).size.width >= 900;
    final body = wide
        ? Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                  width: 360,
                  child: Column(children: [_stepsCard(), _scoreCard()])),
              const SizedBox(width: AppSpacing.lg),
              Expanded(child: _rewardList()),
            ],
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _stepsCard(),
              _scoreCard(),
              const SizedBox(height: AppSpacing.lg),
              _rewardList(),
            ],
          );

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: [
          header,
          const SizedBox(height: AppSpacing.lg),
          body,
          const SizedBox(height: AppSpacing.section),
        ],
      ),
    );
  }
}
