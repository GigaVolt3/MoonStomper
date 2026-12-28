import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/app_stepper.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../notifications/date_sort.dart';
import '../guilds/server_discovery_dialog.dart';
import 'guild_rewards_service.dart';
import 'reward_choices.dart';
import 'reward_week.dart';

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
    // The two points fields alias each other, as on the server/web.
    if (field == 'last_week_activity' && row['weekly_activity_table'] != null) {
      return row['weekly_activity_table'];
    }
    if (field == 'weekly_activity_table' && row['last_week_activity'] != null) {
      return row['last_week_activity'];
    }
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
    if (actual == null && cond['field'] == 'last_week_activity') {
      actual = row?['weekly_activity_table'];
    }
    if (actual == null && cond['field'] == 'weekly_activity_table') {
      actual = row?['last_week_activity'];
    }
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
  Map<String, dynamic>? _status;

  String get _week => '${_status?['current_week'] ?? ''}';
  Map<String, dynamic>? get _thisWeek => rowForWeek(_status, _week);

  /// The player's own points for the week this reward is judged on.
  Map<String, dynamic>? _rowFor(RewardChoice c) =>
      rowForWeek(_status, '${c.campaign['week_key'] ?? ''}');
  RewardSelection _selection = RewardSelection(const <RewardChoice>[]);
  bool _someFailed = false;
  bool _saving = false;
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
      if (!mounted || _loading || _busyKey != null || _saving) return;
      _load(silent: true);
    });
  }

  Future<void> _load({bool silent = false, bool keepTicks = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      // Use the guild the server says is accepted for this user, not whichever
      // guild the app happens to have selected (a different account may not be
      // in that one, which used to show a bare permission error).
      final Map<String, dynamic> mine = await _svc.getMyGuilds();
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
        if (!mounted) return;
        setState(() {
          _joinGuilds = const <Map<String, dynamic>>[];
          _error = null;
          _loading = false;
        });
        return;
      }

      // Independent calls run together so a slow first request doesn't stack up.
      final deadlineFuture = _svc
          .getDeadline(_guildId)
          .then<Map<String, dynamic>?>((v) => v)
          .catchError((_) => null);
      final status = await _svc.getMyStatus(_guildId);
      final Map<String, dynamic>? deadlineData = await deadlineFuture;

      bool someFailed = false;
      List<Map<String, dynamic>> campaigns = <Map<String, dynamic>>[];
      for (final st in ['open', 'distributing']) {
        try {
          final res = await _svc.listCampaigns(_guildId, status: st);
          final list = res['campaigns'];
          if (list is List) {
            campaigns.addAll(
                list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)));
          }
        } catch (_) {
          someFailed = true;
        }
      }

      campaigns = sortMapRowsByDateAsc(
        campaigns,
        keys: const <String>['closes_at', 'closesAt', 'opens_at', 'opensAt'],
      );
      final details =
          <({Map<String, dynamic> campaign, List<dynamic> items})>[];
      for (final c in campaigns) {
        try {
          final detail = await _svc.getCampaign(_guildId, '${c['id']}');
          if (detail['items'] is List) {
            details.add((campaign: c, items: detail['items'] as List));
          }
        } catch (_) {
          someFailed = true;
        }
      }
      final claims = status['claims'];
      final selection = RewardSelection(RewardChoice.build(
        details,
        claims is List
            ? claims
                .whereType<Map>()
                .map((e) => Map<String, dynamic>.from(e))
                .toList()
            : const <Map<String, dynamic>>[],
      ));
      if (keepTicks) selection.restore(_selection);

      final closesAt = _parseDate(deadlineData?['closesAt']);
      if (!mounted) return;
      setState(() {
        _error = null;
        _selection = selection;
        _someFailed = someFailed;
        _status = status;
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
      await _load(silent: true, keepTicks: true);
    } catch (e) {
      if (!mounted) return;
      showAppSnackBar(context,
          e is ApiException ? e.message : 'Something went wrong. Try again.',
          isError: true);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  static String _reason(Object e) =>
      e is ApiException ? e.message : 'no answer from the server';

  Future<void> _save() async {
    setState(() => _saving = true);
    final int sent = _selection.changes;
    final List<String> failed = await _selection.save(
      withdraw: (c) => _svc.withdrawClaim(_guildId, '${c.claim!['id']}'),
      claim: (c) => _svc.claimReward(
          guildId: _guildId, campaignId: c.campaignId, itemId: c.itemId),
      describe: _reason,
    );
    if (!mounted) return;
    showAppSnackBar(
      context,
      failed.isEmpty
          ? 'Your choices are saved.'
          : 'Saved ${sent - failed.length} of $sent. ${failed.join('. ')}',
      isError: failed.isNotEmpty,
    );
    await _load(silent: true, keepTicks: true);
    if (mounted) setState(() => _saving = false);
  }

  /// What the player should know about this reward right now.
  String _noteFor(RewardChoice c) {
    final claim = c.claim;
    if (claim != null) {
      switch (c.status) {
        case 'applied':
          final snapshot = claim['eligibility_snapshot'];
          if (snapshot is Map && snapshot['requires_leader_confirmation'] == true) {
            return 'Waiting for a leader to confirm this reward.';
          }
          return 'On your list. Checked when the week closes.';
        case 'not_eligible':
          return 'On your list. ${needMoreText(c.item, _rowFor(c))}. A newer screenshot can change that.';
        case 'waitlisted':
          return '${claim['queue_kind'] == 'standby' ? 'Standby' : 'Waitlist'} #${claim['waitlist_position'] ?? ''}. We tell you if one becomes free.';
        case 'reserved':
          final until = _parseDate(claim['reserved_expires_at']);
          return 'Reserved for you${until == null ? '' : ' until ${DateFormat('EEE, h:mm a').format(until)}'}.';
        case 'pending_confirmation':
          return 'One is free for you. Confirm to keep it.';
        case 'distributed':
          return 'Handed out. Confirm once it is in your mail.';
        case 'received':
          return 'Received.';
        default:
          return c.status.replaceAll('_', ' ');
      }
    }
    final Map<String, dynamic>? criteria = c.item['criteria'] is Map
        ? Map<String, dynamic>.from(c.item['criteria'] as Map)
        : null;
    final String stock = c.left > 0
        ? '${c.left} of ${c.quantity} left'
        : 'All taken, tick to join the waitlist';
    final Map<String, dynamic>? row = _rowFor(c);
    if (row != null && !evaluateLocalCriteria(criteria, row)) {
      return '${needMoreText(c.item, row)}. $stock';
    }
    return stock;
  }

  Widget _rewardRow(RewardChoice c) {
    final String needs = criteriaText(c.item['criteria'] is Map
        ? Map<String, dynamic>.from(c.item['criteria'] as Map)
        : null);
    final String claimId = '${c.claim?['id']}';
    final (String, Future<void> Function())? action = switch (c.status) {
      'pending_confirmation' => (
          'Confirm',
          () async => _svc.confirmPromotion(_guildId, claimId)
        ),
      'distributed' => (
          'I received it',
          () async => _svc.confirmReceived(_guildId, claimId)
        ),
      _ => null,
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CheckboxListTile(
          key: ValueKey<String>('reward-${c.itemId}'),
          contentPadding: const EdgeInsets.symmetric(horizontal: 8),
          controlAffinity: ListTileControlAffinity.leading,
          value: _selection.isPicked(c),
          onChanged: c.locked ||
                  _saving ||
                  (c.claim == null &&
                      !roundInfo(c.campaign, _rowFor(c)).canPick)
              ? null
              : (_) => setState(() => _selection.toggle(c)),
          title: Text(c.name),
          subtitle: Text(
            needs.isEmpty ? _noteFor(c) : 'Needs $needs\n${_noteFor(c)}',
          ),
        ),
        if (action != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(56, 0, 16, 12),
            child: AppButton(
              label: action.$1,
              variant: AppButtonVariant.secondary,
              isLoading: _busyKey == claimId,
              onPressed: _busyKey != null || _saving
                  ? null
                  : () => _act(claimId, action.$2, 'Confirmed.'),
            ),
          ),
      ],
    );
  }

  Widget _scoreCard() {
    // Only a screenshot of the running week is "this week". An older score is
    // named as such, so nobody thinks this week's upload is already done.
    final points = pointsOfRow(_thisWeek);
    final older = points == null ? earlierRow(_status) : null;
    return AppCard(
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 16,
        runSpacing: 12,
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(weekText(_week, _week),
                  style: AppTypography.body13Secondary),
              Text(
                points == null ? 'No screenshot yet' : _fmtNum(points),
                style: TextStyle(
                    fontSize: points == null ? 16 : 24,
                    fontWeight: FontWeight.w700),
              ),
              if (older != null)
                Text(
                  'Last saved: ${_fmtNum(pointsOfRow(older))} for ${weekRangeText('${older['week_key']}')}',
                  style: AppTypography.body13Secondary,
                ),
            ],
          ),
          AppButton(
            label: 'Upload screenshot',
            icon: Icons.upload_outlined,
            variant: points == null
                ? AppButtonVariant.primary
                : AppButtonVariant.secondary,
            onPressed: () => context.go('/guild/upload'),
          ),
        ],
      ),
    );
  }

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
          Text(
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
            Text(
                all.isEmpty
                    ? 'You are not in a server that uses MoonStomper yet.'
                    : 'No guilds match that name. Check the spelling, or ask your guild leader.',
                style: AppTypography.bodyMediumDark),
          if (guilds.isEmpty) ...[
            const SizedBox(height: AppSpacing.md),
            Align(
              alignment: Alignment.centerLeft,
              child: AppButton(
                label: 'Find a server',
                icon: Icons.search,
                variant: AppButtonVariant.primary,
                onPressed: () => ServerDiscoveryDialog.show(context),
              ),
            ),
          ],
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
                            Text(
                                'Waiting for a leader. This screen updates by itself.',
                                style: TextStyle(
                                    color: AppColors.gold, fontSize: 14)),
                          if ('${g['membershipStatus']}' == 'rejected')
                            Text(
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
    final hasScore = _thisWeek != null ||
        _selection.choices.any((c) => _rowFor(c) != null);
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
    final hasClaim = _selection.choices
        .any((c) => activeClaim.contains(c.status));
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
    // The steps guide newcomers; once a score or a choice is in they are only
    // noise.
    if (hasScore || hasClaim) return const SizedBox.shrink();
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

  Widget _rewardList() {
    final List<RewardChoice> choices = _selection.choices;
    if (choices.isEmpty) {
      return AppCard(
        child: Text(
          _someFailed
              ? 'Could not load the rewards. Pull down or press Refresh to try again.'
              : 'No rewards are open right now. The next round opens by itself once members have saved points.',
          style: AppTypography.bodyMediumDark,
        ),
      );
    }
    return AppCard(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Choose your rewards',
                    style: AppTypography.heading16Bold),
                const SizedBox(height: 4),
                Text(
                  'Tick every reward you want, then save once. You can change your choices until a reward is handed out.',
                  style: AppTypography.bodyMediumDark,
                ),
                if (_someFailed) ...[
                  const SizedBox(height: 8),
                  Text('Some rewards could not be loaded. Refresh to try again.',
                      style:
                          TextStyle(fontSize: 14, color: AppColors.crimson)),
                ],
              ],
            ),
          ),
          for (int i = 0; i < choices.length; i++) ...[
            if (i == 0 ||
                rewardGroupTitle(choices, i) !=
                    rewardGroupTitle(choices, i - 1) ||
                (choices[i].campaignId != choices[i - 1].campaignId &&
                    rewardGroupTitle(choices, i).endsWith('(choose one)')))
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      rewardGroupTitle(choices, i),
                      style: AppTypography.label13SemiBold,
                    ),
                    if (roundInfo(choices[i].campaign, _rowFor(choices[i]))
                        .note
                        .isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        roundInfo(choices[i].campaign, _rowFor(choices[i])).note,
                        style: AppTypography.body13Secondary,
                      ),
                    ],
                  ],
                ),
              )
            else
              const Divider(indent: 56),
            _rewardRow(choices[i]),
          ],
        ],
      ),
    );
  }

  /// Always in reach under the list, so nobody has to scroll to submit.
  Widget _saveBar() {
    final int changes = _selection.changes;
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border(top: BorderSide(color: AppColors.border)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: Text(
              changes == 0
                  ? 'No changes to save'
                  : changes == 1
                      ? '1 change not saved'
                      : '$changes changes not saved',
              style: AppTypography.body13Secondary,
            ),
          ),
          AppButton(
            key: const ValueKey<String>('rewards-save'),
            label: 'Save choices',
            variant: AppButtonVariant.primary,
            isLoading: _saving,
            onPressed: changes == 0 || _saving ? null : _save,
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => _buildBody(context);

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
    if (_error != null) {
      return AppErrorState(
        title: 'Could not load rewards',
        message: _error!,
        onRetry: _load,
      );
    }

    final header = Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_guildName.isNotEmpty)
                Text(_guildName, style: AppTypography.heading16Bold),
              if (_closesText != null)
                Text(_closesText!, style: AppTypography.body13Secondary),
            ],
          ),
        ),
        IconButton(
          tooltip: 'Refresh',
          icon: const Icon(Icons.refresh),
          onPressed: _saving ? null : () => _load(keepTicks: true),
        ),
      ],
    );

    return Column(
      children: [
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => _load(silent: true, keepTicks: true),
            child: ListView(
              padding: AppSpacing.all16,
              children: [
                header,
                const SizedBox(height: AppSpacing.sm),
                _stepsCard(),
                _scoreCard(),
                const SizedBox(height: AppSpacing.lg),
                _rewardList(),
              ],
            ),
          ),
        ),
        if (_selection.choices.isNotEmpty) _saveBar(),
      ],
    );
  }
}
