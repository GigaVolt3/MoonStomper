import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../wwm_gear_advisor.dart';
import '../wwm_gear_tester.dart';
import 'wwm_formatters.dart';

/// Compact gear audit + background-calculator test results on build detail.
class WwmGearAuditPanel extends StatelessWidget {
  final WwmGearAdvice advice;
  final double? currentPerfection;
  final WwmGearTestReport? report;
  final bool testing;
  final WwmGearProgress? progress;
  final String? error;
  final VoidCallback? onTest;
  final WwmGearTestSpeed speed;
  final ValueChanged<WwmGearTestSpeed>? onSpeedChanged;

  const WwmGearAuditPanel({
    super.key,
    required this.advice,
    this.currentPerfection,
    this.report,
    this.testing = false,
    this.progress,
    this.error,
    this.onTest,
    this.speed = WwmGearTestSpeed.normal,
    this.onSpeedChanged,
  });

  @override
  Widget build(BuildContext context) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;
    final Color cardBg = dark ? AppColors.darkCard : AppColors.lightCard;
    final Color border = dark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color muted =
        dark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color gold = dark ? AppColors.gold : AppColors.goldOnLight;
    final Color green = dark ? AppColors.jade : AppColors.successOnLight;
    final Color orange = dark ? AppColors.orange : AppColors.warningOnLight;

