import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../widgets/app_button.dart';
import '../wwm_gear_advisor.dart';
import '../wwm_gear_tester.dart';
import 'wwm_formatters.dart';

/// Gear audit + background-calculator test results shown on build detail.
class WwmGearAuditPanel extends StatelessWidget {
  final WwmGearAdvice advice;
  final double? currentPerfection;
  final WwmGearTestReport? report;
  final bool testing;
  final WwmGearProgress? progress;
  final String? error;
  final VoidCallback? onTest;

  const WwmGearAuditPanel({
    super.key,
    required this.advice,
    this.currentPerfection,
    this.report,
    this.testing = false,
    this.progress,
    this.error,
    this.onTest,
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
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(12, 11, 12, 10),
            decoration: BoxDecoration(
              color: gold.withValues(alpha: 0.08),
              border: Border(bottom: BorderSide(color: border)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    Text(
                      'UPGRADE SUGGESTIONS',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.7,
                        color: primary,
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: orange.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(999),
                        border:
                            Border.all(color: orange.withValues(alpha: 0.4)),
                      ),
                      child: Text(
                        'Stat audit - not DPS-tested',
                        style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w600,
                            color: orange),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'What each piece is missing. Suggestions use roll gaps and missing DPS stats - not a predicted DPS gain.',
                  style: TextStyle(fontSize: 12, height: 17, color: muted),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (currentPerfection != null) ...<Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text.rich(
                          TextSpan(
                            style: TextStyle(fontSize: 12.5, color: secondary),
                            children: <InlineSpan>[
                              TextSpan(
                                text:
                                    '${currentPerfection!.toStringAsFixed(1)}%',
                                style: TextStyle(
                                    fontWeight: FontWeight.w800,
                                    color: primary),
                              ),
                              const TextSpan(
                                  text:
                                      ' perfect - current calculator value only'),
                            ],
                          ),
                        ),
                      ),
                      if (report != null && report!.best.isNotEmpty)
                        Text(
                          'Best tested: ${formatWwmDps(report!.best.first.dps)} DPS',
                          style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: green),
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value:
                          (currentPerfection! / 100).clamp(0.0, 1.0).toDouble(),
                      minHeight: 6,
                      backgroundColor: border,
                      color: gold,
                    ),
                  ),
                  const SizedBox(height: 10),
                ],
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    if (advice.hasCandidates)
                      AppButton(
                        label:
                            report == null ? 'Test best changes' : 'Test again',
                        icon: Icons.science_outlined,
                        variant: AppButtonVariant.secondary,
                        isLoading: testing,
                        onPressed: testing ? null : onTest,
                      ),
                    if (!advice.hasCandidates)
                      Text(
                        'No gear changes found for this build.',
                        style: TextStyle(fontSize: 12, color: muted),
                      ),
                    if (!testing &&
                        advice.hasCandidates &&
                        report == null &&
                        onTest != null)
                      Text(
                        '${advice.candidates.length} changes ready to test',
                        style: TextStyle(fontSize: 11.5, color: muted),
                      ),
                    if (!testing &&
                        advice.hasCandidates &&
                        report == null &&
                        onTest == null)
                      Text(
                        'DPS unavailable for this build - cannot compare changes.',
                        style: TextStyle(fontSize: 11.5, color: muted),
                      ),
                  ],
                ),
                if (testing) ...<Widget>[
                  const SizedBox(height: 10),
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
                  const SizedBox(height: 6),
                  Text(
                    progress != null && progress!.total > 0
                        ? 'Testing ${progress!.done + 1}/${progress!.total}: ${progress!.label}'
                        : (progress?.label ?? 'Loading saved gear...'),
                    style: TextStyle(fontSize: 11.5, color: secondary),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Runs in a background calculator WebView. You can keep scrolling.',
                    style: TextStyle(fontSize: 11, color: muted),
                  ),
                ],
                if (error != null) ...<Widget>[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(9),
                    decoration: BoxDecoration(
                      color: AppColors.crimson.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(9),
                      border: Border.all(
                          color: AppColors.crimson.withValues(alpha: 0.35)),
                    ),
                    child: Text(
                      error!,
                      style: TextStyle(
                        fontSize: 11.5,
                        color:
                            dark ? AppColors.crimson : AppColors.dangerOnLight,
                      ),
                    ),
                  ),
                ],
                if (advice.goodKeep.isNotEmpty ||
                    advice.badReplace.isNotEmpty ||
                    advice.raiseValue.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                    decoration: BoxDecoration(
                      color:
                          dark ? AppColors.darkSurface : AppColors.lightCanvas,
                      borderRadius: BorderRadius.circular(9),
                      border: Border.all(color: border),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        if (advice.goodKeep.isNotEmpty)
                          _auditLine('Good - keep:', advice.goodKeep.join(', '),
                              green, secondary),
                        if (advice.badReplace.isNotEmpty)
                          _auditLine('Bad - replace:',
                              advice.badReplace.join('; '), orange, secondary),
                        if (advice.raiseValue.isNotEmpty)
                          _auditLine('Raise value:',
                              advice.raiseValue.join('; '), gold, secondary),
                      ],
                    ),
                  ),
                ],
                if (report != null) ...<Widget>[
                  const SizedBox(height: 12),
                  _testedResults(report!, dark, primary, secondary, muted,
                      green, orange, border),
                ],
                const SizedBox(height: 10),
                Text(
                  'For every affix: Swap affix = a different stat helps more; Raise value = right stat, number is too low. '
                  'Tested results are real calculator re-runs with the modified gear JSON. "Best" means best among tested changes.',
                  style: TextStyle(fontSize: 11, height: 16, color: muted),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _auditLine(String label, String text, Color color, Color body) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Text.rich(
        TextSpan(
          style: TextStyle(fontSize: 11.5, height: 17, color: body),
          children: <InlineSpan>[
            TextSpan(
                text: '$label ',
                style: TextStyle(fontWeight: FontWeight.w700, color: color)),
            TextSpan(text: text),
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
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: green.withValues(alpha: dark ? 0.07 : 0.06),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: green.withValues(alpha: 0.38)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: green.withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: green.withValues(alpha: 0.4)),
                ),
                child: Text(
                  'Tested with calculator',
                  style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: green),
                ),
              ),
              Text(
                'Best gear combinations found',
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: primary),
              ),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            'Compared with saved ${formatWwmDpsFull(report.baselineDps)} DPS · '
            '${report.testedCount} tests (${report.singleCount} single) · $took',
            style: TextStyle(fontSize: 11, color: muted),
          ),
          const SizedBox(height: 9),
          if (report.best.isEmpty)
            Text(
              'Every tested change was rejected or timed out. Nothing to recommend yet.',
              style: TextStyle(fontSize: 12, color: secondary),
            ),
          for (int i = 0; i < report.best.length; i++) ...<Widget>[
            if (i > 0) const SizedBox(height: 8),
            _outcomeCard(report.best[i], i, dark, primary, secondary, muted,
                green, orange, border),
          ],
          if (report.notes.isNotEmpty) ...<Widget>[
            const SizedBox(height: 7),
            Text(
              report.notes.take(3).join(' · '),
              style: TextStyle(fontSize: 10.5, height: 15, color: muted),
            ),
          ],
          if (advice.goodKeep.isNotEmpty) ...<Widget>[
            const SizedBox(height: 7),
            Text.rich(
              TextSpan(
                style: TextStyle(fontSize: 11.5, height: 17, color: secondary),
                children: <InlineSpan>[
                  TextSpan(
                    text: 'Keep as-is: ',
                    style: TextStyle(fontWeight: FontWeight.w700, color: green),
                  ),
                  TextSpan(text: advice.goodKeep.join(', ')),
                ],
              ),
            ),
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
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: dark ? AppColors.darkSurface : AppColors.lightCanvas,
        borderRadius: BorderRadius.circular(9),
        border:
            Border.all(color: best ? green.withValues(alpha: 0.45) : border),
      ),
      child: Column(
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
                        fontSize: 10.5,
                        fontWeight: FontWeight.w800,
                        color: best ? green : secondary,
                      ),
                    ),
                    Text(
                      o.actionLabel,
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: primary),
                    ),
                  ],
                ),
              ),
              Text(
                '${formatWwmDpsFull(o.dps)} DPS',
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w800,
                  color: primary,
                  fontFeatures: const <FontFeature>[
                    FontFeature.tabularFigures()
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 3),
          Text(
            '$sign${formatWwmDpsFull(o.dpsDelta)} DPS ($sign${pct.toStringAsFixed(1)}%)$perfect',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: o.dpsDelta >= 0 ? green : orange,
            ),
          ),
          const SizedBox(height: 7),
          for (final WwmGearMutation m in o.mutations)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: (m.actionLabel == 'Swap affix'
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
                        color: m.actionLabel == 'Swap affix'
                            ? orange
                            : (dark
                                ? AppColors.goldLight
                                : AppColors.goldOnLight),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      m.changeText,
                      style: TextStyle(
                          fontSize: 11.5, height: 16, color: secondary),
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
