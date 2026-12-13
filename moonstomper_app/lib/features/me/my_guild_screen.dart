import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../guild_rewards/guild_rewards_screen.dart' show criteriaText;
import '../guild_rewards/guild_rewards_service.dart';
import '../guilds/server_discovery_dialog.dart';

/// M2: Me > My guild and rewards. Current guild, weekly points, roster and
/// rewards links, plus discovery/join through the existing dialog.
class MyGuildScreen extends StatefulWidget {
  const MyGuildScreen({super.key});

  @override
  State<MyGuildScreen> createState() => _MyGuildScreenState();
}

class _MyGuildScreenState extends State<MyGuildScreen> {
  bool _loading = true;
  bool _failed = false;
  String _ign = '';
  List<Map<String, dynamic>> _guilds = <Map<String, dynamic>>[];
  String _resolvedMainGuildId = '';
  Map<String, dynamic>? _weekly;
  List<Map<String, dynamic>> _campaigns = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _claims = <Map<String, dynamic>>[];
  bool _rewardsFailed = false;
  bool _saving = false;
  // itemId -> ticked in the UI (starts from the server claims).
  final Map<String, bool> _picks = <String, bool>{};
  final Set<String> _initialTicked = <String>{};

  static const List<String> _withdrawable = <String>[
    'applied', 'not_eligible', 'waitlisted', 'reserved', 'pending_confirmation',
  ];
  static const List<String> _gone = <String>['released', 'expired', 'disqualified'];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final List<dynamic> results = await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get('/api/guild-rewards/my-guilds', useCache: false),
        ApiClient.instance.get('/api/user/profile', useCache: false),
      ]);
      final dynamic guildRes = results[0];
      final dynamic profileRes = results[1];
      if (guildRes is! Map) {
        if (mounted) setState(() {
          _loading = false;
          _failed = true;
        });
        return;
      }
      final List<Map<String, dynamic>> guilds =
          (guildRes['guilds'] as List<dynamic>? ?? const <dynamic>[])
              .whereType<Map>()
              .map((Map e) => Map<String, dynamic>.from(e))
              .toList();
      final Map<String, dynamic> profile = profileRes is Map
          ? (profileRes['profile'] as Map<String, dynamic>? ?? <String, dynamic>{})
          : <String, dynamic>{};
      Map<String, dynamic>? weekly;
      final List<Map<String, dynamic>> claims = <Map<String, dynamic>>[];
      final List<Map<String, dynamic>> campaigns = <Map<String, dynamic>>[];
      bool rewardsFailed = false;
      final String mainId = _mainGuildId(guilds, guildRes['resolvedMainGuildId']?.toString() ?? '');
      if (mainId.isNotEmpty) {
        final dynamic statusRes = await ApiClient.instance
            .get('/api/guilds/$mainId/activity/my-status', useCache: false)
            .catchError((_) => null);
        if (statusRes is Map && statusRes['weekly'] is Map) {
          weekly = Map<String, dynamic>.from(statusRes['weekly'] as Map);
        }
        if (statusRes is Map && statusRes['claims'] is List) {
          claims.addAll((statusRes['claims'] as List<dynamic>)
              .whereType<Map>()
              .map((Map e) => Map<String, dynamic>.from(e)));
        }
        try {
          final GuildRewardsService svc = GuildRewardsService();
          final List<Map<String, dynamic>> open = <Map<String, dynamic>>[];
          for (final String status in <String>['open', 'distributing']) {
            final Map<String, dynamic> res = await svc.listCampaigns(mainId, status: status);
            open.addAll((res['campaigns'] as List<dynamic>? ?? const <dynamic>[])
                .whereType<Map>()
                .map((Map e) => Map<String, dynamic>.from(e)));
          }
          final int now = DateTime.now().millisecondsSinceEpoch;
          for (final Map<String, dynamic> c in open) {
            final num? closes = c['closes_at'] as num?;
            if (closes != null && closes < now) continue;
            final Map<String, dynamic> detail = await svc.getCampaign(mainId, c['id'].toString());
            campaigns.add(<String, dynamic>{
              'campaign': c,
              'items': (detail['items'] as List<dynamic>? ?? const <dynamic>[])
                  .whereType<Map>()
                  .map((Map e) => Map<String, dynamic>.from(e))
                  .toList(),
            });
          }
        } catch (_) {
          rewardsFailed = true;
        }
      }
      if (!mounted) return;
      setState(() {
        _guilds = guilds;
        _resolvedMainGuildId = guildRes['resolvedMainGuildId']?.toString() ?? '';
        _ign = profile['game_username']?.toString() ?? '';
        _weekly = weekly;
        _claims = claims;
        _campaigns = campaigns;
        _rewardsFailed = rewardsFailed;
        _picks.clear();
        _initialTicked.clear();
        for (final Map<String, dynamic> c in claims) {
          if (_gone.contains(c['status']?.toString())) continue;
          final String itemId = c['reward_item_id']?.toString() ?? '';
          if (itemId.isEmpty) continue;
          _picks[itemId] = true;
          _initialTicked.add(itemId);
        }
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() {
        _loading = false;
        _failed = true;
      });
    }
  }

  String _mainGuildId(List<Map<String, dynamic>> guilds, String resolved) {
    final List<Map<String, dynamic>> approved =
        guilds.where((Map<String, dynamic> g) => g['approved'] == true).toList();
    if (approved.isEmpty) return '';
    for (final Map<String, dynamic> guild in approved) {
      if (guild['id']?.toString() == resolved) return resolved;
    }
    return approved.first['id']?.toString() ?? '';
  }

  Map<String, dynamic>? get _mainGuild {
    final String id = _mainGuildId(_guilds, _resolvedMainGuildId);
    if (id.isEmpty) return null;
    for (final Map<String, dynamic> guild in _guilds) {
      if (guild['id']?.toString() == id) return guild;
    }
    return null;
  }

  Future<void> _requestMembership(Map<String, dynamic> guild) async {
    final String id = guild['id']?.toString() ?? '';
    if (id.isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance
          .post('/api/guilds/$id/activity/membership/request', body: <String, dynamic>{});
      if (!mounted) return;
      final bool pending = res is Map && res['membership'] is Map &&
          (res['membership'] as Map)['status'] == 'pending';
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(pending
              ? 'Request sent. A server admin needs to accept you.'
              : 'Guild membership updated.')));
      await _load();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not send the guild request.')));
      }
    }
  }

  Future<void> _openRoster(String guildId) async {
    final Uri uri = Uri.parse('https://moonstomper.app/guild/$guildId');
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not open the public roster.')));
      }
    }
  }

  Map<String, dynamic>? _claimFor(String itemId) {
    for (final Map<String, dynamic> c in _claims) {
      if (c['reward_item_id']?.toString() == itemId && !_gone.contains(c['status']?.toString())) {
        return c;
      }
    }
    return null;
  }

  bool _isLocked(String itemId) {
    final Map<String, dynamic>? c = _claimFor(itemId);
    return c != null && !_withdrawable.contains(c['status']?.toString());
  }

  String _claimNote(Map<String, dynamic> claim) {
    switch (claim['status']?.toString()) {
      case 'applied':
        return 'On your list. Checked when the week closes.';
      case 'not_eligible':
        return 'On your list. Not qualified yet, a newer screenshot can change that.';
      case 'waitlisted':
        return 'Waitlist #${claim['waitlist_position'] ?? ''}. We tell you if a slot opens.';
      case 'reserved':
        return 'Reserved.';
      case 'pending_confirmation':
        return 'Slot offered. Confirm it on the rewards page.';
      case 'distributed':
        return 'Handed out. Confirm you received it on the rewards page.';
      case 'received':
        return 'Received.';
      default:
        return claim['status']?.toString() ?? '';
    }
  }

  bool get _rewardsDirty {
    final Set<String> now = _picks.entries
        .where((MapEntry<String, bool> e) => e.value)
        .map((MapEntry<String, bool> e) => e.key)
        .toSet();
    return now.length != _initialTicked.length || !now.containsAll(_initialTicked);
  }

  Future<void> _saveRewards(String guildId) async {
    setState(() => _saving = true);
    final GuildRewardsService svc = GuildRewardsService();
    String? error;
    try {
      // Withdraw first so a one-reward campaign can swap to another reward.
      for (final String itemId in _initialTicked) {
        if (_picks[itemId] == true) continue;
        final Map<String, dynamic>? claim = _claimFor(itemId);
        if (claim != null && _withdrawable.contains(claim['status']?.toString())) {
          await svc.withdrawClaim(guildId, claim['id'].toString());
        }
      }
      for (final Map<String, dynamic> entry in _campaigns) {
        final String campaignId = (entry['campaign'] as Map)['id'].toString();
        for (final Map<String, dynamic> row in entry['items'] as List<Map<String, dynamic>>) {
          final String itemId = (row['item'] as Map)['id'].toString();
          if (_picks[itemId] == true && !_initialTicked.contains(itemId)) {
            await svc.claimReward(guildId: guildId, campaignId: campaignId, itemId: itemId);
          }
        }
      }
    } catch (_) {
      error = 'Could not save every choice. Try again.';
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(error ?? 'Your reward choices are saved.')));
    setState(() => _saving = false);
    await _load();
  }

  Widget _rewardsCard(Map<String, dynamic> main) {
    final String guildId = main['id']?.toString() ?? '';
    if (_rewardsFailed) {
      return const AppCard(
        child: Text('Could not load the rewards. Pull down to try again.',
            style: AppTypography.body13Secondary),
      );
    }
    if (_campaigns.isEmpty) {
      return const AppCard(
        child: Text('No rewards are open right now. Check back after the week locks.',
            style: AppTypography.body13Secondary),
      );
    }
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          const Text('Rewards this week', style: AppTypography.heading16Bold),
          const SizedBox(height: 4),
          const Text(
            'Tick the rewards you want. Leave a reward unticked and you will not get it, even if you qualify. You can change your mind until it is handed out.',
            style: AppTypography.body13SecondaryHeight,
          ),
          for (final Map<String, dynamic> entry in _campaigns) ...<Widget>[
            const SizedBox(height: 12),
            Text((entry['campaign'] as Map)['title']?.toString() ?? 'Rewards',
                style: const TextStyle(fontWeight: FontWeight.w700)),
            for (final Map<String, dynamic> row in entry['items'] as List<Map<String, dynamic>>)
              _rewardRow(entry, row),
          ],
          const SizedBox(height: 12),
          AppButton(
            label: _saving ? 'Saving...' : 'Save my choices',
            variant: AppButtonVariant.primary,
            onPressed: _saving || !_rewardsDirty ? null : () => _saveRewards(guildId),
          ),
        ],
      ),
    );
  }

  Widget _rewardRow(Map<String, dynamic> entry, Map<String, dynamic> row) {
    final Map campaign = entry['campaign'] as Map;
    final Map item = row['item'] as Map;
    final Map counts = (row['counts'] as Map?) ?? const <String, dynamic>{};
    final String itemId = item['id'].toString();
    final Map<String, dynamic>? claim = _claimFor(itemId);
    final bool locked = _isLocked(itemId);
    final int filled = <String>['reserved', 'pending_confirmation', 'distributed', 'received']
        .fold<int>(0, (int sum, String k) => sum + ((counts[k] as num?)?.toInt() ?? 0));
    final int left = ((item['quantity'] as num?)?.toInt() ?? 0) - filled;
    final String crit = criteriaText(
        item['criteria'] is Map ? Map<String, dynamic>.from(item['criteria'] as Map) : null);
    final String note = claim != null
        ? _claimNote(claim)
        : left > 0
            ? '$left of ${item['quantity']} left'
            : 'All taken, you can still join the waitlist';
    final bool multi = campaign['allow_multiple_rewards'] == true;
    return CheckboxListTile(
      contentPadding: EdgeInsets.zero,
      controlAffinity: ListTileControlAffinity.leading,
      value: _picks[itemId] ?? false,
      onChanged: locked || _saving
          ? null
          : (bool? v) => setState(() {
                if (v == true && !multi) {
                  for (final Map<String, dynamic> r in entry['items'] as List<Map<String, dynamic>>) {
                    final String other = (r['item'] as Map)['id'].toString();
                    if (other != itemId && !_isLocked(other)) _picks[other] = false;
                  }
                }
                _picks[itemId] = v ?? false;
              }),
      title: Text(item['name']?.toString() ?? 'Reward',
          style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text(crit.isEmpty ? note : '$crit - $note', style: AppTypography.caption12Muted),
    );
  }

  Future<void> _changeGuild() async {
    final String mainId = _mainGuildId(_guilds, _resolvedMainGuildId);
    final List<Map<String, dynamic>> others = _guilds
        .where((Map<String, dynamic> g) => g['approved'] == true && g['id']?.toString() != mainId)
        .toList();
    final List<Map<String, dynamic>> requestable = _guilds
        .where((Map<String, dynamic> g) => g['joined'] == true && g['approved'] != true)
        .toList();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (BuildContext ctx) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: AppSpacing.all16,
          children: <Widget>[
            const Text('Change guild', style: AppTypography.heading18Bold),
            const SizedBox(height: 4),
            const Text('Pick the guild you play in. Rewards and your roster follow it.',
                style: AppTypography.body13Secondary),
            if (others.isNotEmpty) ...<Widget>[
              const SizedBox(height: 12),
              const Text('Your guilds', style: TextStyle(fontWeight: FontWeight.w700)),
              for (final Map<String, dynamic> g in others)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(g['name']?.toString() ?? g['id'].toString()),
                  subtitle: const Text('You are accepted here'),
                  trailing: AppButton(
                    label: 'Use this guild',
                    variant: AppButtonVariant.primary,
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      _setMainGuild(g['id'].toString());
                    },
                  ),
                ),
            ],
            if (requestable.isNotEmpty) ...<Widget>[
              const SizedBox(height: 12),
              const Text('Request to join', style: TextStyle(fontWeight: FontWeight.w700)),
              for (final Map<String, dynamic> g in requestable)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(g['name']?.toString() ?? g['id'].toString()),
                  subtitle: Text(g['membershipStatus'] == 'pending'
                      ? 'Waiting for a server admin to review your request.'
                      : 'Not accepted yet. Ask the admin to accept you.'),
                  trailing: AppButton(
                    label: g['membershipStatus'] == 'pending' ? 'Waiting' : 'Request to join',
                    variant: AppButtonVariant.secondary,
                    onPressed: g['membershipStatus'] == 'pending'
                        ? null
                        : () {
                            Navigator.of(ctx).pop();
                            _requestMembership(g);
                          },
                  ),
                ),
            ],
            const SizedBox(height: 12),
            AppButton(
              label: 'Find another server',
              icon: Icons.travel_explore,
              variant: AppButtonVariant.outline,
              onPressed: () {
                Navigator.of(ctx).pop();
                ServerDiscoveryDialog.show(context);
              },
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _setMainGuild(String guildId) async {
    try {
      await ApiClient.instance
          .post('/api/guild-rewards/main-guild', body: <String, dynamic>{'guildId': guildId});
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Guild changed.')));
      await _load();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Could not change guild.')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const <Widget>[
          SkeletonLoader(width: 220, height: 24),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
        ],
      );
    }
    if (_failed) {
      return ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load your guilds',
            message: 'The server did not answer. Your membership has not changed.',
            actionLabel: 'Retry',
            onAction: _load,
          ),
        ],
      );
    }

    final Map<String, dynamic>? main = _mainGuild;
    final num? points = _weekly?['weekly_activity_table'] as num? ??
        _weekly?['last_week_activity'] as num?;
    final String rank = _weekly?['activity_rank']?.toString() ?? '';

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          Row(
            children: <Widget>[
              IconButton(
                icon: const Icon(Icons.chevron_left),
                tooltip: 'Back to Me',
                onPressed: () => context.go('/me'),
              ),
              const Expanded(
                child: Text('My guild and rewards',
                    style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
              ),
            ],
          ),
          const SizedBox(height: 4),
          const Text('Your current guild, points and rewards for this week.',
              style: AppTypography.body13Secondary),
          const SizedBox(height: 16),
          if (main == null)
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  const Text('No guild yet', style: AppTypography.heading16Bold),
                  const SizedBox(height: 8),
                  const Text(
                    'You can browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin approves your first join request.',
                    style: AppTypography.body13SecondaryHeight,
                  ),
                  const SizedBox(height: 12),
                  AppButton(
                    label: 'Choose a guild',
                    icon: Icons.search,
                    variant: AppButtonVariant.primary,
                    onPressed: _changeGuild,
                  ),
                ],
              ),
            )
          else
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      CircleAvatar(
                        radius: 24,
                        backgroundColor: AppColors.goldGlow,
                        child: Text(
                          (main['name']?.toString() ?? 'G').characters.first.toUpperCase(),
                          style: const TextStyle(
                              color: AppColors.gold, fontWeight: FontWeight.w700),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(main['name']?.toString() ?? 'Guild',
                                style: AppTypography.heading18Bold,
                                overflow: TextOverflow.ellipsis),
                            Text(
                              main['leader'] == true
                                  ? 'You lead this guild'
                                  : 'Current guild',
                              style: AppTypography.caption12Muted,
                            ),
                          ],
                        ),
                      ),
                      AppButton(
                        label: 'Edit guild',
                        icon: Icons.edit_outlined,
                        variant: AppButtonVariant.secondary,
                        onPressed: _changeGuild,
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  if (points != null)
                    Text('This week - ${points.toString()} points',
                        style: AppTypography.body13Primary),
                  if (rank.isNotEmpty)
                    Text('Rank $rank in the guild',
                        style: AppTypography.caption12Muted),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: <Widget>[
                      AppButton(
                        label: 'Upload screenshot',
                        icon: Icons.upload_outlined,
                        variant: AppButtonVariant.secondary,
                        onPressed: () => context.go('/me/guild-rewards'),
                      ),
                      AppButton(
                        label: 'Roster',
                        icon: Icons.groups_outlined,
                        variant: AppButtonVariant.outline,
                        onPressed: () => context.go('/me/guild-roster'),
                      ),
                      AppButton(
                        label: 'Public page',
                        icon: Icons.open_in_new,
                        variant: AppButtonVariant.ghost,
                        onPressed: () => _openRoster(main['id']?.toString() ?? ''),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          if (main != null) ...<Widget>[
            const SizedBox(height: 16),
            _rewardsCard(main),
          ],
          const SizedBox(height: 16),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Find a server', style: AppTypography.heading16Bold),
                const SizedBox(height: 8),
                Text(
                  'Search by guild name, then send your in-game name and a short note. An admin approves new members.'
                  '${_ign.isNotEmpty ? ' Your current IGN is $_ign.' : ''}',
                  style: AppTypography.body13SecondaryHeight,
                ),
                const SizedBox(height: 12),
                AppButton(
                  label: 'Open server discovery',
                  icon: Icons.travel_explore,
                  variant: AppButtonVariant.primary,
                  onPressed: () => ServerDiscoveryDialog.show(context),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          AppCard(
            child: ExpansionTile(
              title: const Text('What if I am not in a guild yet?'),
              childrenPadding: AppSpacing.bottom16,
              children: const <Widget>[
                Text(
                  'You can still browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin approves your first join request, usually within a day.',
                  style: AppTypography.body13SecondaryHeight,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