    return Container(
      width: double.infinity,
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: gold.withValues(alpha: 0.38)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: gold.withValues(alpha: 0.08),
              border: Border(bottom: BorderSide(color: border)),
            ),
            child: Wrap(
              spacing: 8,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: <Widget>[
                Text(
                  'UPGRADE TESTS',
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.7,
                    color: primary,
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: orange.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: orange.withValues(alpha: 0.4)),
                  ),
                  child: Text(
                    report == null ? 'Not tested yet' : 'Calculator tested',
                    style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w600,
                        color: orange),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(10),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (currentPerfection != null) ...<Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text.rich(
                          TextSpan(
                            style: TextStyle(fontSize: 12, color: secondary),
                            children: <InlineSpan>[
                              TextSpan(
                                text:
                                    '${currentPerfection!.toStringAsFixed(1)}%',
                                style: TextStyle(
                                    fontWeight: FontWeight.w800,
                                    color: primary),
                              ),
                              const TextSpan(text: ' perfect'),
                            ],
                          ),
                        ),
                      ),
                      if (report != null && report!.best.isNotEmpty)
                        Text(
                          'Best tested: ${formatWwmDps(report!.best.first.dps)} DPS',
                          style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: green),
                        ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value:
                          (currentPerfection! / 100).clamp(0.0, 1.0).toDouble(),
                      minHeight: 4,
                      backgroundColor: border,
                      color: gold,
                    ),
                  ),
                  const SizedBox(height: 8),
                ],
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    if (advice.hasCandidates)
                      _testButton(dark, primary)
                    else
                      Text(
                        'No gear changes found for this build.',
                        style: TextStyle(fontSize: 11.5, color: muted),
                      ),
                    if (advice.hasCandidates && onSpeedChanged != null)
                      _speedButton(dark, primary, secondary, muted, border),
                    if (!testing &&
                        advice.hasCandidates &&
                        report == null &&
                        onTest != null)
                      Text(
                        '${advice.candidates.length} legal changes found',
                        style: TextStyle(fontSize: 11, color: muted),
                      ),
                    if (!testing &&
                        advice.hasCandidates &&
                        report == null &&
                        onTest == null)
                      Text(
                        'DPS unavailable - cannot compare changes.',
                        style: TextStyle(fontSize: 11, color: muted),
                      ),
                  ],
                ),
                if (advice.hasCandidates && onSpeedChanged != null) ...<Widget>[
                  const SizedBox(height: 4),
                  Text(
                    'Faster = more parallel calculators, more CPU and memory overhead.',
                    style: TextStyle(fontSize: 10, height: 1.3, color: muted),
                  ),
                ],
                if (testing) ...<Widget>[
                  const SizedBox(height: 8),
                  LinearProgressIndicator(
                    value: progress != null && progress!.total > 0
                        ? (progress!.done / progress!.total)
                            .clamp(0.0, 1.0)
                            .toDouble()
                        : null,
                    minHeight: 3,
                    backgroundColor: border,
                    color: gold,
                  ),
                  const SizedBox(height: 5),
                  Text(
                    progress != null && progress!.total > 0
                        ? 'Testing ${progress!.done + 1}/${progress!.total}: ${progress!.label}'
                        : (progress?.label ?? 'Loading saved gear...'),
                    style: TextStyle(fontSize: 11, color: secondary),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
                if (error != null) ...<Widget>[
                  const SizedBox(height: 8),
                  Container(
                    width: double.infinity,
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                    decoration: BoxDecoration(
                      color: AppColors.crimson.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                          color: AppColors.crimson.withValues(alpha: 0.35)),
                    ),
                    child: Text(
                      error!,
                      style: TextStyle(
                        fontSize: 11,
                        color:
                            dark ? AppColors.crimson : AppColors.dangerOnLight,
                      ),
                    ),
                  ),
                ],
                if (report != null) ...<Widget>[
                  const SizedBox(height: 8),
                  _testedResults(report!, dark, primary, secondary, muted,
                      green, orange, border),
                ],
                if (report == null && error == null && !testing) ...<Widget>[
                  const SizedBox(height: 6),
                  Text(
                    'Tests legal stat changes in the calculator. Only higher-DPS upgrades are shown.',
                    style: TextStyle(fontSize: 10.5, height: 1.3, color: muted),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _testButton(bool dark, Color primary) {
    return TextButton.icon(
      onPressed: testing ? null : onTest,
      icon: testing
          ? SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: dark ? AppColors.gold : AppColors.goldOnLight,
              ),
            )
          : Icon(Icons.science_outlined,
              size: 16, color: dark ? AppColors.gold : AppColors.goldOnLight),
      label: Text(report == null ? 'Test upgrades' : 'Test again'),
      style: TextButton.styleFrom(
        foregroundColor: primary,
        backgroundColor:
            dark ? AppColors.darkCardHover : AppColors.lightCardHover,
        minimumSize: const Size(0, 34),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        visualDensity: VisualDensity.compact,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(8),
          side: BorderSide(
              color: dark ? AppColors.darkBorder : AppColors.lightBorder),
        ),
      ),
    );
  }

  String _speedLabel(WwmGearTestSpeed value) {
    switch (value) {
      case WwmGearTestSpeed.normal:
        return 'Normal';
      case WwmGearTestSpeed.fast:
        return 'Fast';
      case WwmGearTestSpeed.max:
        return 'Max';
    }
  }

  String _speedHint(WwmGearTestSpeed value) {
    switch (value) {
      case WwmGearTestSpeed.normal:
        return 'Default balance of speed and resources.';
      case WwmGearTestSpeed.fast:
        return 'Faster, more CPU and memory overhead.';
      case WwmGearTestSpeed.max:
        return 'Fastest, highest CPU and memory overhead.';
    }
  }

  Widget _speedButton(
    bool dark,
    Color primary,
    Color secondary,
    Color muted,
    Color border,
  ) {
    final int lanes = WwmGearTester.lanesForSpeed(speed);
    final Color gold = dark ? AppColors.gold : AppColors.goldOnLight;
    final Color bg = dark ? AppColors.darkCardHover : AppColors.lightCardHover;
    return PopupMenuButton<WwmGearTestSpeed>(
      enabled: !testing,
      tooltip: 'Processing speed',
      initialValue: speed,
      onSelected: onSpeedChanged,
      position: PopupMenuPosition.under,
      color: dark ? AppColors.darkCard : AppColors.lightCard,
      constraints: const BoxConstraints(minWidth: 270, maxWidth: 340),
      itemBuilder: (BuildContext context) => <PopupMenuEntry<WwmGearTestSpeed>>[
        for (final WwmGearTestSpeed s in WwmGearTestSpeed.values)
          PopupMenuItem<WwmGearTestSpeed>(
            value: s,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Icon(
                  s == speed
                      ? Icons.radio_button_checked
                      : Icons.radio_button_off,
                  size: 16,
                  color: s == speed ? gold : muted,
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Text(
                        '${_speedLabel(s)} - '
                        '${WwmGearTester.lanesForSpeed(s)} parallel',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: primary,
                        ),
                      ),
                      Text(
                        _speedHint(s),
                        style: TextStyle(
                          fontSize: 10.5,
                          height: 1.25,
                          color: secondary,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        constraints: const BoxConstraints(minHeight: 34),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Icon(Icons.speed_outlined, size: 16, color: gold),
            const SizedBox(width: 5),
            Text(
              'Speed: ${_speedLabel(speed)} ($lanes parallel)',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: primary,
              ),
            ),
            Icon(Icons.arrow_drop_down, size: 18, color: secondary),
          ],
        ),
      ),
    );
  }

  Widget _testedResults(
    WwmGearTestReport report,
    bool dark,
    Color primary,
    Color secondary,
    Color muted,
    Color green,
    Color orange,
    Color border,
  ) {
    final Duration d = report.elapsed;
    final String took = d.inMinutes > 0
        ? '${d.inMinutes}m ${d.inSeconds % 60}s'
        : '${d.inSeconds}s';
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: green.withValues(alpha: dark ? 0.07 : 0.06),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: green.withValues(alpha: 0.38)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 5,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                  color: green.withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: green.withValues(alpha: 0.4)),
                ),
                child: Text(
                  'Tested with calculator',
                  style: TextStyle(
                      fontSize: 10, fontWeight: FontWeight.w700, color: green),
                ),
              ),
              Text(
                'Best tested upgrades',
                style: TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w700, color: primary),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'vs saved ${formatWwmDpsFull(report.baselineDps)} DPS · '
            '${report.testedCount} tests · $took',
            style: TextStyle(fontSize: 10.5, color: muted),
          ),
          const SizedBox(height: 7),
          if (report.best.isEmpty)
            Text(
              'No tested change gave higher DPS.',
              style: TextStyle(fontSize: 11.5, color: secondary),
            ),
          for (int i = 0; i < report.best.length; i++) ...<Widget>[
            if (i > 0) const SizedBox(height: 6),
            _outcomeCard(report.best[i], i, dark, primary, secondary, muted,
                green, orange, border),
          ],
        ],
      ),
    );
  }

  Widget _outcomeCard(
    WwmGearTestOutcome o,
    int index,
    bool dark,
    Color primary,
    Color secondary,
    Color muted,
    Color green,
    Color orange,
    Color border,
  ) {
    final bool best = index == 0;
    final double pct =
        o.dpsDelta == 0 ? 0 : (o.dpsDelta / (o.dps - o.dpsDelta)) * 100;
    final String sign = o.dpsDelta >= 0 ? '+' : '';
    final String perfect = o.graduationRate == null
        ? ''
        : ' · ${o.graduationRate!.toStringAsFixed(1)}% perfect'
            '${o.perfectDelta == null ? '' : ' ($sign${o.perfectDelta!.toStringAsFixed(1)})'}';
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: dark ? AppColors.darkSurface : AppColors.lightCanvas,
        borderRadius: BorderRadius.circular(8),
        border:
            Border.all(color: best ? green.withValues(alpha: 0.45) : border),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Expanded(
                child: Wrap(
                  spacing: 6,
                  runSpacing: 2,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    Text(
                      best ? '#1 BEST' : '#${index + 1}',
                      style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        color: best ? green : secondary,
                      ),
                    ),
                    Text(
                      o.actionLabel,
                      style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: primary),
                    ),
                  ],
                ),
              ),
              Text(
                '${formatWwmDpsFull(o.dps)} DPS',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: primary,
                  fontFeatures: const <FontFeature>[
                    FontFeature.tabularFigures()
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            '$sign${formatWwmDpsFull(o.dpsDelta)} DPS ($sign${pct.toStringAsFixed(1)}%)$perfect',
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: o.dpsDelta >= 0 ? green : orange,
            ),
          ),
          if (o.equivalentChanges.isNotEmpty) ...<Widget>[
            const SizedBox(height: 3),
            Text(
              'Same result: ${o.equivalentChanges.join(' or ')}',
              style: TextStyle(fontSize: 10.5, height: 1.3, color: muted),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ],
          const SizedBox(height: 5),
          for (final WwmGearMutation m in o.mutations)
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                    decoration: BoxDecoration(
                      color: (m.actionLabel == 'Change stat'
                              ? orange
                              : AppColors.gold)
                          .withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(5),
                    ),
                    child: Text(
                      m.actionLabel,
                      style: TextStyle(
                        fontSize: 9.5,
                        fontWeight: FontWeight.w800,
                        color: m.actionLabel == 'Change stat'
                            ? orange
                            : (dark
                                ? AppColors.goldLight
                                : AppColors.goldOnLight),
                      ),
                    ),
                  ),
                  const SizedBox(width: 5),
                  Expanded(
                    child: Text(
                      m.changeText,
                      style: TextStyle(
                          fontSize: 11, height: 1.35, color: secondary),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
