import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import 'guild_rewards_service.dart';

final NumberFormat _num = NumberFormat('#,##0');

const List<String> _activeStatuses = <String>[
  'applied',
  'reserved',
  'pending_confirmation',
  'waitlisted',
  'distributed',
  'received',
];
const List<String> _pointFields = <String>['last_week_activity', 'weekly_activity_table'];

int _pointsOf(Map<String, dynamic> item) {
  final criteria = item['criteria'] is Map ? Map<String, dynamic>.from(item['criteria'] as Map) : null;
  final conditions = criteria?['conditions'] is List ? criteria!['conditions'] as List : const [];
  for (final raw in conditions) {
    final c = Map<String, dynamic>.from(raw as Map);
    if (_pointFields.contains(c['field'])) return (c['value'] as num?)?.toInt() ?? 0;
  }
  return 0;
}

int _reservedOf(Map<String, dynamic> counts) {
  return ((counts['reserved'] as num? ?? 0) +
          (counts['pending_confirmation'] as num? ?? 0) +
          (counts['distributed'] as num? ?? 0) +
          (counts['received'] as num? ?? 0))
      .toInt();
}

int _activeOf(Map<String, dynamic> counts) {
  var sum = 0;
  for (final st in _activeStatuses) {
    sum += ((counts[st] as num?) ?? 0).toInt();
  }
  return sum;
}

/// Mirror of isoWeekKeyOf() in guildRewards.js.
String _isoWeekKeyOf(DateTime date) {
  final utc = date.toUtc();
  var d = DateTime.utc(utc.year, utc.month, utc.day);
  final dayNum = (d.weekday + 6) % 7; // Monday = 0
  d = d.add(Duration(days: -dayNum + 3));
  var firstThu = DateTime.utc(d.year, 0, 4);
  final fDay = (firstThu.weekday + 6) % 7;
  firstThu = firstThu.add(Duration(days: -fDay + 3));
  final week = 1 + ((d.difference(firstThu).inDays) / 7).round();
  return '${d.year}-W${week.toString().padLeft(2, '0')}';
}

/// Next Sunday 18:00 UTC, mirroring cycleDeadlineInstant(0, '18:00', '1week', 1).
DateTime _defaultDeadline() {
  final now = DateTime.now().toUtc();
  var monday = DateTime.utc(now.year, now.month, now.day);
  monday = monday.subtract(Duration(days: (monday.weekday + 6) % 7));
  var cand = monday.add(const Duration(days: 6, hours: 18));
  if (!cand.isAfter(now)) cand = cand.add(const Duration(days: 7));
  return cand;
}

class _Entry {
  final Map<String, dynamic> campaign;
  final Map<String, dynamic> item;
  final Map<String, dynamic> counts;
  const _Entry(this.campaign, this.item, this.counts);
}

class GuildRewardsManageScreen extends StatefulWidget {
  const GuildRewardsManageScreen({super.key});

  @override
  State<GuildRewardsManageScreen> createState() => _GuildRewardsManageScreenState();
}

class _GuildRewardsManageScreenState extends State<GuildRewardsManageScreen> {
  final GuildRewardsService _svc = GuildRewardsService();

  bool _loading = true;
  bool _denied = false;
  String? _error;
  String _guildId = '';
  String _guildName = '';

  List<_Entry> _entries = <_Entry>[];
  List<Map<String, dynamic>> _claims = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _requests = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _reports = <Map<String, dynamic>>[];
  bool _showRequests = false;
  String? _busyKey;
  String _view = 'rewards';
  bool _repeatWeekly = false;
  List<Map<String, dynamic>> _weeks = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _players = <Map<String, dynamic>>[];
  String? _weekKey;
  bool _playersLoading = false;

  // Form state (non-null entry = editing, _showForm = adding or editing).
  bool _showForm = false;
  _Entry? _formEntry;
  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _qtyCtrl = TextEditingController();
  final TextEditingController _pointsCtrl = TextEditingController();
  final TextEditingController _descCtrl = TextEditingController();
  bool _showMore = false;
  DateTime _startAt = DateTime.now().toUtc();
  DateTime _deadline = _defaultDeadline();
  bool _saving = false;
  String _qualifyText = '';
  Timer? _qualifyTimer;
  int _qualifySeq = 0;

  @override
  void initState() {
    super.initState();
    _pointsCtrl.addListener(_onPointsChanged);
    _load();
  }

  @override
  void dispose() {
    _qualifyTimer?.cancel();
    _pointsCtrl.removeListener(_onPointsChanged);
    _nameCtrl.dispose();
    _qtyCtrl.dispose();
    _pointsCtrl.dispose();
    _descCtrl.dispose();
    super.dispose();
  }

  void _onPointsChanged() {
    if (!_showForm) return;
    final entry = _formEntry;
    if (entry != null && _activeOf(entry.counts) > 0) return; // locked
    _qualifyTimer?.cancel();
    _qualifyTimer = Timer(const Duration(milliseconds: 300), _refreshQualify);
  }

