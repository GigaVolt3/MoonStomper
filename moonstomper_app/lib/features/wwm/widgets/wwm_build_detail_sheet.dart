import 'dart:async';

import 'package:flutter/material.dart';

import '../../../core/api/api_client.dart';

import '../../../core/theme/app_colors.dart';

import '../../../widgets/app_badge.dart';

import '../../../widgets/app_button.dart';

import '../models/wwm_models.dart';

import '../wwm_controller.dart';

import '../wwm_service.dart';

import 'wwm_build_card.dart';

import '../wwm_gear_advisor.dart';
import '../wwm_gear_tester.dart';
import 'wwm_formatters.dart';
import 'wwm_gear_audit_view.dart';

/// Opens the build detail bottom sheet for [buildId].

Future<void> showWwmBuildDetailSheet(BuildContext context, String buildId) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (BuildContext ctx) => _WwmBuildDetailSheet(buildId: buildId),
  );
}

/// Display rows for the setup selections recorded at calculation time.
List<MapEntry<String, String>> _setupOptionRows(Map<String, dynamic> setup) {
  final List<MapEntry<String, String>> rows = <MapEntry<String, String>>[];
  void add(String label, String key) {
    final dynamic v = setup[key];
    if (v != null && '$v'.trim().isNotEmpty) rows.add(MapEntry(label, '$v'));
  }

  void addSets(String label, String key) {
    final dynamic v = setup[key];
    if (v is Map && v.isNotEmpty) {
      rows.add(MapEntry(
        label,
        v.entries
            .map((MapEntry<dynamic, dynamic> e) => '${e.key} x${e.value}')
            .join(', '),
      ));
    }
  }

  add('Breakthrough', 'breakthrough');
  add('Food', 'food');
  add('Endurance food', 'enduranceFood');
  add('Script', 'script');
  add('Divinecraft', 'divinecraft');
  add('Arsenal', 'arsenal');
  add('Bow/Ring set', 'bowRingSet');
  addSets('Weapon sets', 'weaponSets');
  addSets('Armor sets', 'armorSets');
  return rows;
}

class _WwmBuildDetailSheet extends StatefulWidget {
  final String buildId;

  const _WwmBuildDetailSheet({required this.buildId});

  @override
  State<_WwmBuildDetailSheet> createState() => _WwmBuildDetailSheetState();
}

class _WwmBuildDetailSheetState extends State<_WwmBuildDetailSheet> {
  /// Gear slots whose stats are expanded (tap a gear tile to toggle).

  final Set<int> _openGear = <int>{};
  bool _testingGear = false;
  WwmGearTestReport? _gearTestReport;
  WwmGearProgress? _gearTestProgress;
  String? _gearTestError;

  late Future<WwmBuildDetail> _future;

  bool _busy = false;

  @override
  void initState() {
    super.initState();

    _future = WwmService.instance.getBuild(widget.buildId);
  }

  void _reload() {
    if (!mounted) return;

    setState(() {
      _busy = false;

      _future = WwmService.instance.getBuild(widget.buildId);
    });
  }

  String _friendlyError(Object? e) {
    if (e is ApiException) return e.message;

    if (e is WwmException) return e.message;

    if (e is WwmTokenExpired) return 'WWM login expired. Re-link to continue.';

    return 'Something went wrong. Please try again.';
  }

  @override
  Widget build(BuildContext context) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    return DraggableScrollableSheet(
      initialChildSize: 0.88,
      minChildSize: 0.5,
      maxChildSize: 0.96,
      expand: false,
      builder: (BuildContext context, ScrollController scrollController) {
        return Container(
          decoration: BoxDecoration(
            color: dark ? AppColors.darkSurface : AppColors.lightSurface,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(18)),
            border: Border.all(
              color: dark ? AppColors.darkBorder : AppColors.lightBorder,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: FutureBuilder<WwmBuildDetail>(
            future: _future,
            builder: (
              BuildContext context,
              AsyncSnapshot<WwmBuildDetail> snapshot,
            ) {
              if (snapshot.connectionState == ConnectionState.waiting &&
                  !snapshot.hasData) {
                return _loading(scrollController);
              }

              if (snapshot.hasError || !snapshot.hasData) {
                return _errorBody(scrollController, snapshot.error);
              }

              return _content(context, scrollController, snapshot.data!);
            },
          ),
        );
      },
    );
  }

