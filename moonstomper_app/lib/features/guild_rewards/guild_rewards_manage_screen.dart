import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../widgets/owned_controllers.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../notifications/date_sort.dart';
import 'guild_rewards_service.dart';
import 'reward_week.dart';

final NumberFormat _num = NumberFormat('#,##0');

const List<String> _activeStatuses = <String>[
  'applied',
  'reserved',
  'pending_confirmation',
  'waitlisted',
  'distributed',
  'received',
];
const List<String> _pointFields = <String>[
  'last_week_activity',
  'weekly_activity_table'
];
const List<String> _goneClaims = <String>[
  'released',
  'expired',
  'disqualified'
];
const List<String> _givenClaims = <String>['distributed', 'received'];
const List<String> _givableClaims = <String>[
  'reserved',
  'pending_confirmation',
  'applied',
  'waitlisted',
  'not_eligible',
];
const List<String> _claimDateKeys = <String>[
  'claimed_at',
  'claimedAt',
  'created_at',
  'createdAt',
  'updated_at',
  'updatedAt',
];

String claimLabelFor(String status, [Object? claim]) {
  if (status == 'applied' && claim is Map) {
    final snapshot = claim['eligibility_snapshot'];
    if (snapshot is Map && snapshot['requires_leader_confirmation'] == true) {
      return 'Needs leader check';
    }
  }
  switch (status) {
    case 'reserved':
      return 'Qualifies';
    case 'pending_confirmation':
      return 'Slot offered';
    case 'applied':
      return 'Registered';
    case 'waitlisted':
      return 'Waitlist';
    case 'not_eligible':
      return 'Not qualified yet';
    case 'distributed':
      return 'Given';
    case 'received':
      return 'Received';
    default:
      return status.isEmpty ? 'Unknown' : status.replaceAll('_', ' ');
  }
}

AppBadgeVariant _claimVariant(String status) {
  if (_givenClaims.contains(status)) return AppBadgeVariant.jade;
  if (status == 'reserved' || status == 'pending_confirmation') {
    return AppBadgeVariant.jade;
  }
  if (status == 'not_eligible') return AppBadgeVariant.warning;
  return AppBadgeVariant.muted;
}