  Future<void> _refreshQualify() async {
    final points = int.tryParse(_pointsCtrl.text.trim());
    if (points == null || points < 0 || _guildId.isEmpty) {
      if (mounted) setState(() => _qualifyText = '');
      return;
    }
    final seq = ++_qualifySeq;
    try {
      final res = await _svc.previewEligible(_guildId, <String, dynamic>{
        'logic': 'AND',
        'conditions': [
          <String, dynamic>{'field': 'last_week_activity', 'op': '>=', 'value': points},
        ],
      });
      if (!mounted || seq != _qualifySeq) return;
      final eligible = (res['eligible'] as num?)?.toInt() ?? 0;
      setState(() => _qualifyText = '$eligible member${eligible == 1 ? '' : 's'} qualify');
    } catch (_) {
      if (!mounted || seq != _qualifySeq) return;
      setState(() => _qualifyText = '');
    }
  }

  Future<void> _load() async {
    if (mounted) setState(() => _loading = true);
    try {
      final ctrl = GuildController.instance;
      if (ctrl.currentGuild == null && ctrl.guilds.isEmpty) {
        await ctrl.fetchGuilds();
      }
      final guild = ctrl.currentGuild;
      _guildId = guild?.id ?? '';
      _guildName = guild?.name ?? '';
      if (_guildId.isEmpty) {
        if (!mounted) return;
        setState(() {
          _loading = false;
          _error = 'No guild selected. Choose a guild first, then come back.';
        });
        return;
      }

      // Leader gate: server says so (memberships list succeeds) or the
      // signed-in user is a global admin (same rule guild-admin uses).
      var isLeader = AuthController.instance.user?.isAdmin ?? false;
      List<Map<String, dynamic>> requests = <Map<String, dynamic>>[];
      try {
        final res = await _svc.listMemberships(_guildId, status: 'pending');
        isLeader = true;
        final list = res['memberships'];
        if (list is List) {
          requests = list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        }
      } catch (_) {}
      if (!isLeader) {
        if (!mounted) return;
        setState(() {
          _loading = false;
          _denied = true;
        });
        return;
      }

      final campaigns = <Map<String, dynamic>>[];
      for (final st in ['draft', 'open', 'distributing']) {
        try {
          final res = await _svc.listCampaigns(_guildId, status: st);
          final list = res['campaigns'];
          if (list is List) {
            campaigns.addAll(list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)));
          }
        } catch (_) {}
      }

      final entries = <_Entry>[];
      final claims = <Map<String, dynamic>>[];
      for (final c in campaigns) {
        Map<String, dynamic> detail;
        try {
          detail = await _svc.getCampaign(_guildId, '${c['id']}');
        } catch (_) {
          continue;
        }
        final items = detail['items'];
        if (items is List) {
          for (final raw in items) {
            if (raw is Map) {
              final m = Map<String, dynamic>.from(raw);
              final item = m['item'] is Map ? Map<String, dynamic>.from(m['item'] as Map) : m;
              if (item['status'] == 'closed') continue;
              final counts = m['counts'] is Map ? Map<String, dynamic>.from(m['counts'] as Map) : <String, dynamic>{};
              entries.add(_Entry(c, item, counts));
            }
          }
        }
        final detailClaims = detail['claims'];
        if (detailClaims is List) {
          for (final raw in detailClaims) {
            if (raw is Map) {
              final cl = Map<String, dynamic>.from(raw);
              cl['campaign_id'] ??= c['id'];
              claims.add(cl);
            }
          }
        }
      }