  Widget _grabber(bool dark) {
    return Center(
      child: Container(
        width: 40,
        height: 4,
        margin: const EdgeInsets.only(top: 8, bottom: 8),
        decoration: BoxDecoration(
          color: dark ? AppColors.darkBorderLight : AppColors.lightBorderLight,
          borderRadius: BorderRadius.circular(2),
        ),
      ),
    );
  }

  Widget _loading(ScrollController scrollController) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    return ListView(
      controller: scrollController,
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        _grabber(dark),
        const SizedBox(height: 48),
        const Center(
          child: SizedBox(
            width: 28,
            height: 28,
            child: CircularProgressIndicator(
              strokeWidth: 2.5,
              color: AppColors.gold,
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Center(
          child: Text(
            'Loading build details...',
            style: TextStyle(fontSize: 13, color: AppColors.textSecondaryDark),
          ),
        ),
      ],
    );
  }

  Widget _errorBody(ScrollController scrollController, Object? error) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    return ListView(
      controller: scrollController,
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        _grabber(dark),
        const SizedBox(height: 32),
        const Icon(Icons.error_outline, size: 36, color: AppColors.crimson),
        const SizedBox(height: 10),
        const Center(
          child: Text(
            'Could not load this build.',
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          ),
        ),
        const SizedBox(height: 4),
        Center(
          child: Text(
            _friendlyError(error),
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontSize: 12.5,
              color: AppColors.textSecondaryDark,
            ),
          ),
        ),
        const SizedBox(height: 16),
        Center(
          child: AppButton(
            label: 'Retry',
            icon: Icons.refresh,
            variant: AppButtonVariant.secondary,
            onPressed: _reload,
          ),
        ),
      ],
    );
  }

  Widget _content(
    BuildContext context,
    ScrollController scrollController,
    WwmBuildDetail d,
  ) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final Color muted =
        dark ? AppColors.textMutedDark : AppColors.textMutedLight;

    final String title = d.displayName;
    final WwmGearAdvice gearAdvice = WwmGearAdvice.fromBuild(d);
    final String gearTestKey = _gearTestCacheKey(d);
    final WwmGearTestReport? gearReport =
        _gearTestReport ?? WwmGearTester.instance.cached(gearTestKey);

    final num? gearScore = d.gearScore;

    final bool customGear = d.dps == null && gearScore != null;

    return ListView(
      controller: scrollController,
      padding: EdgeInsets.fromLTRB(
        16,
        0,
        16,
        24 + MediaQuery.of(context).viewInsets.bottom,
      ),
      children: <Widget>[
        _grabber(dark),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: AppColors.goldGlow,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: AppColors.gold),
              ),
              alignment: Alignment.center,
              child: Text(
                d.rank > 0 ? '#${d.rank}' : '--',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                  color: AppColors.gold,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: primary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: <Widget>[
                      if (d.isCurrent)
                        const AppBadge(
                          label: 'Current',
                          variant: AppBadgeVariant.azure,
                        ),
                      if (d.pinned)
                        const AppBadge(
                          label: 'Pinned',
                          variant: AppBadgeVariant.violet,
                        ),
                      if (d.isNew)
                        const AppBadge(
                          label: 'New',
                          variant: AppBadgeVariant.jade,
                        ),
                      if (d.path != null && d.path!.isNotEmpty)
                        AppBadge(
                          label: d.path!,
                          variant: AppBadgeVariant.azure,
                        ),
                      if (d.graduationRate != null)
                        AppBadge(
                          label:
                              '${formatWwmGraduationRate(d.graduationRate)} perfect',
                          variant: AppBadgeVariant.jade,
                        ),
                    ],
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Close',
              icon: const Icon(Icons.close, size: 20),
              onPressed: () => Navigator.of(context).maybePop(),
            ),
          ],
        ),
        const SizedBox(height: 14),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          decoration: BoxDecoration(
            color: dark ? AppColors.darkCard : AppColors.lightCard,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: dark ? AppColors.darkBorder : AppColors.lightBorder,
            ),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: <Widget>[
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      customGear
                          ? 'Gear score ${formatWwmGearScore(gearScore)}'
                          : (d.dps == null ? 'DPS unavailable' : 'DPS'),
                      style: TextStyle(
                        fontSize: customGear ? 26 : 12,
                        fontWeight:
                            customGear ? FontWeight.w800 : FontWeight.w400,
                        color: customGear
                            ? (dark
                                ? AppColors.goldLight
                                : AppColors.goldOnLight)
                            : muted,
                      ),
                    ),
                    if (!customGear) ...<Widget>[
                      const SizedBox(height: 4),
                      Text(
                        formatWwmDpsFull(d.dps),
                        style: TextStyle(
                          fontSize: 34,
                          fontWeight: FontWeight.w800,
                          letterSpacing: -0.5,
                          height: 1.05,
                          color: d.dps == null
                              ? muted
                              : (dark
                                  ? AppColors.goldLight
                                  : AppColors.goldOnLight),
                          fontFeatures: const <FontFeature>[
                            FontFeature.tabularFigures(),
                          ],
                        ),
                      ),
                    ],
                    if (d.dps == null) ...<Widget>[
                      const SizedBox(height: 4),
                      Text(
                        'No DPS was calculated for this build.',
                        style: TextStyle(fontSize: 12.5, color: secondary),
                      ),
                    ],
                  ],
                ),
              ),
              if (d.dps != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text(
                    'DPS',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: muted,
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (_busy) ...<Widget>[
          const SizedBox(height: 8),
          const LinearProgressIndicator(
            minHeight: 2,
            color: AppColors.gold,
            backgroundColor: AppColors.darkBorder,
          ),
        ],
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            AppButton(
              label: 'Rename',
              icon: Icons.edit_outlined,
              variant: AppButtonVariant.secondary,
              onPressed: _busy ? null : () => unawaited(_rename(d)),
            ),
            AppButton(
              label: d.pinned ? 'Unpin' : 'Pin',
              icon: d.pinned ? Icons.push_pin : Icons.push_pin_outlined,
              variant: AppButtonVariant.secondary,
              onPressed: _busy ? null : () => unawaited(_togglePin(d)),
            ),
            AppButton(
              label: 'Delete',
              icon: Icons.delete_outline,
              variant: AppButtonVariant.danger,
              onPressed: _busy ? null : () => unawaited(_delete(d)),
            ),
          ],
        ),
        const SizedBox(height: 18),
        if (gearAdvice.hasGear) ...<Widget>[
          const SizedBox(height: 18),
          WwmGearAuditPanel(
            advice: gearAdvice,
            currentPerfection: d.graduationRate,
            report: gearReport,
            testing: _testingGear,
            progress: _gearTestProgress,
            error: _gearTestError,
            onTest: d.dps == null
                ? null
                : () => unawaited(_runGearTest(d, gearAdvice, gearTestKey)),
          ),
        ],
        const SizedBox(height: 18),
        _sectionTitle('Build', primary),
        const SizedBox(height: 8),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: dark ? AppColors.darkCard : AppColors.lightCard,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: dark ? AppColors.darkBorder : AppColors.lightBorder,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              if ((d.buildName ?? '').isNotEmpty)
                _kv('Build name', d.buildName!),
              if ((d.rotationName ?? '').isNotEmpty)
                _kv('Rotation', d.rotationName!),
              if ((d.path ?? '').isNotEmpty) _kv('Path', d.path!),
              if (d.graduationRate != null)
                _kv('Gear perfection',
                    formatWwmGraduationRate(d.graduationRate)),
              if (d.martialArts.isNotEmpty)
                _kv('Martial arts', d.martialArts.join(' / ')),
              if (d.innerWaysDetailed.isNotEmpty)
                _innerWaysBlock(d.innerWaysDetailed),
              if (d.buildName == null &&
                  d.rotationName == null &&
                  d.path == null &&
                  d.martialArts.isEmpty &&
                  d.innerWaysDetailed.isEmpty)
                Text(
                  'Custom build',
                  style: TextStyle(fontSize: 12.5, color: secondary),
                ),
            ],
          ),
        ),
        if (d.notices.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Import notices', primary),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: d.notices
                  .map((String n) => Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text('- $n',
                            style: TextStyle(fontSize: 12.5, color: secondary)),
                      ))
                  .toList(),
            ),
          ),
        ],
        if (d.breakdownRows.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('DPS breakdown', primary),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            child: Column(
              children: <Widget>[
                for (int i = 0; i < d.breakdownRows.length; i++)
                  _kv(
                    d.breakdownRows[i].label,
                    <String>[
                      if (d.breakdownRows[i].dps != null)
                        '${formatWwmDpsFull(d.breakdownRows[i].dps)} DPS'
                      else if (d.breakdownRows[i].damage != null)
                        formatWwmDpsFull(d.breakdownRows[i].damage)
                      else
                        '--',
                      if (d.breakdownRows[i].share != null)
                        '${d.breakdownRows[i].share!.toStringAsFixed(1)}%',
                    ].join(' · '),
                    last: i == d.breakdownRows.length - 1,
                  ),
              ],
            ),
          ),
        ],
        if (d.breakdown != null) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('DPS breakdown', primary),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            child: Column(
              children: <Widget>[
                _kv('Crit rate', formatWwmPercent(d.breakdown!.critRate)),
                _kv('Affinity rate',
                    formatWwmPercent(d.breakdown!.affinityRate)),
                _kv('Abrasion rate',
                    formatWwmPercent(d.breakdown!.abrasionRate)),
                _kv('Normal hit rate',
                    formatWwmPercent(d.breakdown!.normalRate)),
                _kv(
                  'Penetration',
                  formatWwmMultiplier(d.breakdown!.penetrationMult),
                ),
                _kv('Damage bonus', formatWwmPercent(d.breakdown!.dmgBonus)),
                _kv('Average hit', formatWwmCompact(d.breakdown!.avgHit)),
                _kv(
                  'Rotation',
                  formatWwmSeconds(d.breakdown!.rotationSeconds),
                  last: true,
                ),
              ],
            ),
          ),
        ],
        if (_setupOptionRows(d.setupOptions).isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Setup used', primary),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: <Widget>[
                for (final MapEntry<String, String> e
                    in _setupOptionRows(d.setupOptions))
                  _kv(e.key, e.value),
              ],
            ),
          ),
        ],
        if (d.statEntries.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Effective stats', primary),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: <Widget>[
                for (final WwmStatEntry e in d.statEntries)
                  _kv(e.label, e.value),
              ],
            ),
          ),
        ],
        if (d.statEntries.isEmpty && d.stats.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Stats', primary),
          const SizedBox(height: 8),
          Container(
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: _statRows(d.stats, dark, secondary, primary),
            ),
          ),
        ],
        if (d.gear.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Gear', primary),
          const SizedBox(height: 8),
          _gearGrid(d.gear, gearAdvice, dark, primary, secondary, muted),
        ],
        if (d.notes.isNotEmpty) ...<Widget>[
          const SizedBox(height: 18),
          _sectionTitle('Notes', primary),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: dark ? AppColors.darkCard : AppColors.lightCard,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: d.notes
                  .map((String note) => Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text(
                          '- $note',
                          style: TextStyle(fontSize: 12.5, color: secondary),
                        ),
                      ))
                  .toList(),
            ),
          ),
        ],
        const SizedBox(height: 16),
        Text(
          'Calculated by where-builds-meet website'
          '${d.siteVersion != null && d.siteVersion!.isNotEmpty ? ' | ${d.siteVersion}' : ''} | '
          'Last seen ${formatWwmRelative(d.lastSeen)} · ${d.timesSeen}x',
          style: TextStyle(fontSize: 11, color: muted),
        ),
      ],
    );
  }

  Widget _sectionTitle(String text, Color color) {
    return Text(
      text.toUpperCase(),
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w700,
        letterSpacing: 0.8,
        color: color.withValues(alpha: 0.75),
      ),
    );
  }

  Widget _kv(String label, String value, {bool last = false}) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            label,
            style: TextStyle(
              fontSize: 13,
              color: dark
                  ? AppColors.textSecondaryDark
                  : AppColors.textSecondaryLight,
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: dark
                    ? AppColors.textPrimaryDark
                    : AppColors.textPrimaryLight,
                fontFeatures: const <FontFeature>[FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Inner ways get their own stacked block: label on top, one row per

  /// inner way with its tier as a small chip, so long names never squeeze

  /// the label.

  Widget _innerWaysBlock(List<WwmInnerWay> ways) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;

    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color border = dark ? AppColors.darkBorder : AppColors.lightBorder;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Inner ways', style: TextStyle(fontSize: 13, color: secondary)),
          const SizedBox(height: 6),
          for (final WwmInnerWay w in ways)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      w.name,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: primary,
                      ),
                    ),
                  ),
                  if ((w.tier ?? '').isNotEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: border),
                      ),
                      child: Text(
                        w.tier!,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: secondary,
                        ),
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  List<Widget> _statRows(
    Map<String, num> stats,
    bool dark,
    Color secondary,
    Color primary,
  ) {
    final List<MapEntry<String, num>> entries = stats.entries.toList()
      ..sort((MapEntry<String, num> a, MapEntry<String, num> b) =>
          a.key.compareTo(b.key));

    final List<Widget> rows = <Widget>[];

    for (int i = 0; i < entries.length; i++) {
      final MapEntry<String, num> e = entries[i];

      final String label = _prettyStatKey(e.key);

      final String value = _fmtStat(e.value);

      rows.add(
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            color: i.isOdd
                ? (dark
                    ? AppColors.darkSurface.withValues(alpha: 0.5)
                    : AppColors.lightCanvas)
                : Colors.transparent,
          ),
          child: Row(
            children: <Widget>[
              Expanded(
                child: Text(
                  label,
                  style: TextStyle(fontSize: 12.5, color: secondary),
                ),
              ),
              Text(
                value,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: primary,
                  fontFeatures: const <FontFeature>[
                    FontFeature.tabularFigures(),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    }

    return rows;
  }

  String _prettyStatKey(String key) {
    if (key.isEmpty) return 'Stat';

    final String spaced = key
        .replaceAllMapped(
          RegExp(r'([a-z0-9])([A-Z])'),
          (Match m) => '${m[1]} ${m[2]}',
        )
        .replaceAll('_', ' ');

    return spaced.isEmpty
        ? key
        : '${spaced[0].toUpperCase()}${spaced.substring(1)}';
  }

  String _fmtStat(num v) {
    if (v is int) return formatWwmInt(v);

    final double d = v.toDouble();

    if (!d.isFinite) return '--';

    if (d == d.roundToDouble()) return formatWwmInt(d.round());

    return d.abs() >= 1000 ? formatWwmCompact(d) : d.toStringAsFixed(2);
  }

  String _fmtValue(double v) {
    if (!v.isFinite) return '--';

    if (v == v.roundToDouble()) return formatWwmInt(v.round());

    return v.abs() >= 1000 ? formatWwmCompact(v) : v.toStringAsFixed(1);
  }

  Widget _gearActionChip(WwmAffixAdvice advice, bool dark) {
    final Color color;
    switch (advice.action) {
      case WwmAffixAction.keep:
        color = dark ? AppColors.jade : AppColors.successOnLight;
      case WwmAffixAction.raiseValue:
        color = dark ? AppColors.goldLight : AppColors.goldOnLight;
      case WwmAffixAction.swapAffix:
        color = dark ? AppColors.orange : AppColors.warningOnLight;
      case WwmAffixAction.notCounted:
        color = dark ? AppColors.azure : AppColors.infoOnLight;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: color.withValues(alpha: 0.32)),
      ),
      child: Text(
        advice.action.label,
        style:
            TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: color),
      ),
    );
  }

  Widget _gearStatusChip(WwmSlotAudit audit, bool dark) {
    final Color color;
    switch (audit.status) {
      case 'bad':
        color = dark ? AppColors.crimson : AppColors.dangerOnLight;
      case 'check':
        color = dark ? AppColors.azure : AppColors.infoOnLight;
      case 'minor':
        color = dark ? AppColors.goldLight : AppColors.goldOnLight;
      default:
        color = dark ? AppColors.jade : AppColors.successOnLight;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        audit.statusLabel,
        style:
            TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: color),
      ),
    );
  }

  Widget _gearFixesBox(WwmSlotAudit audit, bool dark, Color primary,
      Color secondary, Color muted) {
    final Color color;
    switch (audit.status) {
      case 'bad':
        color = dark ? AppColors.orange : AppColors.warningOnLight;
      case 'check':
        color = dark ? AppColors.azure : AppColors.infoOnLight;
      case 'minor':
        color = dark ? AppColors.goldLight : AppColors.goldOnLight;
      default:
        color = dark ? AppColors.jade : AppColors.successOnLight;
    }
    final String title = audit.status == 'good'
        ? 'No urgent change'
        : (audit.status == 'check' ? 'Check this piece' : 'To raise DPS');
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(9),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: color.withValues(alpha: 0.28)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            title.toUpperCase(),
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.5,
              color: color,
            ),
          ),
          const SizedBox(height: 5),
          for (final String note in audit.notes)
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Padding(
                    padding: const EdgeInsets.only(top: 5, right: 5),
                    child: Container(
                      width: 4,
                      height: 4,
                      decoration:
                          BoxDecoration(color: color, shape: BoxShape.circle),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      note,
                      style: TextStyle(
                          fontSize: 11.5, height: 16.5, color: secondary),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _gearGrid(
    List<WwmGearPiece> gear,
    WwmGearAdvice advice,
    bool dark,
    Color primary,
    Color secondary,
    Color muted,
  ) {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final double w = constraints.maxWidth;

        final int columns = w >= 760 ? 3 : (w >= 500 ? 2 : 1);

        const double spacing = 10;

        final double itemWidth =
            ((w - spacing * (columns - 1)) / columns).clamp(220.0, w);

        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: gear
              .map((WwmGearPiece piece) => SizedBox(
                    width: itemWidth,
                    child: _gearCard(piece, advice.auditForSlot(piece.slot),
                        dark, primary, secondary, muted),
                  ))
              .toList(),
        );
      },
    );
  }

  Widget _gearCard(
    WwmGearPiece g,
    WwmSlotAudit? audit,
    bool dark,
    Color primary,
    Color secondary,
    Color muted,
  ) {
    const Color cardDark = AppColors.darkCard;

    final Color cardBg = dark ? cardDark : AppColors.lightCard;

    final Color border = dark ? AppColors.darkBorder : AppColors.lightBorder;

    final Color rarity = wwmRarityColor(g.star);

    // Builds saved before the server named slots still say "Slot N".

    const Map<int, String> slotNames = <int, String>{
      1: 'Left Weapon',
      2: 'Right Weapon',
      3: 'Helmet',
      4: 'Chestpiece',
      5: 'Greaves',
      8: 'Bracer',
      9: 'Ring',
      10: 'Disc',
      11: 'Pendant',
      21: 'Bow',
    };

    final String slotTitle =
        g.slotName.isNotEmpty && g.slotName != 'Slot ${g.slot}'
            ? g.slotName
            : (slotNames[g.slot] ?? (g.slot > 0 ? 'Slot ${g.slot}' : 'Gear'));

    final String durability = g.durability <= 0
        ? ''
        : (g.durability <= 1
            ? '${(g.durability * 100).round()}%'
            : _fmtValue(g.durability));

    final bool hasStats = g.baseAttrs.isNotEmpty || g.affixes.isNotEmpty;

    final bool open = hasStats && _openGear.contains(g.slot);

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: hasStats
          ? () => setState(() {
                if (!_openGear.remove(g.slot)) _openGear.add(g.slot);
              })
          : null,
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: cardBg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: rarity.withValues(alpha: 0.7)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                WwmIconAvatar(
                  iconUrl: g.iconUrl,
                  name: slotTitle,
                  size: 40,
                  borderColor: rarity,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        slotTitle,
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                          color: primary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: 2),
                      Wrap(
                        spacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          Text(
                            '${g.star}\u2605 ${wwmRarityName(g.star)}',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: rarity,
                            ),
                          ),
                          if (durability.isNotEmpty)
                            Text(
                              'Dur $durability',
                              style: TextStyle(fontSize: 11, color: muted),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                if (audit != null)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: _gearStatusChip(audit, dark),
                  ),
                if (hasStats)
                  Icon(
                    open ? Icons.expand_less : Icons.expand_more,
                    size: 20,
                    color: muted,
                  ),
              ],
            ),
            if (open && g.baseAttrs.isNotEmpty) ...<Widget>[
              const SizedBox(height: 8),
              Divider(height: 1, color: border),
              const SizedBox(height: 6),
              Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: Text(
                  'Fixed base stats',
                  style: TextStyle(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.4,
                    color: muted,
                  ),
                ),
              ),
              ...g.baseAttrs.map((WwmAttr a) {
                if (!a.known) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 1.5),
                    child: Text(
                      'Unrecognized #${a.key}',
                      style: TextStyle(
                        fontSize: 11.5,
                        color: muted.withValues(alpha: 0.75),
                        fontStyle: FontStyle.italic,
                      ),
                    ),
                  );
                }

                final String label = a.label.isNotEmpty ? a.label : a.key;

                return Padding(
                  padding: const EdgeInsets.symmetric(vertical: 1.5),
                  child: Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          label,
                          style: TextStyle(fontSize: 11.5, color: secondary),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      Text(
                        '+${_fmtValue(a.value)}',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: primary,
                        ),
                      ),
                    ],
                  ),
                );
              }),
            ],
            if (open && g.affixes.isNotEmpty) ...<Widget>[
              const SizedBox(height: 8),
              Divider(height: 1, color: border),
              const SizedBox(height: 6),
              ...g.affixes.map((WwmAffix a) {
                if (!a.known) {
                  final bool isSetEffect = a.kind == 'setEffect';
                  final WwmAffixAdvice? adv = audit?.adviceForAffix(a);
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        if (!isSetEffect && adv != null) ...<Widget>[
                          _gearActionChip(adv, dark),
                          const SizedBox(width: 6),
                        ],
                        Expanded(
                          child: Text(
                            isSetEffect
                                ? (a.label.isNotEmpty
                                    ? a.label
                                    : 'Set effect #${a.affixId.isNotEmpty ? a.affixId : a.key}')
                                : 'Unrecognized #${a.affixId.isNotEmpty ? a.affixId : a.key}',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: isSetEffect
                                  ? secondary
                                  : muted.withValues(alpha: 0.75),
                              fontStyle: isSetEffect
                                  ? FontStyle.normal
                                  : FontStyle.italic,
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                }

                final double rawQ = a.rollQuality.isFinite ? a.rollQuality : 0;

                final double q =
                    (rawQ > 1 ? rawQ / 100 : rawQ).clamp(0.0, 1.0).toDouble();

                final String label = a.label.isNotEmpty ? a.label : a.key;

                final Color qColor = q >= 0.8
                    ? AppColors.gold
                    : (q >= 0.5 ? AppColors.jade : AppColors.azure);

                return Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: Text(
                              label,
                              style: TextStyle(
                                fontSize: 11.5,
                                color: secondary,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          if (a.isBase)
                            Padding(
                              padding: const EdgeInsets.only(right: 4),
                              child: Text(
                                'BASE',
                                style: TextStyle(
                                  fontSize: 8.5,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.4,
                                  color: muted,
                                ),
                              ),
                            ),
                          if (audit?.adviceForAffix(a) != null)
                            Padding(
                              padding: const EdgeInsets.only(right: 6),
                              child: _gearActionChip(
                                  audit!.adviceForAffix(a)!, dark),
                            ),
                          Text(
                            a.kind == 'percent'
                                ? '${_fmtValue(a.value)}%'
                                : _fmtValue(a.value),
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: primary,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(2),
                        child: LinearProgressIndicator(
                          value: q,
                          minHeight: 3.5,
                          backgroundColor: border,
                          color: qColor,
                          semanticsLabel: 'Roll quality',
                        ),
                      ),
                    ],
                  ),
                );
              }),
            ],
            if (open && audit != null)
              _gearFixesBox(audit, dark, primary, secondary, muted),
          ],
        ),
      ),
    );
  }

  String _gearTestCacheKey(WwmBuildDetail d) =>
      '${d.id}:${d.dps}:${d.calculatedAt?.millisecondsSinceEpoch ?? 0}';

  Future<void> _runGearTest(
    WwmBuildDetail d,
    WwmGearAdvice advice,
    String cacheKey,
  ) async {
    if (_testingGear) return;
    setState(() {
      _testingGear = true;
      _gearTestProgress = const WwmGearProgress(
        done: 0,
        total: 0,
        label: 'Loading saved gear...',
      );
      _gearTestError = null;
    });
    try {
      final Map<String, dynamic> roleInfo =
          await WwmService.instance.getBuildRoleInfo(widget.buildId);
      if (!mounted) return;
      final WwmGearTestReport report = await WwmGearTester.instance.testBuild(
        cacheKey: cacheKey,
        roleInfo: roleInfo,
        advice: advice,
        baselineDps: d.dps ?? 0,
        baselinePerfect: d.graduationRate,
        optionsForPair: (List<String> arts) =>
            WwmController.instance.pairOptionsFor(arts),
        force: _gearTestReport != null ||
            WwmGearTester.instance.cached(cacheKey) != null,
        onProgress: (WwmGearProgress p) {
          if (mounted) setState(() => _gearTestProgress = p);
        },
      );
      if (!mounted) return;
      setState(() {
        _gearTestReport = report;
        _testingGear = false;
        _gearTestProgress = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _testingGear = false;
        _gearTestProgress = null;
        _gearTestError = _gearTestErrorText(e);
      });
    }
  }

  String _gearTestErrorText(Object e) {
    if (e is WwmException && e.statusCode == 404) {
      return 'Saved gear snapshot not found. Refresh this build, then try again.';
    }
    if (e is WwmTokenExpired) {
      return 'WWM login expired. Re-link on the Me page, then refresh this build.';
    }
    if (e is WwmException) return e.message;
    if (e is ApiException) {
      if (e.statusCode == 404 || e.message.contains('API endpoint not found')) {
        return 'Gear testing needs the updated server. Try again after the server update finishes.';
      }
      return e.message;
    }
    return 'Could not test gear changes right now. Try again.';
  }

  Future<void> _runAction(
    Future<void> Function() action,
    String successMessage,
  ) async {
    if (_busy) return;

    final ScaffoldMessengerState? messenger =
        ScaffoldMessenger.maybeOf(context);

    setState(() => _busy = true);

    try {
      await action();

      await WwmController.instance.loadBuilds();

      if (!mounted) return;

      _reload();

      messenger?.showSnackBar(SnackBar(content: Text(successMessage)));
    } catch (e) {
      if (!mounted) return;

      setState(() => _busy = false);

      messenger?.showSnackBar(SnackBar(content: Text(_friendlyError(e))));
    }
  }

  Future<void> _rename(WwmBuildDetail d) async {
    final TextEditingController controller = TextEditingController(
      text: d.label.isNotEmpty ? d.label : (d.matchedBuild?.name ?? ''),
    );

    final String? result = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Rename build'),
        content: TextField(
          controller: controller,
          autofocus: true,
          maxLength: 60,
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(hintText: 'e.g. PvE DPS'),
          onSubmitted: (String v) => Navigator.of(ctx).pop(v.trim()),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(controller.text.trim()),
            child: const Text('Save'),
          ),
        ],
      ),
    );

    WidgetsBinding.instance.addPostFrameCallback((_) => controller.dispose());

    if (result == null || result.isEmpty || !mounted) return;

    await _runAction(
      () => WwmService.instance.updateBuild(widget.buildId, label: result),
      'Build renamed',
    );
  }

  Future<void> _togglePin(WwmBuildDetail d) async {
    final bool next = !d.pinned;

    await _runAction(
      () => WwmService.instance.updateBuild(widget.buildId, pinned: next),
      next ? 'Build pinned' : 'Build unpinned',
    );
  }

  Future<void> _delete(WwmBuildDetail d) async {
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Delete build?'),
        content: const Text(
          'This build will be removed from your rankings and history. '
          'This cannot be undone.',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.crimson,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirmed != true || !mounted) return;

    final ScaffoldMessengerState? messenger =
        ScaffoldMessenger.maybeOf(context);

    final NavigatorState navigator = Navigator.of(context);

    setState(() => _busy = true);

    try {
      await WwmService.instance.deleteBuild(widget.buildId);

      await WwmController.instance.loadBuilds();

      if (mounted) navigator.pop();

      messenger?.showSnackBar(const SnackBar(content: Text('Build deleted')));
    } catch (e) {
      if (!mounted) return;

      setState(() => _busy = false);

      messenger?.showSnackBar(SnackBar(content: Text(_friendlyError(e))));
    }
  }
}
