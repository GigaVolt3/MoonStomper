import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../guild_rewards/reward_week.dart';

String _num(Object? value) {
  final num? n = value is num ? value : num.tryParse('$value');
  if (n == null) return '—';
  final s = n.round().toString();
  final b = StringBuffer();
  for (int i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) b.write(',');
    b.write(s[i]);
  }
  return b.toString();
}

class GuildRosterScreen extends StatefulWidget {
  const GuildRosterScreen({super.key});

  @override
  State<GuildRosterScreen> createState() => _GuildRosterScreenState();
}

class _GuildRosterScreenState extends State<GuildRosterScreen> {
  bool _loading = true;
  String? _error;
  bool _canManageGuild = false;
  bool _advanced = false;
  bool _showAll = true;
  String _period = 'weekly';
  // Public view: week being browsed (null = latest).
  String? _week;
  String? _guildId;
  String _guildName = '';
  Map<String, dynamic>? _publicData;
  Map<String, dynamic>? _advancedData;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<String?> _resolveGuildId() async {
    final dynamic res = await ApiClient.instance
        .get('/api/guild-rewards/my-guilds', useCache: false);
    if (res is! Map) {
      _canManageGuild = false;
      return null;
    }
    final guilds = (res['guilds'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final resolved = res['resolvedMainGuildId']?.toString();
    String? id;
    if (resolved != null && resolved.isNotEmpty) {
      id = resolved;
    } else {
      final approved = guilds.where((g) => g['approved'] == true).toList();
      if (approved.isNotEmpty) {
        id = approved.first['id']?.toString();
      } else if (guilds.isNotEmpty) {
        id = guilds.first['id']?.toString();
      }
    }
    Map<String, dynamic>? chosen;
    for (final g in guilds) {
      if ('${g['id']}' == id) {
        chosen = g;
        break;
      }
    }
    _canManageGuild = chosen?['leader'] == true;
    return id;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      _guildId ??= await _resolveGuildId();
      if (_guildId == null || _guildId!.isEmpty) {
        if (mounted) setState(() => _loading = false);
        return;
      }
      _advanced = _canManageGuild;
      var advancedLoaded = false;
      if (_canManageGuild && _advanced) {
        try {
          final dynamic res = await ApiClient.instance.get(
            '/api/guilds/$_guildId/activity/roster/advanced?period=$_period&include_all=${_showAll ? 1 : 0}',
            useCache: false,
          );
          advancedLoaded = true;
          if (res is Map && mounted) {
            setState(() {
              _advancedData = Map<String, dynamic>.from(res);
              _guildName = res['guild_name']?.toString() ?? _guildName;
              _loading = false;
            });
          }
        } on ApiException catch (e) {
          if (e.statusCode != 403) rethrow;
          if (mounted) {
            setState(() {
              _canManageGuild = false;
              _advanced = false;
            });
          }
        }
      }
      if (!advancedLoaded) {
        final dynamic res = await ApiClient.instance
            .get(
              _week == null
                  ? '/api/public/guilds/$_guildId/roster'
                  : '/api/public/guilds/$_guildId/roster?week=$_week',
              useCache: false,
            );
        if (res is Map && mounted) {
          setState(() {
            _publicData = Map<String, dynamic>.from(res);
            _guildName = res['guild_name']?.toString() ?? '';
            _loading = false;
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e is ApiException ? e.message : 'Could not load the roster. Try again.';
        });
      }
    }
  }

  Widget _weekPicker() {
    final data = _publicData;
    if (data == null) return const SizedBox.shrink();
    final current = data['current_week']?.toString();
    final shown = data['week_key']?.toString();
    final weeks = (data['available_weeks'] as List<dynamic>? ?? const [])
        .map((e) => e.toString())
        .toList();
    for (final String? w in <String?>[shown, current]) {
      if (w != null && !weeks.contains(w)) weeks.add(w);
    }
    weeks.sort((a, b) => b.compareTo(a));
    if (weeks.length < 2) {
      return shown == null
          ? const SizedBox.shrink()
          : Text(weekText(shown, current), style: AppTypography.label13SemiBold);
    }
    return Row(
      children: [
        const Text('Week', style: AppTypography.label13SemiBold),
        const SizedBox(width: 10),
        Expanded(
          child: DropdownButton<String>(
            isExpanded: true,
            value: shown,
            items: [
              for (final w in weeks)
                DropdownMenuItem(
                  value: w,
                  child: Text(weekText(w, current)),
                ),
            ],
            onChanged: (w) {
              if (w == null || w == shown) return;
              setState(() => _week = w);
              _load();
            },
          ),
        ),
      ],
    );
  }

  List<Map<String, dynamic>> get _members {
    final List<dynamic> raw = _canManageGuild && _advanced
        ? (_advancedData?['players'] as List<dynamic>? ?? const [])
        : (_publicData?['members'] as List<dynamic>? ?? const []);
    return raw
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const [
          SkeletonLoader(width: 180, height: 16),
          SizedBox(height: 12),
          SkeletonLoader(width: 260, height: 32),
          SizedBox(height: 16),
          SkeletonLoader(width: double.infinity, height: 90),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 220),
        ],
      );
    }
    if (_error != null) {
      return AppErrorState(
        title: 'Could not load players',
        message: _error!,
        onRetry: _load,
      );
    }
    if (_guildId == null) {
      return const EmptyState(
        icon: Icons.groups_outlined,
        title: 'No guild selected',
        message: 'Join a guild or select one in Guild rewards first.',
      );
    }
    final members = _members;
    final data = _canManageGuild && _advanced ? _advancedData : _publicData;
    final String? latest = data?['latest_week']?.toString();
    final String? shownWeek =
        (data?['week_key'] ?? data?['base_week'])?.toString();
    final String? olderWeek = latest == shownWeek ? null : latest;
    final heading =
        _canManageGuild && _advanced ? 'Advanced Roster' : 'Guild Overview';
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: [
          Text(_guildName, style: AppTypography.bodyMediumDark),
          const SizedBox(height: AppSpacing.xs),
          Text(
            _canManageGuild
                ? 'Admin view. Clean verified roster by default; tick “Show all names” to include unverified names.'
                : 'Everyone the latest screenshots read. Verified players carry a check mark; no names or UIDs are published.',
            style: AppTypography.bodyMediumDark,
          ),
          const SizedBox(height: AppSpacing.lg),
          if (_canManageGuild)
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(Icons.shield_outlined,
                          size: 18, color: AppColors.gold),
                      const SizedBox(width: 6),
                      Text(heading, style: AppTypography.label13SemiBold),
                      const Spacer(),
                      Text('ADMIN',
                          style: TextStyle(
                              fontSize: 12,
                              color: AppColors.gold,
                              fontWeight: FontWeight.w800)),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final p in const [
                        ('weekly', 'This week'),
                        ('last_week', 'Last week'),
                        ('monthly', 'Monthly'),
                        ('overall', 'Overall'),
                      ])
                        ChoiceChip(
                          label: Text(p.$2),
                          selected: _period == p.$1,
                          selectedColor: AppColors.gold.withValues(alpha: 0.25),
                          labelStyle: TextStyle(
                            color: _period == p.$1
                                ? AppColors.gold
                                : AppColors.textSecondary,
                            fontWeight: FontWeight.w600,
                          ),
                          onSelected: (_) {
                            setState(() {
                              _period = p.$1;
                            });
                            _load();
                          },
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    value: _showAll,
                    title: const Text('Show all names'),
                    subtitle: const Text(
                        'Include unregistered / OCR names. Untick for verified-only.'),
                    onChanged: (v) {
                      setState(() {
                        _showAll = v ?? false;
                      });
                      _load();
                    },
                  ),
                ],
              ),
            ),
          if (_canManageGuild && _advanced) const SizedBox(height: 12),
          if (!_canManageGuild || !_advanced) _weekPicker(),
          if (!_canManageGuild || !_advanced)
            Text(
              '${members.length} player${members.length == 1 ? '' : 's'} seen',
              style: AppTypography.bodyMediumDark,
            ),
          const SizedBox(height: 12),
          if (members.isEmpty)
            EmptyState(
              icon: Icons.groups_outlined,
              title: 'No screenshots for these dates',
              message: olderWeek == null
                  ? 'A guild screenshot is needed before the roster appears.'
                  : 'The roster fills up as members upload. The newest saved week is ${weekRangeText(olderWeek)}.',
              actionLabel: olderWeek != null && !(_canManageGuild && _advanced)
                  ? 'Show ${weekRangeText(olderWeek)}'
                  : null,
              onAction: () {
                setState(() => _week = olderWeek);
                _load();
              },
            )
          else
            ...members.map(_memberTile),
        ],
      ),
    );
  }

  Widget _memberTile(Map<String, dynamic> m) {
    final activity = _canManageGuild && _advanced
        ? (m['activity_total'] != null
            ? '${_num(m['activity_total'])} total · ${_num(m['activity_avg'])} avg'
            : '—')
        : _num(m['last_week_activity'] ?? m['weekly_activity_table']);
    final verified = m['verified'] == true;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: AppCard(
        child: InkWell(
          onTap: () => _openDetail(m),
          child: Row(
            children: [
              Container(
                width: 38,
                height: 38,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: AppColors.cardHover,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: AppColors.border),
                ),
                child: Text(
                  (m['ign']?.toString().trim().isNotEmpty == true
                          ? m['ign'].toString().trim()[0]
                          : '?')
                      .toUpperCase(),
                  style: TextStyle(
                      color: AppColors.gold, fontWeight: FontWeight.bold),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            m['ign']?.toString() ?? 'Unknown',
                            style: AppTypography.label13SemiBold,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (verified) ...[
                          const SizedBox(width: 5),
                          Icon(Icons.verified,
                              size: 15, color: AppColors.jade),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${m['position'] ?? '—'} · Lv ${m['level'] ?? '—'}'
                      '${m['weeks_tracked'] != null ? ' · ${m['weeks_tracked']} week(s)' : ''}',
                      style: AppTypography.caption12,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(activity,
                      style: const TextStyle(
                          fontWeight: FontWeight.bold, fontSize: 14)),
                  const Text('activity', style: AppTypography.caption12),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openDetail(Map<String, dynamic> m) {
    final c = m['card'] is Map
        ? Map<String, dynamic>.from(m['card'] as Map)
        : const <String, dynamic>{};
    final fields = <(String, Object?)>[
      ('Position', m['position']),
      ('Level', m['level']),
      ('Guild (in-game)', c['guild_name']),
      ('Region', c['region']),
      ('Language', c['language']),
      (
        'Days joined',
        c['days_joined_days'] != null
            ? '${c['days_joined_days']}d'
            : c['days_joined_raw']
      ),
      ('Weekly activity', c['weekly_activity_current'] ?? m['latest_activity']),
      ('Weekly treasure tokens', c['weekly_treasure_tokens']),
      ('Total treasure tokens', c['total_treasure_tokens']),
      ('Weekly clears', c['weekly_clears']),
      ('Last week clears', c['last_week_clears']),
      ('Skyward Bond', c['skyward_bond']),
      ('Highest floor', c['highest_floor']),
    ];
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.surface,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: AppSpacing.all16,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(m['ign']?.toString() ?? 'Unknown',
                        style: AppTypography.heading18Bold),
                  ),
                  if (m['verified'] == true)
                    Icon(Icons.verified, color: AppColors.jade, size: 18),
                  IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close)),
                ],
              ),
              const SizedBox(height: 8),
              for (final f in fields)
                if (f.$2 != null && '${f.$2}'.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 5),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                            child: Text(f.$1,
                                style: AppTypography.bodyMediumDark)),
                        const SizedBox(width: 10),
                        Flexible(
                          child: Text('${f.$2}',
                              textAlign: TextAlign.right,
                              style: AppTypography.body13Primary),
                        ),
                      ],
                    ),
                  ),
              if (_canManageGuild &&
                  _advanced &&
                  (m['history'] as List<dynamic>? ?? const []).isNotEmpty) ...[
                const SizedBox(height: 14),
                const Text('History', style: AppTypography.label13SemiBold),
                const SizedBox(height: 6),
                for (final raw in (m['history'] as List<dynamic>))
                  if (raw is Map)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(
                        children: [
                          Expanded(
                              child: Text('${raw['week_key']}',
                                  style: AppTypography.caption12)),
                          Text(
                            '${_num(raw['activity'])} pts · ${raw['clears'] ?? '—'} clears',
                            style: AppTypography.caption12,
                          ),
                        ],
                      ),
                    ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