String _scheduleLabel(Map<String, dynamic> schedule) {
  const days = <String>['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  final type = '${schedule['recurrence_type'] ?? ''}';
  final runTime = '${schedule['run_time'] ?? ''}'.trim();
  if (type == 'custom_weekdays') {
    final raw = schedule['recurrence_weekdays'];
    final labels = raw is List
        ? raw.map((d) {
            final n = (d as num?)?.toInt() ?? 0;
            return n >= 1 && n <= 7 ? days[n - 1] : '$d';
          }).join(', ')
        : '';
    return '$labels $runTime'.trim();
  }
  if (type == 'monthly_day') {
    return 'Monthly on day ${schedule['monthly_day_of_month'] ?? ''} $runTime'
        .trim();
  }
  if (type == 'monthly_weekday') {
    return 'Monthly weekday ${schedule['monthly_weekday'] ?? ''} $runTime'
        .trim();
  }
  if (type == 'weekly') {
    return 'Every ${schedule['recurrence_interval'] ?? 1} week(s) $runTime'
        .trim();
  }
  if (type == 'none') return 'Once $runTime'.trim();
  return type;
}

int _pointsOf(Map<String, dynamic> item) {
  final criteria = item['criteria'] is Map
      ? Map<String, dynamic>.from(item['criteria'] as Map)
      : null;
  final conditions = criteria?['conditions'] is List
      ? criteria!['conditions'] as List
      : const [];
  for (final raw in conditions) {
    final c = Map<String, dynamic>.from(raw as Map);
    if (_pointFields.contains(c['field'])) {
      return (c['value'] as num?)?.toInt() ?? 0;
    }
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

/// ISO week key, matching isoWeekKeyFromYmd in src/services/rewardEngine.js:
/// Thursday of the week gives the year, week 1 contains Jan 4.
String isoWeekKeyOf(DateTime date) {
  final utc = date.toUtc();
  final dow = (utc.weekday + 6) % 7 + 1; // Monday=1 .. Sunday=7
  final thursday =
      DateTime.utc(utc.year, utc.month, utc.day).add(Duration(days: 4 - dow));
  final jan4Dow = (DateTime.utc(thursday.year, 1, 4).weekday + 6) % 7 + 1;
  final firstThursday =
      DateTime.utc(thursday.year, 1, 4).add(Duration(days: 4 - jan4Dow));
  final week = 1 + (thursday.difference(firstThursday).inDays / 7).round();
  return '${thursday.year}-W${week.toString().padLeft(2, '0')}';
}

/// Give rewards one by one; a failure for one player does not stop the rest.
/// Returns the names that failed.
Future<List<String>> giveClaimsToPlayers({
  required List<Map<String, dynamic>> claims,
  required Future<void> Function(Map<String, dynamic> claim) give,
  required String Function(Map<String, dynamic> claim) nameOf,
}) async {
  final failed = <String>[];
  for (final c in claims) {
    try {
      await give(c);
    } catch (_) {
      failed.add(nameOf(c));
    }
  }
  return failed;
}

/// Reward cycle start: Tuesday 00:00 UTC. Monday belongs to the cycle that
/// started last Tuesday, all day; the new cycle starts on Tuesday.
DateTime _defaultCycleStart() {
  final now = DateTime.now().toUtc();
  var start = DateTime.utc(now.year, now.month, now.day);
  if (now.weekday == DateTime.monday) {
    start = start.subtract(const Duration(days: 6));
  } else if (now.weekday != DateTime.tuesday) {
    start = start.subtract(Duration(days: (now.weekday - 2) % 7));
  }
  return start;
}

/// Next Monday 15:00 UTC after the current cycle start.
DateTime _defaultDeadline() {
  final start = _defaultCycleStart();
  return start.add(const Duration(days: 6, hours: 15));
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
  State<GuildRewardsManageScreen> createState() =>
      _GuildRewardsManageScreenState();
}

class _GuildRewardsManageScreenState extends State<GuildRewardsManageScreen> {
  final GuildRewardsService _svc = GuildRewardsService();

  bool _loading = true;
  bool _denied = false;
  String? _error;
  String? _loadWarning;
  final Set<String> _selectedGiveIds = <String>{};
  bool _scheduleCreatedForForm = false;
  String _guildId = '';
  String _guildName = '';

  List<_Entry> _entries = <_Entry>[];
  List<Map<String, dynamic>> _claims = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _requests = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _reports = <Map<String, dynamic>>[];
  bool _showAllReports = false;
  bool _showRequests = false;
  String? _busyKey;
  String _tab = 'rewards';
  bool _repeatWeekly = false;
  List<Map<String, dynamic>> _weeks = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _players = <Map<String, dynamic>>[];
  String? _weekKey;
  String? _currentWeek;
  bool _playersLoading = false;
  String _playerSearch = '';
  String _playerFilter = 'left';
  final Map<String, Map<String, dynamic>> _playerDetails =
      <String, Map<String, dynamic>>{};
  final Map<String, Map<String, dynamic>> _playerHistory =
      <String, Map<String, dynamic>>{};
  final Map<String, Map<String, Map<String, dynamic>>> _pointsByWeek =
      <String, Map<String, Map<String, dynamic>>>{};
  List<Map<String, dynamic>> _schedules = <Map<String, dynamic>>[];
  bool _schedulesLoading = false;
  List<Map<String, dynamic>> _history = <Map<String, dynamic>>[];
  bool _historyLoading = false;

  // Form state (non-null entry = editing, _showForm = adding or editing).
  bool _showForm = false;
  _Entry? _formEntry;
  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _qtyCtrl = TextEditingController();
  final TextEditingController _pointsCtrl = TextEditingController();
  final TextEditingController _descCtrl = TextEditingController();
  bool _showMore = false;
  DateTime _startAt = _defaultCycleStart();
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
          <String, dynamic>{
            'field': 'last_week_activity',
            'op': '>=',
            'value': points
          },
        ],
      });
      if (!mounted || seq != _qualifySeq) return;
      final eligible = (res['eligible'] as num?)?.toInt() ?? 0;
      setState(() =>
          _qualifyText = '$eligible member${eligible == 1 ? '' : 's'} qualify');
    } catch (_) {
      if (!mounted || seq != _qualifySeq) return;
      setState(() => _qualifyText = '');
    }
  }

  /// week_key -> user_id -> weekly row, so a registered player can show real
  /// points even when they are not on the current activity list.
  Future<void> _loadPointsFor(Iterable<String> weekKeys) async {
    for (final week in weekKeys) {
      try {
        final res = await _svc.listActivityPlayers(_guildId, weekKey: week);
        final raw = res['players'];
        _pointsByWeek[week] = <String, Map<String, dynamic>>{
          if (raw is List)
            for (final p in raw.whereType<Map>())
              '${p['user_id'] ?? ''}': Map<String, dynamic>.from(p),
        };
      } catch (_) {
        _pointsByWeek[week] = <String, Map<String, dynamic>>{};
      }
    }
  }

  Map<String, dynamic>? _pointsFor(String? weekKey, Object? userId) {
    if (weekKey == null || weekKey.isEmpty || userId == null) return null;
    return _pointsByWeek[weekKey]?['$userId'];
  }

  int? _pointsOfRow(Map<String, dynamic>? row) {
    if (row == null) return null;
    final value = row['last_week_activity'] ?? row['weekly_activity_table'];
    return value is num ? value.toInt() : null;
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
          requests = list
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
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

      final loadErrors = <String>[];
      final campaigns = <Map<String, dynamic>>[];
      for (final st in ['draft', 'open', 'distributing']) {
        try {
          final res = await _svc.listCampaigns(_guildId, status: st);
          final list = res['campaigns'];
          if (list is List) {
            campaigns.addAll(
                list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)));
          }
        } catch (e) {
          loadErrors.add(e is ApiException
              ? e.message
              : 'Could not load rewards. Try again.');
        }
      }
      if (campaigns.isEmpty && loadErrors.isNotEmpty) {
        if (!mounted) return;
        setState(() {
          _loading = false;
          _error = loadErrors.first;
        });
        return;
      }

      final weekKeys = campaigns
          .map((c) => '${c['week_key'] ?? ''}')
          .where((w) => w.isNotEmpty)
          .toSet();
      await _loadPointsFor(weekKeys);

      final entries = <_Entry>[];
      final claims = <Map<String, dynamic>>[];
      for (final c in campaigns) {
        Map<String, dynamic> detail;
        try {
          detail = await _svc.getCampaign(_guildId, '${c['id']}');
        } catch (e) {
          loadErrors.add(e is ApiException
              ? e.message
              : 'Could not load a reward. Try again.');
          continue;
        }
        final items = detail['items'];
        if (items is List) {
          for (final raw in items) {
            if (raw is Map) {
              final m = Map<String, dynamic>.from(raw);
              final item = m['item'] is Map
                  ? Map<String, dynamic>.from(m['item'] as Map)
                  : m;
              if (item['status'] == 'closed') continue;
              final counts = m['counts'] is Map
                  ? Map<String, dynamic>.from(m['counts'] as Map)
                  : <String, dynamic>{};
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
            if (const ['flagged', 'awaiting_confirm', 'rejected']
                .contains('${r['status'] ?? ''}')) {
              reports.add(r);
            }
          }
        }
      } catch (_) {}

      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = null;
        _loadWarning = loadErrors.isEmpty ? null : loadErrors.first;
        _denied = false;
        _entries = entries;
        _claims = claims;
        _requests = sortMapRowsByDateDesc(
          requests,
          keys: const <String>[
            'requested_at',
            'requestedAt',
            'created_at',
            'createdAt',
            'updated_at',
            'updatedAt',
          ],
        );
        _reports = sortMapRowsByDateDesc(
          reports,
          keys: const <String>[
            'created_at',
            'createdAt',
            'submitted_at',
            'submittedAt',
            'updated_at',
            'updatedAt',
          ],
        );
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

  Future<void> _busy(
      String key, Future<void> Function() fn, String okMsg) async {
    if (_busyKey != null) return;
    setState(() => _busyKey = key);
    try {
      await fn();
      if (!mounted) return;
      if (okMsg.isNotEmpty) showAppSnackBar(context, okMsg);
      if (_tab == 'schedules') {
        await _loadSchedules();
      } else if (_tab == 'history') {
        await _loadHistory();
      } else {
        await _load();
      }
    } catch (e) {
      if (!mounted) return;
      showAppSnackBar(context,
          e is ApiException ? e.message : 'Something went wrong. Try again.',
          isError: true);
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
      imageError =
          e is ApiException ? e.message : 'Could not load the screenshot.';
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
                    Text(_reportReasons(report),
                        style: AppTypography.bodyMediumDark),
                    const SizedBox(height: AppSpacing.sm),
                  ],
                  Expanded(
                    child: image != null
                        ? InteractiveViewer(
                            child: Image.memory(
                              image,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => Center(
                                child: Text(
                                    'The screenshot could not be shown.',
                                    style: AppTypography.bodyMediumDark),
                              ),
                            ),
                          )
                        : Center(
                            child: Text(
                              imageError ??
                                  'No screenshot is stored for this report.',
                              style: AppTypography.bodyMediumDark,
                              textAlign: TextAlign.center,
                            ),
                          ),
                  ),
                  if (reocrText.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(reocrText, style: AppTypography.bodyMediumDark),
                  ],
                  if (const ['flagged', 'awaiting_confirm']
                      .contains('${report['status'] ?? ''}')) ...[
                    const SizedBox(height: AppSpacing.md),
                    AppButton(
                      label: 'Accept screenshot',
                      onPressed: reocrBusy
                          ? null
                          : () {
                              Navigator.of(ctx).pop();
                              _busy(
                                'report:$reportId',
                                () => _svc.confirmReport(_guildId, reportId),
                                'Screenshot accepted. It counts for this week.',
                              );
                            },
                    ),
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
                              final res =
                                  await _svc.auditReocr(_guildId, reportId);
                              final audit = res['audit'] is Map
                                  ? Map<String, dynamic>.from(
                                      res['audit'] as Map)
                                  : <String, dynamic>{};
                              final status = '${audit['status'] ?? ''}';
                              if (status == 'match') {
                                message = 'Re-OCR matched the stored rows.';
                              } else if (status == 'mismatch') {
                                final n = audit['mismatches'] is List
                                    ? (audit['mismatches'] as List).length
                                    : 0;
                                message =
                                    'Re-OCR found $n difference${n == 1 ? '' : 's'} in the stored rows.';
                              } else if (status == 'image_unavailable') {
                                message =
                                    'No original image is stored for this report.';
                              } else {
                                message =
                                    'Re-OCR could not read this screenshot again.';
                              }
                            } catch (e) {
                              message = e is ApiException
                                  ? e.message
                                  : 'Re-OCR failed. Try again.';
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
      _scheduleCreatedForForm = false;
      _startAt = _defaultCycleStart();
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

  Future<void> _setTab(String tab) async {
    if (_tab == tab && !_showForm) return;
    setState(() {
      _tab = tab;
      _showForm = false;
      _formEntry = null;
    });
    if (tab == 'players' && _weeks.isEmpty) await _loadPlayerWeeks();
    if (tab == 'schedules') await _loadSchedules();
    if (tab == 'history') await _loadHistory();
  }

  Future<void> _loadSchedules() async {
    if (_guildId.isEmpty) return;
    setState(() => _schedulesLoading = true);
    try {
      final res = await _svc.listSchedules(_guildId);
      final raw = res['schedules'];
      final List<Map<String, dynamic>> schedules = raw is List
          ? raw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : <Map<String, dynamic>>[];
      final List<Map<String, dynamic>> sortedSchedules = sortMapRowsByDateAsc(
        schedules,
        keys: const <String>[
          'next_run_at',
          'nextRunAt',
          'start_at',
          'startAt',
        ],
      );
      if (!mounted) return;
      setState(() {
        _schedules = sortedSchedules;
        _schedulesLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _schedulesLoading = false);
      showAppSnackBar(
          context, e is ApiException ? e.message : 'Could not load schedules.',
          isError: true);
    }
  }

  Future<void> _loadHistory() async {
    if (_guildId.isEmpty) return;
    setState(() => _historyLoading = true);
    try {
      final res = await _svc.listCampaigns(_guildId);
      final raw = res['campaigns'];
      final campaigns = raw is List
          ? raw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : <Map<String, dynamic>>[];
      final now = DateTime.now().millisecondsSinceEpoch;
      final past = campaigns.where((c) {
        final status = '${c['status'] ?? ''}';
        if (status == 'draft') return false;
        if (const <String>['closed', 'completed', 'cancelled']
            .contains(status)) {
          return true;
        }
        final closes = c['closes_at'];
        return closes is num && closes.toInt() < now;
      }).toList()
        ..sort((a, b) => '${b['week_key']}'.compareTo('${a['week_key']}'));
      final details = <Map<String, dynamic>>[];
      final weekKeys = past
          .map((c) => '${c['week_key'] ?? ''}')
          .where((w) => w.isNotEmpty)
          .toSet();
      await _loadPointsFor(weekKeys);
      for (final c in past) {
        try {
          final detail = await _svc.getCampaign(_guildId, '${c['id']}');
          details.add(<String, dynamic>{'campaign': c, 'detail': detail});
        } catch (_) {}
      }
      if (!mounted) return;
      setState(() {
        _history = details;
        _historyLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _historyLoading = false);
      showAppSnackBar(
          context, e is ApiException ? e.message : 'Could not load history.',
          isError: true);
    }
  }

  Future<void> _loadPlayerWeeks() async {
    if (_guildId.isEmpty) return;
    setState(() => _playersLoading = true);
    try {
      final res = await _svc.listActivityWeeks(_guildId);
      final raw = res['weeks'];
      final List<Map<String, dynamic>> weeks = raw is List
          ? raw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : <Map<String, dynamic>>[];
      weeks.sort((a, b) =>
          '${b['week_key'] ?? ''}'.compareTo('${a['week_key'] ?? ''}'));
      final String? current = res['current_week']?.toString();
      String? week = _weekKey;
      if (week == null || !weeks.any((w) => '${w['week_key']}' == week)) {
        // The week the open rewards are judged on, otherwise the running
        // week, even when it is still empty.
        week = _entries.isNotEmpty
            ? '${_entries.first.campaign['week_key'] ?? ''}'
            : current ?? (weeks.isEmpty ? null : '${weeks.first['week_key']}');
      }
      for (final String? w in <String?>{current, week}) {
        if (w != null &&
            w.isNotEmpty &&
            !weeks.any((x) => '${x['week_key']}' == w)) {
          weeks.add(<String, dynamic>{'week_key': w, 'players': 0});
        }
      }
      weeks.sort((a, b) => '${b['week_key']}'.compareTo('${a['week_key']}'));
      if (!mounted) return;
      setState(() {
        _weeks = weeks;
        _weekKey = week;
        _currentWeek = current;
      });
      await _loadPlayersForWeek();
    } catch (e) {
      if (!mounted) return;
      setState(() => _playersLoading = false);
      showAppSnackBar(
          context, e is ApiException ? e.message : 'Could not load players.',
          isError: true);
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
            ? raw
                .whereType<Map>()
                .map((e) => Map<String, dynamic>.from(e))
                .toList()
            : <Map<String, dynamic>>[];
        _playersLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _playersLoading = false);
      showAppSnackBar(
          context, e is ApiException ? e.message : 'Could not load players.',
          isError: true);
    }
  }

  Widget _tabs() {
    const tabs = <(String, String)>[
      ('players', 'All players'),
      ('rewards', 'This week'),
      ('schedules', 'Repeating'),
      ('history', 'History'),
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: <Widget>[
          for (final t in tabs) ...<Widget>[
            ChoiceChip(
              label: Text(t.$2),
              selected: _tab == t.$1,
              selectedColor: AppColors.gold.withValues(alpha: 0.25),
              labelStyle: TextStyle(
                color: _tab == t.$1 ? AppColors.gold : AppColors.textSecondary,
                fontWeight: FontWeight.w600,
              ),
              onSelected: (_) => _setTab(t.$1),
            ),
            const SizedBox(width: AppSpacing.sm),
          ],
        ],
      ),
    );
  }

  List<Map<String, dynamic>> _claimsOfUser(Object? userId) {
    return sortMapRowsByDateDesc(
      _claims.where((c) =>
          '${c['user_id'] ?? ''}' == '$userId' &&
          !_goneClaims.contains('${c['status'] ?? ''}')),
      keys: _claimDateKeys,
    );
  }

  String _rewardName(Object? itemId) {
    for (final e in _entries) {
      if ('${e.item['id']}' == '$itemId') {
        return '${e.item['name'] ?? 'Reward'}';
      }
    }
    return 'Reward';
  }

  int? _rowPoints(Map<String, dynamic> p) {
    final value = p['last_week_activity'] ?? p['weekly_activity_table'];
    return value is num ? value.toInt() : null;
  }

  bool _uploaded(Map<String, dynamic> p) {
    final evidence = p['evidence'];
    return evidence is Map && evidence['ownUpload'] == true;
  }

  bool _verified(Map<String, dynamic> p) {
    final evidence = p['evidence'];
    return evidence is Map && evidence['ownVerified'] == true;
  }

  Future<void> _toggleGivenClaim(Map<String, dynamic> claim) async {
    final id = '${claim['id'] ?? ''}';
    if (id.isEmpty) return;
    final given = _givenClaims.contains('${claim['status'] ?? ''}');
    await _busy('give-$id', () async {
      if (given) {
        await _svc.undistribute(_guildId, id);
      } else {
        await _svc.distribute(_guildId, id);
      }
    }, given ? 'Marked as not given.' : 'Marked as given.');
  }

  Future<void> _openPlayerDetail(Map<String, dynamic> p) async {
    final uid = '${p['user_id'] ?? ''}';
    final week = _weekKey;
    if (uid.isEmpty || week == null) return;
    setState(() => _busyKey = 'player-$uid');
    Map<String, dynamic> detail = _playerDetails[uid] ?? <String, dynamic>{};
    Map<String, dynamic> history = _playerHistory[uid] ?? <String, dynamic>{};
    try {
      detail = await _svc.getPlayerDetail(_guildId, uid, weekKey: week);
      _playerDetails[uid] = detail;
      history = await _svc.getPlayerHistory(_guildId, uid);
      _playerHistory[uid] = history;
    } catch (e) {
      if (mounted) {
        showAppSnackBar(context,
            e is ApiException ? e.message : 'Could not load player details.',
            isError: true);
      }
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
    if (!mounted) return;
    _selectedGiveIds.clear();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final summary = history['summary'] is Map
              ? Map<String, dynamic>.from(history['summary'] as Map)
              : <String, dynamic>{};
          final List<Map<String, dynamic>> weeks = history['weeks'] is List
              ? (history['weeks'] as List)
                  .whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e))
                  .toList()
              : <Map<String, dynamic>>[];
          weeks.sort((a, b) =>
              '${b['week_key'] ?? ''}'.compareTo('${a['week_key'] ?? ''}'));
          final reports = detail['reports'] is List
              ? (detail['reports'] as List)
                  .whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e))
                  .toList()
              : <Map<String, dynamic>>[];
          final shot = reports.where((r) => r['hasImage'] == true).toList();
          final mine = _claimsOfUser(uid);
          final ign = '${p['ign_registered'] ?? p['ign'] ?? uid}';
          final points = _rowPoints(p);
          return Dialog(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720, maxHeight: 780),
              child: Padding(
                padding: AppSpacing.all16,
                child: ListView(
                  shrinkWrap: true,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(
                            child:
                                Text(ign, style: AppTypography.titleLargeDark)),
                        IconButton(
                          tooltip: 'Close',
                          onPressed: () => Navigator.of(ctx).pop(),
                          icon: const Icon(Icons.close),
                        ),
                      ],
                    ),
                    Text(
                      'Rank ${p['activity_rank'] ?? '-'} · Hero clears ${p['hero_realm_clears'] ?? '-'}'
                      '${(p['consensus_flags'] is List && (p['consensus_flags'] as List).isNotEmpty) ? ' · ${(p['consensus_flags'] as List).join(', ')}' : ''}',
                      style: AppTypography.bodyMediumDark,
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: <Widget>[
                        if (points != null)
                          AppBadge(
                              label: '${_num.format(points)} points',
                              variant: AppBadgeVariant.muted),
                        if (p['position'] != null)
                          AppBadge(
                              label: '${p['position']}',
                              variant: AppBadgeVariant.muted),
                        if (p['level'] != null)
                          AppBadge(
                              label: 'Lv ${p['level']}',
                              variant: AppBadgeVariant.muted),
                        if (_uploaded(p))
                          const AppBadge(
                              label: 'Uploaded', variant: AppBadgeVariant.jade)
                        else
                          const AppBadge(
                              label: "From others' screenshot",
                              variant: AppBadgeVariant.muted),
                        if (_uploaded(p) && _verified(p))
                          const AppBadge(
                              label: 'Verified', variant: AppBadgeVariant.jade),
                        if ('${p['membershipStatus'] ?? ''}' == 'pending')
                          const AppBadge(
                              label: 'Wants to join',
                              variant: AppBadgeVariant.warning),
                      ],
                    ),
                    if (weeks.isNotEmpty) ...<Widget>[
                      const SizedBox(height: AppSpacing.lg),
                      Text('Weekly history',
                          style: AppTypography.titleMediumDark),
                      const SizedBox(height: AppSpacing.xxs),
                      Text(
                        '${summary['weeks_tracked'] ?? weeks.length} weeks tracked · avg ${_num.format((summary['avg_points'] as num?) ?? 0)} · best ${_num.format((summary['best_points'] as num?) ?? 0)}'
                        '${summary['inactive_streak'] != null && (summary['inactive_streak'] as num) >= 2 ? ' · ${summary['inactive_streak']} inactive weeks in a row' : ''}',
                        style: AppTypography.bodyMediumDark,
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      for (final w in weeks.take(12))
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Row(
                            children: <Widget>[
                              SizedBox(
                                  width: 92,
                                  child: Text(weekRangeText('${w['week_key'] ?? ''}'),
                                      style: AppTypography.label13SemiBold)),
                              Expanded(
                                  child: Text(
                                      '${_num.format((w['points'] as num?) ?? 0)} pts${w['rank'] != null ? ' · #${w['rank']}' : ''}',
                                      style: AppTypography.bodyMediumDark)),
                              AppBadge(
                                label: w['own_screenshot'] == true
                                    ? 'Own screenshot'
                                    : 'From others',
                                variant: w['own_screenshot'] == true
                                    ? AppBadgeVariant.jade
                                    : AppBadgeVariant.muted,
                              ),
                            ],
                          ),
                        ),
                    ],
                    const SizedBox(height: AppSpacing.lg),
                    Text('Rewards they chose',
                        style: AppTypography.titleMediumDark),
                    const SizedBox(height: AppSpacing.sm),
                    if (mine.isEmpty)
                      Text('None yet.', style: AppTypography.bodyMediumDark)
                    else
                      for (final c in mine)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: Row(
                            children: <Widget>[
                              if (_givableClaims.contains('${c['status']}'))
                                SizedBox(
                                  height: 48,
                                  width: 48,
                                  child: Checkbox(
                                    semanticLabel:
                                        'Give ${_rewardName(c['reward_item_id'])}',
                                    value:
                                        _selectedGiveIds.contains('${c['id']}'),
                                    onChanged: (v) => setLocal(() {
                                      if (v == true) {
                                        _selectedGiveIds.add('${c['id']}');
                                      } else {
                                        _selectedGiveIds.remove('${c['id']}');
                                      }
                                    }),
                                  ),
                                ),
                              Expanded(
                                child: Text(
                                  '${_rewardName(c['reward_item_id'])} · ${claimLabelFor('${c['status'] ?? ''}', c)}',
                                  style: AppTypography.bodyMediumDark,
                                ),
                              ),
                              if (_givableClaims.contains('${c['status']}'))
                                AppButton(
                                  label: 'Mark rewarded',
                                  variant: AppButtonVariant.secondary,
                                  onPressed: () async {
                                    Navigator.of(ctx).pop();
                                    await _toggleGivenClaim(c);
                                  },
                                )
                              else if (_givenClaims.contains('${c['status']}'))
                                AppButton(
                                  label: 'Not rewarded',
                                  variant: AppButtonVariant.ghost,
                                  onPressed: () async {
                                    Navigator.of(ctx).pop();
                                    await _toggleGivenClaim(c);
                                  },
                                ),
                              const SizedBox(width: 4),
                              AppButton(
                                label: 'Release',
                                variant: AppButtonVariant.ghost,
                                onPressed: () async {
                                  Navigator.of(ctx).pop();
                                  await _confirmRelease(c);
                                },
                              ),
                            ],
                          ),
                        ),
                    if (mine
                        .where((c) =>
                            _selectedGiveIds.contains('${c['id']}') &&
                            _givableClaims.contains('${c['status']}'))
                        .isNotEmpty) ...<Widget>[
                      const SizedBox(height: AppSpacing.md),
                      AppButton(
                        label: mine
                                    .where((c) =>
                                        _selectedGiveIds
                                            .contains('${c['id']}') &&
                                        _givableClaims
                                            .contains('${c['status']}'))
                                    .length ==
                                1
                            ? 'Give 1 reward'
                            : 'Give ${mine.where((c) => _selectedGiveIds.contains('${c['id']}') && _givableClaims.contains('${c['status']}')).length} rewards',
                        variant: AppButtonVariant.primary,
                        onPressed: () async {
                          final chosen = mine
                              .where((c) =>
                                  _selectedGiveIds.contains('${c['id']}') &&
                                  _givableClaims.contains('${c['status']}'))
                              .toList();
                          Navigator.of(ctx).pop();
                          await _giveBulk(chosen, singlePlayer: true);
                        },
                      ),
                    ],
                    const SizedBox(height: AppSpacing.md),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: <Widget>[
                        if (shot.isNotEmpty)
                          AppButton(
                            label: 'View screenshot',
                            variant: AppButtonVariant.secondary,
                            onPressed: () async {
                              Navigator.of(ctx).pop();
                              await _openReport(<String, dynamic>{
                                'id':
                                    shot.first['reportId'] ?? shot.first['id'],
                                'status': 'screenshot',
                                'submitted_by': uid,
                              });
                            },
                          ),
                        if ('${p['membershipStatus'] ?? ''}' == 'pending')
                          AppButton(
                            label: 'Accept as member',
                            variant: AppButtonVariant.primary,
                            onPressed: () async {
                              Navigator.of(ctx).pop();
                              await _busy('accept-$uid', () async {
                                await _svc.reviewMembership(_guildId, uid,
                                    approve: true);
                              }, 'Member accepted.');
                            },
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _playersView() {
    // Left = verified players who still have a reward to hand out.
    final left = _players.where((p) {
      final mine = _claimsOfUser(p['user_id']);
      return _verified(p) &&
          mine.any((c) => !_givenClaims.contains('${c['status']}'));
    }).length;
    // Given = ALL their rewards given (at least one claim, none left).
    final given = _players.where((p) {
      final mine = _claimsOfUser(p['user_id']);
      return mine.isNotEmpty &&
          mine.every((c) => _givenClaims.contains('${c['status']}'));
    }).length;
    // Verified = they sent their own screenshot + OCR data to the server
    // directly (_verified/ownVerified), not captured indirectly from others'
    // screenshots. Unverified = everyone else: uploaded but failed the
    // identity check, or never uploaded their own image yet (data still
    // present from others' screenshots).
    final unverified = _players.where((p) => !_verified(p)).length;
    final filtered = _players.where((p) {
      final mine = _claimsOfUser(p['user_id']);
      if (_playerFilter == 'left' &&
          !(_verified(p) &&
              mine.any((c) => !_givenClaims.contains('${c['status']}')))) {
        return false;
      }
      if (_playerFilter == 'given' &&
          !(mine.isNotEmpty &&
              mine.every((c) => _givenClaims.contains('${c['status']}')))) {
        return false;
      }
      if (_playerFilter == 'unverified' && _verified(p)) return false;
      final name = '${p['ign_registered'] ?? p['ign'] ?? p['user_id'] ?? ''}'
          .toLowerCase();
      return _playerSearch.isEmpty || name.contains(_playerSearch);
    }).toList()
      ..sort((a, b) => (_rowPoints(b) ?? 0).compareTo(_rowPoints(a) ?? 0));

    return RefreshIndicator(
      onRefresh: _loadPlayerWeeks,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 860),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  _header(),
                  const SizedBox(height: AppSpacing.md),
                  _tabs(),
                  const SizedBox(height: AppSpacing.md),
                  if (_weeks.isNotEmpty)
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _weekKey,
                      decoration: const InputDecoration(labelText: 'Week'),
                      items: _weeks
                          .map((w) => DropdownMenuItem<String>(
                                value: '${w['week_key']}',
                                child: Text(
                                  '${weekText('${w['week_key']}', _currentWeek)} · ${w['players'] ?? 0} player${((w['players'] as num?) ?? 0) == 1 ? '' : 's'}${w['locked'] == true ? ' · closed' : ''}',
                                ),
                              ))
                          .toList(),
                      onChanged: (value) {
                        if (value == null) return;
                        setState(() => _weekKey = value);
                        _loadPlayersForWeek();
                      },
                    ),
                  const SizedBox(height: AppSpacing.sm),
                  TextField(
                    decoration: const InputDecoration(
                      labelText: 'Search player',
                      prefixIcon: Icon(Icons.search),
                    ),
                    onChanged: (v) =>
                        setState(() => _playerSearch = v.trim().toLowerCase()),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: <Widget>[
                        for (final f in <(String, String, int)>[
                          ('all', 'All', _players.length),
                          ('left', 'Left', left),
                          ('given', 'Given', given),
                          ('unverified', 'Unverified', unverified),
                        ]) ...<Widget>[
                          ChoiceChip(
                            label: Text('${f.$2} ${f.$3}'),
                            selected: _playerFilter == f.$1,
                            selectedColor:
                                AppColors.gold.withValues(alpha: 0.25),
                            labelStyle: TextStyle(
                              color: _playerFilter == f.$1
                                  ? AppColors.gold
                                  : AppColors.textSecondary,
                              fontWeight: FontWeight.w600,
                            ),
                            onSelected: (_) =>
                                setState(() => _playerFilter = f.$1),
                          ),
                          const SizedBox(width: AppSpacing.sm),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    '${_players.length} player${_players.length == 1 ? '' : 's'} · $left left to reward · $given given · $unverified unverified',
                    style: AppTypography.bodyMediumDark,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  if (_playersLoading)
                    const Center(
                        child: Padding(
                      padding: EdgeInsets.all(24),
                      child: CircularProgressIndicator(),
                    ))
                  else if (_players.isEmpty)
                    AppCard(
                      child: Text(
                        'No players for this week yet. Players appear after members upload screenshots.',
                        style: AppTypography.bodyMediumDark,
                      ),
                    )
                  else if (filtered.isEmpty)
                    AppCard(
                      child: Text('No players match.',
                          style: AppTypography.bodyMediumDark),
                    )
                  else
                    for (var i = 0; i < filtered.length; i++) ...<Widget>[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                SizedBox(
                                  width: 28,
                                  child: Text('${i + 1}',
                                      style: TextStyle(
                                          color: AppColors.textSecondary,
                                          fontWeight: FontWeight.w700)),
                                ),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: <Widget>[
                                      Text(
                                        '${filtered[i]['ign_registered'] ?? filtered[i]['ign'] ?? filtered[i]['user_id'] ?? 'Player'}',
                                        style: const TextStyle(
                                            fontSize: 16,
                                            fontWeight: FontWeight.w700),
                                      ),
                                      const SizedBox(height: AppSpacing.xxs),
                                      Text(
                                        '${filtered[i]['position'] ?? '-'} · Lv ${filtered[i]['level'] ?? '-'}',
                                        style: AppTypography.bodyMediumDark,
                                      ),
                                      const SizedBox(height: AppSpacing.xs),
                                      Wrap(
                                        spacing: 6,
                                        runSpacing: 6,
                                        children: <Widget>[
                                          if (_uploaded(filtered[i]))
                                            const AppBadge(
                                                label: 'Uploaded',
                                                variant: AppBadgeVariant.jade)
                                          else
                                            const AppBadge(
                                                label:
                                                    "From others' screenshot",
                                                variant: AppBadgeVariant.muted),
                                          if (_uploaded(filtered[i]))
                                            AppBadge(
                                              label: _verified(filtered[i])
                                                  ? 'Verified'
                                                  : 'Not verified',
                                              variant: _verified(filtered[i])
                                                  ? AppBadgeVariant.jade
                                                  : AppBadgeVariant.warning,
                                            ),
                                          if ('${filtered[i]['membershipStatus'] ?? ''}' ==
                                              'pending')
                                            const AppBadge(
                                                label: 'Wants to join',
                                                variant:
                                                    AppBadgeVariant.warning),
                                          if (_claimsOfUser(
                                                  filtered[i]['user_id'])
                                              .any((c) => !_givenClaims
                                                  .contains('${c['status']}')))
                                            AppBadge(
                                              label:
                                                  'Wants ${_claimsOfUser(filtered[i]['user_id']).where((c) => !_givenClaims.contains('${c['status']}')).length} reward',
                                              variant: AppBadgeVariant.warning,
                                            ),
                                          if (_claimsOfUser(
                                                  filtered[i]['user_id'])
                                              .any((c) => _givenClaims
                                                  .contains('${c['status']}')))
                                            AppBadge(
                                              label:
                                                  '${_claimsOfUser(filtered[i]['user_id']).where((c) => _givenClaims.contains('${c['status']}')).length} rewarded',
                                              variant: AppBadgeVariant.jade,
                                            ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: <Widget>[
                                    Text(
                                      _rowPoints(filtered[i]) == null
                                          ? '-'
                                          : _num
                                              .format(_rowPoints(filtered[i])),
                                      style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.bold),
                                    ),
                                    Text('points',
                                        style: TextStyle(
                                            fontSize: 12,
                                            color: AppColors.textSecondary)),
                                  ],
                                ),
                              ],
                            ),
                            if (_claimsOfUser(filtered[i]['user_id'])
                                .isNotEmpty) ...<Widget>[
                              const SizedBox(height: AppSpacing.sm),
                              Wrap(
                                spacing: 6,
                                runSpacing: 6,
                                children: <Widget>[
                                  for (final c
                                      in _claimsOfUser(filtered[i]['user_id']))
                                    FilterChip(
                                      label: Text(
                                          _rewardName(c['reward_item_id'])),
                                      selected: _givenClaims
                                          .contains('${c['status']}'),
                                      selectedColor: AppColors.jade
                                          .withValues(alpha: 0.22),
                                      onSelected: _busyKey != null
                                          ? null
                                          : (_) => _toggleGivenClaim(c),
                                    ),
                                ],
                              ),
                            ],
                            const SizedBox(height: AppSpacing.xs),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.end,
                              children: <Widget>[
                                if (_claimsOfUser(filtered[i]['user_id'])
                                    .isNotEmpty) ...<Widget>[
                                  AppButton(
                                    label: 'Release',
                                    variant: AppButtonVariant.ghost,
                                    onPressed: () => _confirmReleaseAll(
                                      '${filtered[i]['ign_registered'] ?? filtered[i]['user_id'] ?? 'this player'}',
                                      _claimsOfUser(filtered[i]['user_id']),
                                    ),
                                  ),
                                  const SizedBox(width: AppSpacing.xs),
                                ],
                                AppButton(
                                  label: 'Details',
                                  variant: AppButtonVariant.ghost,
                                  isLoading: _busyKey ==
                                      'player-${filtered[i]['user_id']}',
                                  onPressed: () =>
                                      _openPlayerDetail(filtered[i]),
                                ),
                              ],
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
      showAppSnackBar(context, 'How many must be at least $effectiveMin.',
          isError: true);
      return;
    }
    if (points == null || points < 0) {
      showAppSnackBar(context, 'Enter the minimum points.', isError: true);
      return;
    }
    if (!_deadline.isAfter(_startAt)) {
      showAppSnackBar(context, 'Event end must be after event start.',
          isError: true);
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
              ? conditionsRaw
                  .whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e))
                  .toList()
              : <Map<String, dynamic>>[];
          final idx =
              conditions.indexWhere((c) => _pointFields.contains(c['field']));
          if (idx >= 0) {
            conditions[idx] = <String, dynamic>{
              ...conditions[idx],
              'value': points
            };
          } else {
            conditions.insert(0, <String, dynamic>{
              'field': 'last_week_activity',
              'op': '>=',
              'value': points
            });
          }
          patch['criteria'] = <String, dynamic>{
            'logic': criteria['logic'] ?? 'AND',
            'conditions': conditions,
          };
        }
        await _svc.updateItem(_guildId, '${editing.campaign['id']}',
            '${editing.item['id']}', patch);
        try {
          await _svc.updateCampaign(
              _guildId, '${editing.campaign['id']}', <String, dynamic>{
            'opensAt': _startAt.millisecondsSinceEpoch,
            'closesAt': _deadline.millisecondsSinceEpoch,
          });
        } catch (e) {
          if (!mounted) return;
          setState(() => _saving = false);
          final why = e is ApiException ? e.message : '';
          showAppSnackBar(
              context,
              'Reward saved, but event dates were not saved.${why.isEmpty ? ' Try again.' : ' $why'}',
              isError: true);
          return;
        }
        if (!mounted) return;
        showAppSnackBar(context, 'Reward and event dates updated.');
      } else {
        final item = <String, dynamic>{
          'name': name,
          'quantity': qty,
          'criteria': <String, dynamic>{
            'logic': 'AND',
            'conditions': [
              <String, dynamic>{
                'field': 'last_week_activity',
                'op': '>=',
                'value': points
              },
            ],
          },
          if (_descCtrl.text.trim().isNotEmpty)
            'description': _descCtrl.text.trim(),
        };
        var repeatCreated = _scheduleCreatedForForm;
        if (_repeatWeekly && !_scheduleCreatedForForm) {
          final now = DateTime.now().toUtc();
          var first = DateTime.utc(now.year, now.month, now.day);
          final jsDay = now.weekday % 7; // Sunday=0, Monday=1, Tuesday=2
          final delta = jsDay == 1
              ? 1
              : (jsDay == 2
                  ? 7
                  : (((9 - jsDay) % 7) == 0 ? 7 : (9 - jsDay) % 7));
          first = first.add(Duration(days: delta));
          final durationHours = _deadline.isAfter(_startAt)
              ? (_deadline.difference(_startAt).inMinutes / 60.0)
              : 159.0;
          await _svc.createSchedule(_guildId, <String, dynamic>{
            'name': 'Repeating rewards',
            'recurrence_type': 'weekly',
            'recurrence_interval': 1,
            'timezone': 'UTC',
            'start_at': first.toIso8601String(),
            'run_time': '00:00',
            'duration_hours': durationHours <= 0 ? 159.0 : durationHours,
            'auto_open': true,
            'allow_multiple_rewards': true,
            'dataset_week_offset_weeks': -1,
            'submission_deadline_weekday': 1,
            'submission_deadline_time': '15:00',
            'submission_deadline_timezone': 'UTC',
            'items': <Map<String, dynamic>>[item],
          });
          // Remember it: if a later step fails and the user retries, do
          // not create the same schedule again.
          _scheduleCreatedForForm = true;
          repeatCreated = true;
        }
        // The reward is also added for this week right away; the repeat
        // schedule only creates the following rounds.
        // Lock this week's screenshots first, then reward the week they
        // describe (same order as the website). Falls back to last week.
        var target =
            isoWeekKeyOf(DateTime.now().subtract(const Duration(days: 7)));
        try {
          final built = await _svc.buildLock(_guildId,
              weekKey: isoWeekKeyOf(DateTime.now()));
          final weeks = (built['targets'] is List
                  ? built['targets'] as List
                  : const <dynamic>[])
              .whereType<Map>()
              .map((t) => '${t['week_key'] ?? ''}')
              .where((w) => w.isNotEmpty)
              .toList()
            ..sort();
          if (weeks.isNotEmpty) target = weeks.last;
        } catch (_) {}
        final listData = await _svc.listCampaigns(_guildId);
        final all = listData['campaigns'] is List
            ? (listData['campaigns'] as List)
                .whereType<Map>()
                .map((e) => Map<String, dynamic>.from(e))
                .toList()
            : <Map<String, dynamic>>[];
        Map<String, dynamic>? existing;
        for (final c in all) {
          if ('${c['week_key']}' == target &&
              const ['draft', 'open'].contains('${c['status']}')) {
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
          if (existingOpens is! num ||
              existingOpens.toInt() != _startAt.millisecondsSinceEpoch) {
            dates['opensAt'] = _startAt.millisecondsSinceEpoch;
          }
          final existingCloses = existing['closes_at'];
          if (existingCloses is! num ||
              existingCloses.toInt() != _deadline.millisecondsSinceEpoch) {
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
        setState(() => _repeatWeekly = false);
        showAppSnackBar(
          context,
          repeatCreated
              ? 'Reward added for this week, and a repeating schedule now opens every Tuesday 00:00 UTC and closes Monday 15:00 UTC.'
              : opened
                  ? 'Reward added and now open for members.'
                  : 'Reward added as a draft. Open the week from Close week when you are ready.',
        );
      }
      setState(() => _saving = false);
      if (mounted) await _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      showAppSnackBar(
          context, e is ApiException ? e.message : 'Could not save. Try again.',
          isError: true);
    }
  }

  Widget _header() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(_guildName.isEmpty ? 'Leader' : '$_guildName · Leader',
            style: AppTypography.bodyMediumDark),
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
                _header(),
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
                    labelText: editing && minQty > 0
                        ? 'How many (at least $minQty, already reserved)'
                        : 'How many',
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                TextField(
                  controller: _pointsCtrl,
                  keyboardType: TextInputType.number,
                  enabled: !locked,
                  decoration: InputDecoration(
                    labelText:
                        locked ? 'Minimum points (locked)' : 'Minimum points',
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                if (locked)
                  Text(
                    "Points can't change once someone has reserved. Copy the reward to use a new rule.",
                    style: AppTypography.bodyMediumDark,
                  )
                else if (_qualifyText.isNotEmpty)
                  Text(_qualifyText,
                      style: TextStyle(color: AppColors.jade, fontSize: 14)),
                const SizedBox(height: AppSpacing.md),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Event start'),
                  subtitle: Text(DateFormat('EEE, MMM d, h:mm a')
                      .format(_startAt.toLocal())),
                  trailing: const Icon(Icons.calendar_month),
                  onTap: _pickStart,
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Event end'),
                  subtitle: Text(DateFormat('EEE, MMM d, h:mm a')
                      .format(_deadline.toLocal())),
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
                      decoration:
                          const InputDecoration(labelText: 'Description'),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Repeat every week'),
                      subtitle: const Text(
                          "This week's reward is added now, then a new round opens every week with the same reward and rules."),
                      value: _repeatWeekly,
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
    return DateTime(date.year, date.month, date.day, time.hour, time.minute)
        .toUtc();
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

  int _registeredCount(Object? itemId) {
    return _claims
        .where((c) =>
            '${c['reward_item_id'] ?? ''}' == '$itemId' &&
            !_goneClaims.contains('${c['status'] ?? ''}'))
        .length;
  }

  Future<void> _openRegistered(_Entry entry) async {
    final itemId = '${entry.item['id'] ?? ''}';
    final week = '${entry.campaign['week_key'] ?? ''}';
    final mine = sortMapRowsByDateDesc(
      _claims.where((c) =>
          '${c['reward_item_id'] ?? ''}' == itemId &&
          !_goneClaims.contains('${c['status'] ?? ''}')),
      keys: _claimDateKeys,
    );
    _selectedGiveIds.clear();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Dialog(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640, maxHeight: 720),
            child: Padding(
              padding: AppSpacing.all16,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          '${entry.item['name'] ?? 'Reward'} — registered players',
                          style: AppTypography.titleLargeDark,
                        ),
                      ),
                      IconButton(
                        tooltip: 'Close',
                        onPressed: () => Navigator.of(ctx).pop(),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  Text(
                    'Registered players (${mine.length}) · ${mine.where((c) => _givenClaims.contains('${c['status']}')).length} given',
                    style: AppTypography.bodyMediumDark,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Expanded(
                    child: mine.isEmpty
                        ? Center(
                            child: Text(
                              'Nobody has registered for this reward yet.',
                              style: AppTypography.bodyMediumDark,
                            ),
                          )
                        : ListView(
                            children: <Widget>[
                              for (final c in mine)
                                Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 8),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: <Widget>[
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.center,
                                        children: <Widget>[
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: <Widget>[
                                                Text(
                                                  '${c['ign_registered'] ?? _pointsFor(week, c['user_id'])?['ign_registered'] ?? c['user_id'] ?? ''}',
                                                  style: AppTypography
                                                      .label13SemiBold,
                                                ),
                                                Text(
                                                  <String>[
                                                    if (_pointsOfRow(_pointsFor(
                                                            week,
                                                            c['user_id'])) !=
                                                        null)
                                                      '${_num.format(_pointsOfRow(_pointsFor(week, c['user_id'])))} points',
                                                    if (_pointsFor(week,
                                                                c['user_id'])?[
                                                            'level'] !=
                                                        null)
                                                      'Lv ${_pointsFor(week, c['user_id'])?['level']}',
                                                    if (_pointsFor(week,
                                                                c['user_id'])?[
                                                            'position'] !=
                                                        null)
                                                      '${_pointsFor(week, c['user_id'])?['position']}',
                                                  ].join(' · '),
                                                  style: AppTypography
                                                      .bodyMediumDark,
                                                ),
                                              ],
                                            ),
                                          ),
                                          if (_givableClaims
                                              .contains('${c['status']}'))
                                            SizedBox(
                                              height: 48,
                                              width: 48,
                                              child: Checkbox(
                                                semanticLabel:
                                                    'Give to ${c['ign_registered'] ?? _pointsFor(week, c['user_id'])?['ign_registered'] ?? c['user_id'] ?? 'player'}',
                                                value: _selectedGiveIds
                                                    .contains('${c['id']}'),
                                                onChanged: (v) => setLocal(() {
                                                  if (v == true) {
                                                    _selectedGiveIds
                                                        .add('${c['id']}');
                                                  } else {
                                                    _selectedGiveIds
                                                        .remove('${c['id']}');
                                                  }
                                                }),
                                              ),
                                            ),
                                          AppBadge(
                                            label: claimLabelFor(
                                                '${c['status'] ?? ''}', c),
                                            variant: _claimVariant(
                                                '${c['status'] ?? ''}'),
                                          ),
                                        ],
                                      ),
                                      if (_givableClaims
                                              .contains('${c['status']}') ||
                                          _givenClaims
                                              .contains('${c['status']}'))
                                        const SizedBox(height: AppSpacing.xs),
                                      Wrap(
                                        alignment: WrapAlignment.end,
                                        spacing: AppSpacing.sm,
                                        runSpacing: AppSpacing.xs,
                                        children: <Widget>[
                                          if (_givableClaims.contains(
                                              '${c['status']}')) ...<Widget>[
                                            AppButton(
                                              label: 'Mark as given',
                                              variant:
                                                  AppButtonVariant.secondary,
                                              onPressed: () async {
                                                Navigator.of(ctx).pop();
                                                await _toggleGivenClaim(c);
                                              },
                                            ),
                                            AppButton(
                                              label: 'Release',
                                              variant: AppButtonVariant.ghost,
                                              onPressed: () async {
                                                Navigator.of(ctx).pop();
                                                await _confirmRelease(c);
                                              },
                                            ),
                                          ] else if (_givenClaims
                                              .contains('${c['status']}'))
                                            AppButton(
                                              label: 'Undo given',
                                              variant: AppButtonVariant.ghost,
                                              onPressed: () async {
                                                Navigator.of(ctx).pop();
                                                await _toggleGivenClaim(c);
                                              },
                                            ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                            ],
                          ),
                  ),
                  if (mine
                      .where((c) =>
                          _selectedGiveIds.contains('${c['id']}') &&
                          _givableClaims.contains('${c['status']}'))
                      .isNotEmpty) ...<Widget>[
                    const SizedBox(height: AppSpacing.md),
                    AppButton(
                      label: mine
                                  .where((c) =>
                                      _selectedGiveIds.contains('${c['id']}') &&
                                      _givableClaims.contains('${c['status']}'))
                                  .length ==
                              1
                          ? 'Give to 1 player'
                          : 'Give to ${mine.where((c) => _selectedGiveIds.contains('${c['id']}') && _givableClaims.contains('${c['status']}')).length} players',
                      variant: AppButtonVariant.primary,
                      onPressed: () async {
                        final chosen = mine
                            .where((c) =>
                                _selectedGiveIds.contains('${c['id']}') &&
                                _givableClaims.contains('${c['status']}'))
                            .toList();
                        Navigator.of(ctx).pop();
                        await _giveBulk(chosen);
                      },
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _publishCampaign(_Entry entry) async {
    await _busy('publish-${entry.campaign['id']}', () async {
      await _svc.openCampaign(_guildId, '${entry.campaign['id']}');
    }, 'Members can see these rewards now.');
  }

  Future<void> _deleteReward(_Entry entry) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete this reward?'),
        content: Text(
          '"${entry.item['name'] ?? 'Reward'}" is removed from the reward list.\n\n'
          "This also removes its remaining quantity and any claim that hasn't started.",
        ),
        actions: <Widget>[
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text('Delete reward',
                style: TextStyle(color: AppColors.crimson)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _busy('delete-${entry.item['id']}', () async {
      await _svc.deleteItem(
          _guildId, '${entry.campaign['id']}', '${entry.item['id']}');
    }, 'Reward deleted.');
  }

  Future<void> _closeWeek() async {
    final ok = await showDestructiveConfirm(
      context,
      title: 'Close this week?',
      message:
          'Scores for this week are locked. Players can then reserve their rewards.',
      confirmLabel: 'Close week',
    );
    if (!ok || !mounted) return;
    await _busy('close-week', () async {
      await _svc.buildLock(_guildId, weekKey: isoWeekKeyOf(DateTime.now()));
    }, 'Week closed. Players can reserve now.');
  }

  Future<void> _giveBulk(List<Map<String, dynamic>> claims,
      {bool singlePlayer = false}) async {
    if (claims.isEmpty) return;
    _selectedGiveIds.clear();
    await _busy('give-bulk', () async {
      final failed = await giveClaimsToPlayers(
        claims: claims,
        give: (c) => _svc.distribute(_guildId, '${c['id']}'),
        nameOf: (c) => singlePlayer
            ? _rewardName(c['reward_item_id'])
            : '${c['ign_registered'] ?? c['user_id'] ?? 'A player'}',
      );
      if (!mounted) return;
      final succeeded = claims.length - failed.length;
      if (failed.isNotEmpty) {
        final head = singlePlayer
            ? 'Could not give: ${failed.join(', ')}.'
            : 'Could not give to: ${failed.join(', ')}.';
        showAppSnackBar(
          context,
          succeeded > 0 ? '$head Others were given.' : head,
          isError: true,
        );
      } else if (singlePlayer) {
        showAppSnackBar(
            context,
            claims.length == 1
                ? 'Given 1 reward.'
                : 'Given ${claims.length} rewards.');
      } else {
        showAppSnackBar(
            context,
            claims.length == 1
                ? 'Given to 1 player.'
                : 'Given to ${claims.length} players.');
      }
    }, '');
  }

  Widget _list() {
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
                  _header(),
                  if (_loadWarning != null) ...[
                    const SizedBox(height: AppSpacing.sm),
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(_loadWarning!,
                              style: AppTypography.bodyMediumDark),
                          const SizedBox(height: AppSpacing.sm),
                          AppButton(
                            label: 'Retry',
                            variant: AppButtonVariant.secondary,
                            onPressed: _load,
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    'Tap Show registered on a reward to see who registered and mark who received it. Older weeks are in History.',
                    style: AppTypography.bodyMediumDark,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  _tabs(),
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
                                onPressed: () => setState(
                                    () => _showRequests = !_showRequests),
                              ),
                            ],
                          ),
                          if (_showRequests) ...[
                            const SizedBox(height: AppSpacing.md),
                            for (final m in _requests)
                              Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 6),
                                child: Row(
                                  children: [
                                    Expanded(
                                        child: Text(
                                            '${m['ign_snapshot'] ?? m['user_id'] ?? ''}')),
                                    AppButton(
                                      label: 'Accept',
                                      variant: AppButtonVariant.primary,
                                      isLoading: _busyKey ==
                                          'review-${m['user_id']}-1',
                                      onPressed: _busyKey != null
                                          ? null
                                          : () =>
                                              _busy('review-${m['user_id']}-1',
                                                  () async {
                                                await _svc.reviewMembership(
                                                    _guildId, '${m['user_id']}',
                                                    approve: true);
                                              }, 'Member accepted.'),
                                    ),
                                    const SizedBox(width: AppSpacing.sm),
                                    AppButton(
                                      label: 'Reject',
                                      variant: AppButtonVariant.secondary,
                                      isLoading: _busyKey ==
                                          'review-${m['user_id']}-0',
                                      onPressed: _busyKey != null
                                          ? null
                                          : () =>
                                              _busy('review-${m['user_id']}-0',
                                                  () async {
                                                await _svc.reviewMembership(
                                                    _guildId, '${m['user_id']}',
                                                    approve: false);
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
                          Text('Screenshots to check',
                              style: AppTypography.titleMediumDark),
                          const SizedBox(height: AppSpacing.xs),
                          Text(
                            'Flagged or waiting reports. Open the image to spot-check it; Re-OCR re-reads the saved file.',
                            style: AppTypography.bodyMediumDark,
                          ),
                          const SizedBox(height: AppSpacing.md),
                          for (final r in (_showAllReports
                              ? _reports
                              : _reports.take(8)))
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                            '${_reportWho(r)} · ${r['status'] ?? ''}',
                                            style:
                                                AppTypography.label13SemiBold),
                                        if (_reportReasons(r).isNotEmpty)
                                          Text(_reportReasons(r),
                                              style:
                                                  AppTypography.bodyMediumDark),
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
                          if (!_showAllReports && _reports.length > 8) ...[
                            const SizedBox(height: AppSpacing.sm),
                            AppButton(
                              label: 'Show all (${_reports.length})',
                              variant: AppButtonVariant.secondary,
                              onPressed: () =>
                                  setState(() => _showAllReports = true),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(height: AppSpacing.lg),
                  ],
                  const SizedBox(height: AppSpacing.md),
                  SizedBox(
                    width: double.infinity,
                    child: AppButton(
                      label: 'New reward',
                      icon: Icons.add,
                      variant: AppButtonVariant.primary,
                      onPressed: _openAdd,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  if (_entries.isEmpty)
                    AppCard(
                      child: Text(
                          'No rewards yet. Add your first reward to get started.',
                          style: AppTypography.bodyMediumDark),
                    )
                  else
                    for (final (int i, _Entry e) in _entries.indexed) ...[
                      if (i == 0 ||
                          _entries[i - 1].campaign['week_key'] !=
                              e.campaign['week_key'])
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Text(
                                  'Rewards for ${weekRangeText('${e.campaign['week_key'] ?? ''}')}',
                                  style: AppTypography.heading16Bold),
                              const SizedBox(height: 4),
                              Text(leaderRoundNote(e.campaign),
                                  style: AppTypography.body13Secondary),
                            ],
                          ),
                        ),
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: <Widget>[
                                Text(
                                  '${e.item['name'] ?? ''}',
                                  style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.bold),
                                ),
                                if (e.item['status'] == 'paused')
                                  const AppBadge(
                                      label: 'Paused',
                                      variant: AppBadgeVariant.warning),
                                if ('${e.campaign['status']}' == 'draft')
                                  const AppBadge(
                                      label: 'Hidden from members',
                                      variant: AppBadgeVariant.warning),
                              ],
                            ),
                            const SizedBox(height: AppSpacing.xxs),
                            Text(
                              '${_num.format(_pointsOf(e.item))}+ points · ${(e.item['quantity'] is num ? (e.item['quantity'] as num).toInt() : 0) - _reservedOf(e.counts)} of ${e.item['quantity'] ?? 0} left',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.md),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: <Widget>[
                                if ('${e.campaign['status']}' == 'draft')
                                  AppButton(
                                    label: 'Show to members',
                                    variant: AppButtonVariant.primary,
                                    isLoading: _busyKey ==
                                        'publish-${e.campaign['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _publishCampaign(e),
                                  ),
                                AppButton(
                                  label:
                                      'Show registered (${_registeredCount(e.item['id'])})',
                                  variant: AppButtonVariant.secondary,
                                  onPressed: () => _openRegistered(e),
                                ),
                                AppButton(
                                  label: 'Edit',
                                  variant: AppButtonVariant.secondary,
                                  onPressed: () => _openEdit(e),
                                ),
                                AppButton(
                                  label: 'Copy',
                                  variant: AppButtonVariant.secondary,
                                  isLoading: _busyKey == 'copy-${e.item['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _busy('copy-${e.item['id']}',
                                              () async {
                                            await _svc.addItem(
                                                _guildId,
                                                '${e.campaign['id']}',
                                                <String, dynamic>{
                                                  'name': e.item['name'],
                                                  'quantity':
                                                      e.item['quantity'],
                                                  'criteria':
                                                      e.item['criteria'],
                                                  if ('${e.item['description'] ?? ''}'
                                                      .isNotEmpty)
                                                    'description':
                                                        e.item['description'],
                                                });
                                          }, 'Reward copied.'),
                                ),
                                AppButton(
                                  label: e.item['status'] == 'paused'
                                      ? 'Resume'
                                      : 'Pause',
                                  variant: AppButtonVariant.secondary,
                                  isLoading:
                                      _busyKey == 'pause-${e.item['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _busy('pause-${e.item['id']}',
                                              () async {
                                            await _svc.updateItem(
                                                _guildId,
                                                '${e.campaign['id']}',
                                                '${e.item['id']}',
                                                <String, dynamic>{
                                                  'status': e.item['status'] ==
                                                          'paused'
                                                      ? 'active'
                                                      : 'paused',
                                                });
                                          }, ''),
                                ),
                                AppButton(
                                  label: 'Delete',
                                  variant: AppButtonVariant.ghost,
                                  customForegroundColor: AppColors.crimson,
                                  isLoading:
                                      _busyKey == 'delete-${e.item['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _deleteReward(e),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                  if (_entries.isNotEmpty) ...<Widget>[
                    const SizedBox(height: AppSpacing.sm),
                    SizedBox(
                      width: double.infinity,
                      child: AppButton(
                        label: 'Close week',
                        variant: AppButtonVariant.secondary,
                        isLoading: _busyKey == 'close-week',
                        onPressed: _busyKey != null ? null : _closeWeek,
                      ),
                    ),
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
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Release')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _busy('release-${claim['id']}', () async {
      await _svc.release(_guildId, '${claim['id']}');
    }, 'Released.');
  }

  Future<void> _confirmReleaseAll(
      String playerName, List<Map<String, dynamic>> claims) async {
    if (claims.isEmpty) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
            'Release $playerName\'s ${claims.length == 1 ? 'reward' : '${claims.length} rewards'}?'),
        content: const Text(
            'Use this when they already got the reward automatically in-game so you no longer need to monitor them here.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Release')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _busy('release-all-${claims.first['id']}', () async {
      for (final c in claims) {
        await _svc.release(_guildId, '${c['id']}');
      }
    }, 'Released.');
  }

  Widget _schedulesView() {
    return RefreshIndicator(
      onRefresh: _loadSchedules,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  _header(),
                  const SizedBox(height: AppSpacing.md),
                  _tabs(),
                  const SizedBox(height: AppSpacing.md),
                  SizedBox(
                    width: double.infinity,
                    child: AppButton(
                      label: 'Create schedule',
                      variant: AppButtonVariant.primary,
                      onPressed: _openScheduleForm,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  if (_schedulesLoading)
                    const Center(
                        child: Padding(
                      padding: EdgeInsets.all(24),
                      child: CircularProgressIndicator(),
                    ))
                  else if (_schedules.isEmpty)
                    AppCard(
                      child: Text(
                        'No schedules yet. Create one to generate reward campaigns automatically.',
                        style: AppTypography.bodyMediumDark,
                      ),
                    )
                  else
                    for (final s in _schedules) ...<Widget>[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: <Widget>[
                                Text(
                                  '${s['name'] ?? 'Schedule'}',
                                  style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.bold),
                                ),
                                AppBadge(
                                  label: s['enabled'] == true ? 'On' : 'Paused',
                                  variant: s['enabled'] == true
                                      ? AppBadgeVariant.jade
                                      : AppBadgeVariant.warning,
                                ),
                              ],
                            ),
                            const SizedBox(height: AppSpacing.xxs),
                            Text(
                              '${_scheduleLabel(s)} · ${s['timezone'] ?? 'UTC'} · ${(s['items'] is List ? (s['items'] as List).length : 0)} reward template${(s['items'] is List && (s['items'] as List).length == 1) ? '' : 's'}',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.xxs),
                            Text(
                              'Next run: ${s['next_run_at'] is num ? DateFormat('EEE, MMM d, h:mm a').format(DateTime.fromMillisecondsSinceEpoch((s['next_run_at'] as num).toInt()).toLocal()) : '-'} · generated ${s['occurrence_count'] ?? 0} time${s['occurrence_count'] == 1 ? '' : 's'}',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.md),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: <Widget>[
                                AppButton(
                                  label:
                                      s['enabled'] == true ? 'Pause' : 'Resume',
                                  variant: AppButtonVariant.secondary,
                                  isLoading:
                                      _busyKey == 'sched-toggle-${s['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _busy('sched-toggle-${s['id']}',
                                              () async {
                                            await _svc.toggleSchedule(
                                                _guildId, '${s['id']}',
                                                enabled: s['enabled'] != true);
                                          },
                                              s['enabled'] == true
                                                  ? 'Schedule paused.'
                                                  : 'Schedule resumed.'),
                                ),
                                AppButton(
                                  label: 'Generate now',
                                  variant: AppButtonVariant.secondary,
                                  isLoading: _busyKey == 'sched-gen-${s['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _busy('sched-gen-${s['id']}',
                                              () async {
                                            final out =
                                                await _svc.generateSchedule(
                                                    _guildId, '${s['id']}');
                                            final n = out['generated'] is List
                                                ? (out['generated'] as List)
                                                    .length
                                                : 0;
                                            if (mounted) {
                                              showAppSnackBar(context,
                                                  '$n campaign${n == 1 ? '' : 's'} generated.');
                                            }
                                          }, ''),
                                ),
                                AppButton(
                                  label: 'Delete',
                                  variant: AppButtonVariant.ghost,
                                  customForegroundColor: AppColors.crimson,
                                  isLoading:
                                      _busyKey == 'sched-delete-${s['id']}',
                                  onPressed: _busyKey != null
                                      ? null
                                      : () => _confirmDeleteSchedule(s),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    'A schedule creates the campaign; announce it from This week when you want it posted.',
                    style: AppTypography.bodyMediumDark,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmDeleteSchedule(Map<String, dynamic> schedule) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete this schedule?'),
        content: Text(
          '"${schedule['name'] ?? 'Schedule'}" stops repeating. Rewards it already created stay until you delete them.',
        ),
        actions: <Widget>[
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text('Delete schedule',
                style: TextStyle(color: AppColors.crimson)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _busy('sched-delete-${schedule['id']}', () async {
      await _svc.deleteSchedule(_guildId, '${schedule['id']}');
    }, 'Schedule deleted.');
  }

  Future<void> _openScheduleForm() async {
    final nameCtrl = TextEditingController(text: 'Repeating rewards');
    final rewardCtrl = TextEditingController();
    final qtyCtrl = TextEditingController(text: '5');
    final pointsCtrl = TextEditingController(text: '5000');
    String errorText = '';
    bool saving = false;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => OwnedControllers(
          controllers: <TextEditingController>[
            nameCtrl,
            rewardCtrl,
            qtyCtrl,
            pointsCtrl
          ],
          child: AlertDialog(
            title: const Text('Create schedule'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  TextField(
                    controller: nameCtrl,
                    decoration:
                        const InputDecoration(labelText: 'Schedule name'),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  TextField(
                    controller: rewardCtrl,
                    decoration: const InputDecoration(labelText: 'Reward name'),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  TextField(
                    controller: qtyCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'How many'),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  TextField(
                    controller: pointsCtrl,
                    keyboardType: TextInputType.number,
                    decoration:
                        const InputDecoration(labelText: 'Minimum points'),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    'Runs every Tuesday 00:00 UTC and closes Monday 15:00 UTC. The schedule creates the campaign; announce it from This week.',
                    style: AppTypography.bodyMediumDark,
                  ),
                  if (errorText.isNotEmpty) ...<Widget>[
                    const SizedBox(height: AppSpacing.sm),
                    Text(errorText, style: AppTypography.bodyMediumDark),
                  ],
                ],
              ),
            ),
            actions: <Widget>[
              TextButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(),
                  child: const Text('Cancel')),
              TextButton(
                  onPressed: saving
                      ? null
                      : () async {
                          final name = nameCtrl.text.trim();
                          final rewardName = rewardCtrl.text.trim();
                          final qty = int.tryParse(qtyCtrl.text.trim());
                          final points = int.tryParse(pointsCtrl.text.trim());
                          if (name.isEmpty ||
                              rewardName.isEmpty ||
                              qty == null ||
                              qty < 1 ||
                              points == null ||
                              points < 0) {
                            setLocal(() => errorText =
                                'Fill the schedule name, reward name, quantity (at least 1) and points (0 or more).');
                            return;
                          }
                          setLocal(() {
                            saving = true;
                            errorText = '';
                          });
                          final item = <String, dynamic>{
                            'name': rewardName,
                            'quantity': qty,
                            'criteria': <String, dynamic>{
                              'logic': 'AND',
                              'conditions': <Map<String, dynamic>>[
                                <String, dynamic>{
                                  'field': 'last_week_activity',
                                  'op': '>=',
                                  'value': points
                                },
                              ],
                            },
                          };
                          try {
                            await _svc
                                .createSchedule(_guildId, <String, dynamic>{
                              'name': name,
                              'recurrence_type': 'weekly',
                              'recurrence_interval': 1,
                              'timezone': 'UTC',
                              'start_at': _defaultCycleStart()
                                  .add(const Duration(days: 7))
                                  .toIso8601String(),
                              'run_time': '00:00',
                              'duration_hours': 159.0,
                              'auto_open': true,
                              'allow_multiple_rewards': true,
                              'dataset_week_offset_weeks': -1,
                              'submission_deadline_weekday': 1,
                              'submission_deadline_time': '15:00',
                              'submission_deadline_timezone': 'UTC',
                              'items': <Map<String, dynamic>>[item],
                            });
                          } catch (e) {
                            if (!ctx.mounted) return;
                            setLocal(() {
                              saving = false;
                              errorText = e is ApiException
                                  ? e.message
                                  : 'Could not create the schedule. Try again.';
                            });
                            return;
                          }
                          if (!ctx.mounted) return;
                          Navigator.of(ctx).pop();
                          if (mounted) {
                            showAppSnackBar(context, 'Schedule created.');
                            await _loadSchedules();
                          }
                        },
                  child: const Text('Create schedule')),
            ],
          ),
        ),
      ),
    );
  }

  Widget _historyView() {
    return RefreshIndicator(
      onRefresh: _loadHistory,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 860),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  _header(),
                  const SizedBox(height: AppSpacing.md),
                  _tabs(),
                  const SizedBox(height: AppSpacing.md),
                  if (_historyLoading)
                    const Center(
                        child: Padding(
                      padding: EdgeInsets.all(24),
                      child: CircularProgressIndicator(),
                    ))
                  else if (_history.isEmpty)
                    AppCard(
                      child: Text(
                        'No finished weeks yet. Each week appears here once its rewards close.',
                        style: AppTypography.bodyMediumDark,
                      ),
                    )
                  else
                    for (final h in _history) ...<Widget>[
                      _historyWeek(h),
                      const SizedBox(height: AppSpacing.md),
                    ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _historyWeek(Map<String, dynamic> h) {
    final campaign = h['campaign'] is Map
        ? Map<String, dynamic>.from(h['campaign'] as Map)
        : <String, dynamic>{};
    final detail = h['detail'] is Map
        ? Map<String, dynamic>.from(h['detail'] as Map)
        : <String, dynamic>{};
    final week = '${campaign['week_key'] ?? ''}';
    final items = detail['items'] is List
        ? (detail['items'] as List)
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList()
        : <Map<String, dynamic>>[];
    final claims = sortMapRowsByDateDesc(
      detail['claims'] is List
          ? (detail['claims'] as List)
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
          : const <Map<String, dynamic>>[],
      keys: _claimDateKeys,
    );
    final closes = campaign['closes_at'];
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              Text('Rewards for ${weekRangeText(week)}',
                  style: const TextStyle(
                      fontSize: 16, fontWeight: FontWeight.bold)),
              AppBadge(
                  label: '${campaign['status'] ?? ''}',
                  variant: AppBadgeVariant.muted),
            ],
          ),
          if (closes is num)
            Text(
              'Closed ${DateFormat('EEE, MMM d, h:mm a').format(DateTime.fromMillisecondsSinceEpoch(closes.toInt()).toLocal())}',
              style: AppTypography.bodyMediumDark,
            ),
          const SizedBox(height: AppSpacing.md),
          if (items.isEmpty)
            Text('No rewards in this week.',
                style: AppTypography.bodyMediumDark)
          else
            for (final wrapper in items)
              if (wrapper['item'] is Map) ...<Widget>[
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          '${(wrapper['item'] as Map)['name'] ?? 'Reward'}',
                          style: AppTypography.label13SemiBold,
                        ),
                      ),
                      Text(
                        '${_num.format(_pointsOf(Map<String, dynamic>.from(wrapper['item'] as Map)))} + points · ${(wrapper['item'] as Map)['quantity'] ?? 0} available',
                        style: AppTypography.bodyMediumDark,
                      ),
                    ],
                  ),
                ),
                for (final c in claims.where((c) =>
                    '${c['reward_item_id'] ?? ''}' ==
                        '${(wrapper['item'] as Map)['id'] ?? ''}' &&
                    !_goneClaims.contains('${c['status'] ?? ''}')))
                  Padding(
                    padding: const EdgeInsets.only(left: 12, top: 4, bottom: 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                '${c['ign_registered'] ?? c['user_id'] ?? ''}',
                                style: AppTypography.bodyMediumDark,
                              ),
                            ),
                            AppBadge(
                              label: claimLabelFor('${c['status'] ?? ''}', c),
                              variant: _claimVariant('${c['status'] ?? ''}'),
                            ),
                          ],
                        ),
                        if (_givableClaims.contains('${c['status']}') ||
                            _givenClaims.contains('${c['status']}'))
                          Align(
                            alignment: Alignment.centerRight,
                            child: _givableClaims.contains('${c['status']}')
                                ? AppButton(
                                    label: 'Mark as given',
                                    variant: AppButtonVariant.secondary,
                                    isLoading:
                                        _busyKey == 'give-${c['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _toggleGivenClaim(c),
                                  )
                                : AppButton(
                                    label: 'Undo given',
                                    variant: AppButtonVariant.ghost,
                                    isLoading:
                                        _busyKey == 'give-${c['id']}',
                                    onPressed: _busyKey != null
                                        ? null
                                        : () => _toggleGivenClaim(c),
                                  ),
                          ),
                      ],
                    ),
                  ),
              ],
        ],
      ),
    );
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
      return AppErrorState(
        title: _error!.contains('No guild')
            ? 'No guild selected'
            : 'Could not load rewards',
        message: _error!,
        onRetry: _error!.contains('No guild') ? null : _load,
      );
    }
    if (_showForm) return _form();
    if (_tab == 'players') return _playersView();
    if (_tab == 'schedules') return _schedulesView();
    if (_tab == 'history') return _historyView();
    return _list();
  }
}