      // R6/G10: only flagged / awaiting / rejected reports need a spot-check.
      final reports = <Map<String, dynamic>>[];
      try {
        final res = await _svc.listReports(_guildId, limit: 100);
        final list = res['reports'];
        if (list is List) {
          for (final raw in list) {
            if (raw is! Map) continue;
            final r = Map<String, dynamic>.from(raw);
            if (const ['flagged', 'awaiting_confirm', 'rejected'].contains('${r['status'] ?? ''}')) {
              reports.add(r);
            }
          }
        }
      } catch (_) {}

      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = null;
        _denied = false;
        _entries = entries;
        _claims = claims;
        _requests = requests;
        _reports = reports.take(8).toList();
        _showForm = false;
        _formEntry = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : 'Couldn\'t load rewards.';
      });
    }
  }

  Future<void> _busy(String key, Future<void> Function() fn, String okMsg) async {
    setState(() => _busyKey = key);
    try {
      await fn();
      if (!mounted) return;
      if (okMsg.isNotEmpty) showAppSnackBar(context, okMsg);
      await _load();
    } catch (e) {
      if (!mounted) return;
      showAppSnackBar(context, e is ApiException ? e.message : 'Something went wrong. Try again.', isError: true);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  String _reportWho(Map<String, dynamic> report) {
    final v = report['verification'] is Map
        ? Map<String, dynamic>.from(report['verification'] as Map)
        : <String, dynamic>{};
    final ign = '${v['claimed_ign'] ?? ''}'.trim();
    if (ign.isNotEmpty) return ign;
    final by = '${report['submitted_by'] ?? ''}'.trim();
    return by.isNotEmpty ? by : 'Unknown player';
  }

  String _reportReasons(Map<String, dynamic> report) {
    final v = report['verification'] is Map
        ? Map<String, dynamic>.from(report['verification'] as Map)
        : <String, dynamic>{};
    final reasons = v['reasons'];
    if (reasons is! List) return '';
    return reasons.map((e) => '$e'.replaceAll('_', ' ')).join(', ');
  }

  // R6/G10: report detail with the stored screenshot + re-OCR. Existing
  // endpoints only; no download or share action is offered.
  Future<void> _openReport(Map<String, dynamic> report) async {
    final reportId = '${report['id'] ?? ''}';
    if (reportId.isEmpty) return;
    Uint8List? image;
    String? imageError;
    try {
      image = await _svc.getReportImage(_guildId, reportId);
    } catch (e) {
      imageError = e is ApiException ? e.message : 'Could not load the screenshot.';
    }
    if (!mounted) return;
    String reocrText = '';
    bool reocrBusy = false;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Dialog(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 900, maxHeight: 760),
            child: Padding(
              padding: AppSpacing.all16,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${_reportWho(report)} · ${report['status'] ?? ''}',
                          style: AppTypography.titleMediumDark,
                        ),
                      ),
                      IconButton(
                        tooltip: 'Close',
                        onPressed: () => Navigator.of(ctx).pop(),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  if (_reportReasons(report).isNotEmpty) ...[
                    Text(_reportReasons(report), style: AppTypography.bodyMediumDark),
                    const SizedBox(height: AppSpacing.sm),
                  ],
                  Expanded(
                    child: image != null
                        ? InteractiveViewer(
                            child: Image.memory(
                              image,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => const Center(
                                child: Text('The screenshot could not be shown.', style: AppTypography.bodyMediumDark),
                              ),
                            ),
                          )
                        : Center(
                            child: Text(
                              imageError ?? 'No screenshot is stored for this report.',
                              style: AppTypography.bodyMediumDark,
                              textAlign: TextAlign.center,
                            ),
                          ),
                  ),
                  if (reocrText.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(reocrText, style: AppTypography.bodyMediumDark),
                  ],
                  const SizedBox(height: AppSpacing.md),
                  AppButton(
                    label: 'Re-OCR',
                    variant: AppButtonVariant.secondary,
                    isLoading: reocrBusy,
                    onPressed: reocrBusy
                        ? null
                        : () async {
                            setLocal(() {
                              reocrBusy = true;
                              reocrText = '';
                            });
                            String message;
                            try {
                              final res = await _svc.auditReocr(_guildId, reportId);
                              final audit = res['audit'] is Map
                                  ? Map<String, dynamic>.from(res['audit'] as Map)
                                  : <String, dynamic>{};
                              final status = '${audit['status'] ?? ''}';
                              if (status == 'match') {
                                message = 'Re-OCR matched the stored rows.';
                              } else if (status == 'mismatch') {
                                final n = audit['mismatches'] is List
                                    ? (audit['mismatches'] as List).length
                                    : 0;
                                message = 'Re-OCR found $n difference${n == 1 ? '' : 's'} in the stored rows.';
                              } else if (status == 'image_unavailable') {
                                message = 'No original image is stored for this report.';
                              } else {
                                message = 'Re-OCR could not read this screenshot again.';
                              }
                            } catch (e) {
                              message = e is ApiException ? e.message : 'Re-OCR failed. Try again.';
                            }
                            if (!ctx.mounted) return;
                            setLocal(() {
                              reocrBusy = false;
                              reocrText = message;
                            });
                          },
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _openAdd() {
    setState(() {
      _showForm = true;
      _formEntry = null;
      _nameCtrl.text = '';
      _qtyCtrl.text = '5';
      _pointsCtrl.text = '5000';
      _descCtrl.text = '';
      _showMore = false;
      _repeatWeekly = false;
      _startAt = DateTime.now().toUtc();
      _deadline = _defaultDeadline();
      _qualifyText = '';
    });
    _onPointsChanged();
  }

  void _openEdit(_Entry entry) {
    setState(() {
      _showForm = true;
      _formEntry = entry;
      _nameCtrl.text = '${entry.item['name'] ?? ''}';
      _qtyCtrl.text = '${entry.item['quantity'] ?? 5}';
      _pointsCtrl.text = '${_pointsOf(entry.item)}';
      _descCtrl.text = '${entry.item['description'] ?? ''}';
      _showMore = false;
      final opensAt = entry.campaign['opens_at'];
      final closesAt = entry.campaign['closes_at'];
      _startAt = opensAt is num
          ? DateTime.fromMillisecondsSinceEpoch(opensAt.toInt(), isUtc: true)
          : DateTime.now().toUtc();
      _deadline = closesAt is num
          ? DateTime.fromMillisecondsSinceEpoch(closesAt.toInt(), isUtc: true)
          : _defaultDeadline();
      _qualifyText = '';
    });
  }

  void _closeForm() {
    setState(() {
      _showForm = false;
      _formEntry = null;
    });
  }

  Future<void> _openPlayers() async {
    setState(() {
      _view = 'players';
      _showForm = false;
    });
    await _loadPlayerWeeks();
  }

  Future<void> _loadPlayerWeeks() async {
    if (_guildId.isEmpty) return;
    setState(() => _playersLoading = true);
    try {
      final res = await _svc.listActivityWeeks(_guildId);
      final raw = res['weeks'];
      final weeks = raw is List
          ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : <Map<String, dynamic>>[];
      String? week = _weekKey;
      if (week == null || !weeks.any((w) => '${w['week_key']}' == week)) {
        final withPlayers = weeks.where((w) => ((w['players'] as num?) ?? 0) > 0);
        week = weeks.isEmpty
            ? null
            : '${(withPlayers.isNotEmpty ? withPlayers.first : weeks.first)['week_key']}';
      }
      if (!mounted) return;
      setState(() {
        _weeks = weeks;
        _weekKey = week;
      });
      await _loadPlayersForWeek();
    } catch (e) {
      if (!mounted) return;
      setState(() => _playersLoading = false);
      showAppSnackBar(context, e is ApiException ? e.message : 'Could not load players.', isError: true);
    }
  }

  Future<void> _loadPlayersForWeek() async {
    final week = _weekKey;
    if (_guildId.isEmpty || week == null) {
      if (mounted) setState(() => _playersLoading = false);
      return;
    }
    setState(() => _playersLoading = true);
    try {
      final res = await _svc.listActivityPlayers(_guildId, weekKey: week);
      final raw = res['players'];
      if (!mounted) return;
      setState(() {
        _players = raw is List
            ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
            : <Map<String, dynamic>>[];
        _playersLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _playersLoading = false);
      showAppSnackBar(context, e is ApiException ? e.message : 'Could not load players.', isError: true);
    }
  }

  Widget _viewToggle() {
    return Row(
      children: <Widget>[
        AppButton(
          label: 'Rewards',
          variant: _view == 'rewards' ? AppButtonVariant.primary : AppButtonVariant.secondary,
          onPressed: () => setState(() => _view = 'rewards'),
        ),
        const SizedBox(width: AppSpacing.sm),
        AppButton(
          label: 'Players',
          variant: _view == 'players' ? AppButtonVariant.primary : AppButtonVariant.secondary,
          onPressed: _openPlayers,
        ),
      ],
    );
  }

  Widget _playersView() {
    return RefreshIndicator(
      onRefresh: _loadPlayerWeeks,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  _header('Players'),
                  const SizedBox(height: AppSpacing.md),
                  _viewToggle(),
                  const SizedBox(height: AppSpacing.md),
                  if (_weeks.isNotEmpty)
                    DropdownButtonFormField<String>(
                      initialValue: _weekKey,
                      decoration: const InputDecoration(labelText: 'Week'),
                      items: _weeks
                          .map((w) => DropdownMenuItem<String>(
                                value: '${w['week_key']}',
                                child: Text(
                                  'Week ${w['week_key']} · ${w['players'] ?? 0} player${((w['players'] as num?) ?? 0) == 1 ? '' : 's'}${w['locked'] == true ? ' · closed' : ''}',
                                ),
                              ))
                          .toList(),
                      onChanged: (value) {
                        if (value == null) return;
                        setState(() => _weekKey = value);
                        _loadPlayersForWeek();
                      },
                    ),
                  const SizedBox(height: AppSpacing.md),
                  if (_playersLoading)
                    const Center(child: Padding(
                      padding: EdgeInsets.all(24),
                      child: CircularProgressIndicator(),
                    ))
                  else if (_players.isEmpty)
                    const AppCard(
                      child: Text(
                        'No players for this week yet. Players appear after members upload screenshots.',
                        style: AppTypography.bodyMediumDark,
                      ),
                    )
                  else
                    for (final p in _players) ...<Widget>[
                      AppCard(
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  Text(
                                    '${p['ign_registered'] ?? p['ign'] ?? p['name'] ?? p['user_id'] ?? 'Player'}',
                                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                                  ),
                                  const SizedBox(height: AppSpacing.xxs),
                                  Text(
                                    '${(p['last_week_activity'] ?? p['weekly_activity_table'] ?? 0)} points · ${p['membershipStatus'] ?? p['status'] ?? 'registered'}',
                                    style: AppTypography.bodyMediumDark,
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.sm),
                    ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _save() async {
    final name = _nameCtrl.text.trim();
    final qty = int.tryParse(_qtyCtrl.text.trim());
    final points = int.tryParse(_pointsCtrl.text.trim());
    final editing = _formEntry;
    final minQty = editing == null ? 1 : _reservedOf(editing.counts);
    final effectiveMin = minQty < 1 ? 1 : minQty;
    if (name.isEmpty) {
      showAppSnackBar(context, 'Enter a reward name.', isError: true);
      return;
    }
    if (qty == null || qty < effectiveMin) {
      showAppSnackBar(context, 'How many must be at least $effectiveMin.', isError: true);
      return;
    }
    if (points == null || points < 0) {
      showAppSnackBar(context, 'Enter the minimum points.', isError: true);
      return;
    }
    if (!_deadline.isAfter(_startAt)) {
      showAppSnackBar(context, 'Event end must be after event start.', isError: true);
      return;
    }

    setState(() => _saving = true);
    try {
      if (editing != null) {
        final locked = _activeOf(editing.counts) > 0;
        final patch = <String, dynamic>{'name': name, 'quantity': qty};
        if (!locked) {
          final criteria = editing.item['criteria'] is Map
              ? Map<String, dynamic>.from(editing.item['criteria'] as Map)
              : <String, dynamic>{};
          final conditionsRaw = criteria['conditions'];
          final conditions = conditionsRaw is List
              ? conditionsRaw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
              : <Map<String, dynamic>>[];
          final idx = conditions.indexWhere((c) => _pointFields.contains(c['field']));
          if (idx >= 0) {
            conditions[idx] = <String, dynamic>{...conditions[idx], 'value': points};
          } else {
            conditions.insert(0, <String, dynamic>{'field': 'last_week_activity', 'op': '>=', 'value': points});
          }
          patch['criteria'] = <String, dynamic>{
            'logic': criteria['logic'] ?? 'AND',
            'conditions': conditions,
          };
        }
        await _svc.updateItem(_guildId, '${editing.campaign['id']}', '${editing.item['id']}', patch);
        await _svc.updateCampaign(_guildId, '${editing.campaign['id']}', <String, dynamic>{
          'opensAt': _startAt.millisecondsSinceEpoch,
          'closesAt': _deadline.millisecondsSinceEpoch,
        });
        if (!mounted) return;
        showAppSnackBar(context, 'Reward and event dates updated.');
      } else {
        final item = <String, dynamic>{
          'name': name,
          'quantity': qty,
          'criteria': <String, dynamic>{
            'logic': 'AND',
            'conditions': [
              <String, dynamic>{'field': 'last_week_activity', 'op': '>=', 'value': points},
            ],
          },
          if (_descCtrl.text.trim().isNotEmpty) 'description': _descCtrl.text.trim(),
        };
        if (_repeatWeekly) {
          final first = _startAt.add(const Duration(days: 7));
          final durationHours = _deadline.isAfter(_startAt)
              ? (_deadline.difference(_startAt).inMinutes / 60.0)
              : 168.0;
          final String runTime =
              '${first.hour.toString().padLeft(2, '0')}:${first.minute.toString().padLeft(2, '0')}';
          await _svc.createSchedule(_guildId, <String, dynamic>{
            'name': 'Repeating rewards',
            'recurrence_type': 'weekly',
            'recurrence_interval': 1,
            'timezone': 'UTC',
            'start_at': first.toIso8601String(),
            'run_time': runTime,
            'duration_hours': durationHours <= 0 ? 168.0 : durationHours,
            'auto_open': true,
            'allow_multiple_rewards': true,
            'dataset_week_offset_weeks': -1,
            'submission_deadline_weekday': 0,
            'submission_deadline_time': '18:00',
            'submission_deadline_timezone': 'UTC',
            'items': <Map<String, dynamic>>[item],
          });
          if (!mounted) return;
          setState(() {
            _saving = false;
            _repeatWeekly = false;
          });
          showAppSnackBar(context, 'Repeating reward created. It opens every week at the same start and end time.');
          await _load();
          return;
        }
        // Lock this week's screenshots first, then reward the week they
        // describe (same order as the website). Falls back to last week.
        var target = _isoWeekKeyOf(DateTime.now().subtract(const Duration(days: 7)));
        try {
          final built = await _svc.buildLock(_guildId, weekKey: _isoWeekKeyOf(DateTime.now()));
          final weeks = (built['targets'] is List ? built['targets'] as List : const <dynamic>[])
              .whereType<Map>()
              .map((t) => '${t['week_key'] ?? ''}')
              .where((w) => w.isNotEmpty)
              .toList()
            ..sort();
          if (weeks.isNotEmpty) target = weeks.last;
        } catch (_) {}
        final listData = await _svc.listCampaigns(_guildId);
        final all = listData['campaigns'] is List
            ? (listData['campaigns'] as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
            : <Map<String, dynamic>>[];
        Map<String, dynamic>? existing;
        for (final c in all) {
          if ('${c['week_key']}' == target && const ['draft', 'open'].contains('${c['status']}')) {
            existing = c;
            break;
          }
        }
        String campaignId;
        if (existing == null) {
          final res = await _svc.createCampaign(_guildId, <String, dynamic>{
            'title': 'Guild Rewards',
            'weekKey': target,
            'opensAt': _startAt.millisecondsSinceEpoch,
            'closesAt': _deadline.millisecondsSinceEpoch,
            'allowMultipleRewards': true,
            'items': [item],
          });
          campaignId = '${(res['campaign'] as Map?)?['id'] ?? ''}';
        } else {
          campaignId = '${existing['id']}';
          final dates = <String, dynamic>{};
          final existingOpens = existing['opens_at'];
          if (existingOpens is! num || existingOpens.toInt() != _startAt.millisecondsSinceEpoch) {
            dates['opensAt'] = _startAt.millisecondsSinceEpoch;
          }
          final existingCloses = existing['closes_at'];
          if (existingCloses is! num || existingCloses.toInt() != _deadline.millisecondsSinceEpoch) {
            dates['closesAt'] = _deadline.millisecondsSinceEpoch;
          }
          if (dates.isNotEmpty) {
            await _svc.updateCampaign(_guildId, campaignId, dates);
          }
          await _svc.addItem(_guildId, campaignId, item);
        }
        var opened = false;
        if (campaignId.isNotEmpty) {
          try {
            await _svc.openCampaign(_guildId, campaignId);
            opened = true;
          } catch (_) {}
        }
        if (!mounted) return;
        showAppSnackBar(
          context,
          opened ? 'Reward added and now open for members.' : 'Reward added as a draft. Open the week from Close week when you are ready.',
        );
      }
      setState(() => _saving = false);
      if (mounted) await _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      showAppSnackBar(context, e is ApiException ? e.message : 'Could not save. Try again.', isError: true);
    }
  }

  Widget _header(String title) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(_guildName.isEmpty ? 'Leader' : '$_guildName · Leader', style: AppTypography.bodyMediumDark),
        Text(title, style: AppTypography.displayLargeDark),
      ],
    );
  }

  Widget _stepLine() {
    final toGive = _claims.where((c) => c['status'] == 'reserved').length;
    final step = toGive > 0 ? 3 : (_entries.isNotEmpty ? 2 : 1);
    Widget seg(int n, String label) {
      final text = step > n ? '\u2713 $label' : (step == n ? '$n $label' : label);
      return Text(
        text,
        style: TextStyle(
          fontSize: 13,
          fontWeight: step == n ? FontWeight.bold : FontWeight.normal,
          color: step == n ? AppColors.gold : AppColors.textSecondaryDark,
        ),
      );
    }

    return Row(
      children: [
        seg(1, 'Add rewards'),
        const SizedBox(width: 16),
        seg(2, 'Close week'),
        const SizedBox(width: 16),
        seg(3, 'Hand out'),
      ],
    );
  }

  Widget _form() {
    final entry = _formEntry;
    final editing = entry != null;
    final locked = editing && _activeOf(entry.counts) > 0;
    final minQty = editing ? _reservedOf(entry.counts) : 1;
    return ListView(
      padding: AppSpacing.all16,
      children: [
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _header(editing ? 'Edit reward' : 'Add reward'),
                const SizedBox(height: AppSpacing.lg),
                TextField(
                  controller: _nameCtrl,
                  decoration: const InputDecoration(labelText: 'Reward name'),
                ),
                const SizedBox(height: AppSpacing.md),
                TextField(
                  controller: _qtyCtrl,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: editing && minQty > 0 ? 'How many (at least $minQty, already reserved)' : 'How many',
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                TextField(
                  controller: _pointsCtrl,
                  keyboardType: TextInputType.number,
                  enabled: !locked,
                  decoration: InputDecoration(
                    labelText: locked ? 'Minimum points (locked)' : 'Minimum points',
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                if (locked)
                  const Text(
                    "Points can't change once someone has reserved. Copy the reward to use a new rule.",
                    style: AppTypography.bodyMediumDark,
                  )
                else if (_qualifyText.isNotEmpty)
                  Text(_qualifyText, style: const TextStyle(color: AppColors.jade, fontSize: 13)),
                const SizedBox(height: AppSpacing.md),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Event start'),
                  subtitle: Text(DateFormat('EEE, MMM d, h:mm a').format(_startAt.toLocal())),
                  trailing: const Icon(Icons.calendar_month),
                  onTap: _pickStart,
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Event end'),
                  subtitle: Text(DateFormat('EEE, MMM d, h:mm a').format(_deadline.toLocal())),
                  trailing: const Icon(Icons.calendar_month),
                  onTap: _pickDeadline,
                ),
                if (!editing) ...[
                  const SizedBox(height: AppSpacing.md),
                  SizedBox(
                    width: double.infinity,
                    child: AppButton(
                      label: 'More options',
                      variant: AppButtonVariant.secondary,
                      onPressed: () => setState(() => _showMore = !_showMore),
                    ),
                  ),
                  if (_showMore) ...[
                    const SizedBox(height: AppSpacing.md),
                    TextField(
                      controller: _descCtrl,
                      decoration: const InputDecoration(labelText: 'Description'),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Repeat every week'),
                      subtitle: const Text('Creates a weekly schedule that auto-opens a campaign at the same start and end time you picked above.'),
                      value: _repeatWeekly,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() => _repeatWeekly = v),
                    ),
                  ],
                ],
                const SizedBox(height: AppSpacing.lg),
                SizedBox(
                  width: double.infinity,
                  child: AppButton(
                    label: editing ? 'Save changes' : 'Save reward',
                    variant: AppButtonVariant.primary,
                    isLoading: _saving,
                    onPressed: _saving ? null : _save,
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                SizedBox(
                  width: double.infinity,
                  child: AppButton(
                    label: 'Cancel',
                    variant: AppButtonVariant.secondary,
                    onPressed: _saving ? null : _closeForm,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<DateTime?> _pickDateTime(DateTime current) async {
    final date = await showDatePicker(
      context: context,
      initialDate: current.toLocal(),
      firstDate: DateTime.now().subtract(const Duration(days: 365)),
      lastDate: DateTime.now().add(const Duration(days: 366)),
    );
    if (date == null || !mounted) return null;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(current.toLocal()),
    );
    if (time == null || !mounted) return null;
    return DateTime(date.year, date.month, date.day, time.hour, time.minute).toUtc();
  }

  Future<void> _pickStart() async {
    final picked = await _pickDateTime(_startAt);
    if (picked == null || !mounted) return;
    setState(() => _startAt = picked);
  }

  Future<void> _pickDeadline() async {
    final picked = await _pickDateTime(_deadline);
    if (picked == null || !mounted) return;
    setState(() => _deadline = picked);
  }

  Widget _list() {
    final toGive = _claims.where((c) => c['status'] == 'reserved').toList();
    final given = _claims.where((c) => const ['distributed', 'received'].contains('${c['status']}')).length;
    String nameOf(Object? id) {
      for (final e in _entries) {
        if ('${e.item['id']}' == '$id') return '${e.item['name'] ?? 'Reward'}';
      }
      return 'Reward';
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: [
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _header('Rewards'),
                  const SizedBox(height: AppSpacing.md),
                  _stepLine(),
                  const SizedBox(height: AppSpacing.lg),
                  if (_requests.isNotEmpty) ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '${_requests.length} member${_requests.length == 1 ? '' : 's'} waiting to join',
                                  style: AppTypography.label13SemiBold,
                                ),
                              ),
                              AppButton(
                                label: 'Review',
                                variant: AppButtonVariant.secondary,
                                onPressed: () => setState(() => _showRequests = !_showRequests),
                              ),
                            ],
                          ),
                          if (_showRequests) ...[
                            const SizedBox(height: AppSpacing.md),
                            for (final m in _requests)
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: 6),
                                child: Row(
                                  children: [
                                    Expanded(child: Text('${m['ign_snapshot'] ?? m['user_id'] ?? ''}')),
                                    AppButton(
                                      label: 'Accept',
                                      variant: AppButtonVariant.primary,
                                      isLoading: _busyKey == 'review-${m['user_id']}-1',
                                      onPressed: _busyKey != null
                                          ? null
                                          : () => _busy('review-${m['user_id']}-1', () async {
                                                await _svc.reviewMembership(_guildId, '${m['user_id']}', approve: true);
                                              }, 'Member accepted.'),
                                    ),
                                    const SizedBox(width: AppSpacing.sm),
                                    AppButton(
                                      label: 'Reject',
                                      variant: AppButtonVariant.secondary,
                                      isLoading: _busyKey == 'review-${m['user_id']}-0',
                                      onPressed: _busyKey != null
                                          ? null
                                          : () => _busy('review-${m['user_id']}-0', () async {
                                                await _svc.reviewMembership(_guildId, '${m['user_id']}', approve: false);
                                              }, 'Request rejected.'),
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(height: AppSpacing.lg),
                  ],
                  if (_reports.isNotEmpty) ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text('Screenshots to check', style: AppTypography.titleMediumDark),
                          const SizedBox(height: AppSpacing.xs),
                          const Text(
                            'Flagged or waiting reports. Open the image to spot-check it; Re-OCR re-reads the saved file.',
                            style: AppTypography.bodyMediumDark,
                          ),
                          const SizedBox(height: AppSpacing.md),
                          for (final r in _reports)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text('${_reportWho(r)} · ${r['status'] ?? ''}', style: AppTypography.label13SemiBold),
                                        if (_reportReasons(r).isNotEmpty)
                                          Text(_reportReasons(r), style: AppTypography.bodyMediumDark),
                                      ],
                                    ),
                                  ),
                                  AppButton(
                                    label: 'View',
                                    variant: AppButtonVariant.secondary,
                                    onPressed: () => _openReport(r),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: AppSpacing.lg),
                  ],
                  _viewToggle(),
                  const SizedBox(height: AppSpacing.md),
                  SizedBox(
                    width: double.infinity,
                    child: AppButton(
                      label: '+ Add reward',
                      variant: AppButtonVariant.primary,
                      onPressed: _openAdd,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  if (_entries.isEmpty)
                    const AppCard(
                      child: Text('No rewards yet. Add your first reward to get started.', style: AppTypography.bodyMediumDark),
                    )
                  else
                    for (final e in _entries) ...[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              '${e.item['name'] ?? ''}${e.item['status'] == 'paused' ? ' · Paused' : ''}',
                              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: AppSpacing.xxs),
                            Text(
                              '${_num.format(_pointsOf(e.item))} points · ${_reservedOf(e.counts)} of ${e.item['quantity'] ?? 0} reserved',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.md),
                            Row(
                              children: [
                                Expanded(
                                  child: AppButton(
                                    label: 'Edit',
                                    variant: AppButtonVariant.secondary,
                                    onPressed: () => _openEdit(e),
                                  ),
                                ),
                                const SizedBox(width: AppSpacing.sm),
                                Expanded(
                                  child: AppButton(
                                    label: 'Copy',
                                    variant: AppButtonVariant.secondary,
                                    isLoading: _busyKey == 'copy-${e.item['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _busy('copy-${e.item['id']}', () async {
                                              await _svc.addItem(_guildId, '${e.campaign['id']}', <String, dynamic>{
                                                'name': e.item['name'],
                                                'quantity': e.item['quantity'],
                                                'criteria': e.item['criteria'],
                                                if ('${e.item['description'] ?? ''}'.isNotEmpty) 'description': e.item['description'],
                                              });
                                            }, 'Reward copied.'),
                                  ),
                                ),
                                const SizedBox(width: AppSpacing.sm),
                                Expanded(
                                  child: AppButton(
                                    label: e.item['status'] == 'paused' ? 'Resume' : 'Pause',
                                    variant: AppButtonVariant.secondary,
                                    isLoading: _busyKey == 'pause-${e.item['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _busy('pause-${e.item['id']}', () async {
                                              await _svc.updateItem(_guildId, '${e.campaign['id']}', '${e.item['id']}', <String, dynamic>{
                                                'status': e.item['status'] == 'paused' ? 'active' : 'paused',
                                              });
                                            }, ''),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                  const SizedBox(height: AppSpacing.lg),
                  const Text('Hand out rewards', style: AppTypography.titleLargeDark),
                  const SizedBox(height: AppSpacing.xs),
                  Text('$given of ${given + toGive.length} given', style: AppTypography.bodyMediumDark),
                  const SizedBox(height: AppSpacing.md),
                  if (toGive.isEmpty)
                    const Text('No reserved rewards to hand out yet.', style: AppTypography.bodyMediumDark)
                  else
                    for (final c in toGive) ...[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              '${c['ign_registered'] ?? c['user_id'] ?? ''}',
                              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: AppSpacing.xxs),
                            Text(nameOf(c['reward_item_id']), style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            Row(
                              children: [
                                Expanded(
                                  child: AppButton(
                                    label: 'Mark as given',
                                    variant: AppButtonVariant.primary,
                                    isLoading: _busyKey == 'give-${c['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _busy('give-${c['id']}', () async {
                                              await _svc.distribute(_guildId, '${c['id']}');
                                            }, 'Marked as given.'),
                                  ),
                                ),
                                const SizedBox(width: AppSpacing.sm),
                                Expanded(
                                  child: AppButton(
                                    label: 'Release',
                                    variant: AppButtonVariant.secondary,
                                    isLoading: _busyKey == 'release-${c['id']}',
                                    onPressed: _busyKey != null ? null : () => _confirmRelease(c),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                  const SizedBox(height: AppSpacing.section),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmRelease(Map<String, dynamic> claim) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Release this reward?'),
        content: const Text('The next player on the waitlist gets it.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Release')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _busy('release-${claim['id']}', () async {
      await _svc.release(_guildId, '${claim['id']}');
    }, 'Released.');
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const [
          SkeletonLoader(width: 180, height: 14),
          SizedBox(height: 12),
          SkeletonLoader(width: 200, height: 32),
          SizedBox(height: 16),
          SkeletonLoader(width: double.infinity, height: 48),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
        ],
      );
    }
    if (_denied) {
      return const EmptyState(
        icon: Icons.lock_outline,
        title: 'Rewards',
        message: 'Only guild leaders can manage rewards.',
      );
    }
    if (_error != null && _entries.isEmpty) {
      return EmptyState(
        icon: Icons.card_giftcard,
        title: 'Rewards',
        message: _error!,
        actionLabel: _error!.contains('No guild') ? null : 'Retry',
        onAction: _error!.contains('No guild') ? null : _load,
      );
    }
    if (_showForm) return _form();
    if (_view == 'players') return _playersView();
    return _list();
  }
}
