import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../guilds/server_discovery_dialog.dart';

/// Guild > My guild: current guild, points, changing guild and joining
/// another server. Rewards live on the Weekly rewards tab.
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
      final String mainId = _mainGuildId(guilds, guildRes['resolvedMainGuildId']?.toString() ?? '');
      if (mainId.isNotEmpty) {
        final dynamic statusRes = await ApiClient.instance
            .get('/api/guilds/$mainId/activity/my-status', useCache: false)
            .catchError((_) => null);
        if (statusRes is Map && statusRes['weekly'] is Map) {
          weekly = Map<String, dynamic>.from(statusRes['weekly'] as Map);
        }
      }
      if (!mounted) return;
      setState(() {
        _guilds = guilds;
        _resolvedMainGuildId = guildRes['resolvedMainGuildId']?.toString() ?? '';
        _ign = profile['game_username']?.toString() ?? '';
        _weekly = weekly;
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
            Text('Pick the guild you play in. Rewards and your roster follow it.',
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
          if (main == null)
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  const Text('No guild yet', style: AppTypography.heading16Bold),
                  const SizedBox(height: 8),
                  Text(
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
                          style: TextStyle(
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
                        label: 'Change guild',
                        icon: Icons.swap_horiz,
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
                        onPressed: () => context.go('/guild/upload'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          const SizedBox(height: 16),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Join another server', style: AppTypography.heading16Bold),
                const SizedBox(height: 8),
                Text(
                  'Search by guild name, then send your in-game name and a short note. An admin approves new members.'
                  '${_ign.isNotEmpty ? ' Your current IGN is $_ign.' : ''}',
                  style: AppTypography.body13SecondaryHeight,
                ),
                const SizedBox(height: 12),
                AppButton(
                  label: 'Find a server',
                  icon: Icons.search,
                  variant: AppButtonVariant.outline,
                  onPressed: () => ServerDiscoveryDialog.show(context),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
