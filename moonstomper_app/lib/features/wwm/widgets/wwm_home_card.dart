import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../widgets/app_button.dart';
import '../../../widgets/app_card.dart';
import '../../../widgets/skeleton_loader.dart';
import '../models/wwm_models.dart';
import '../wwm_controller.dart';
import 'wwm_build_card.dart';
import 'wwm_build_detail_sheet.dart';
import 'wwm_formatters.dart';

/// Home hub card: top estimate build DPS plus the next three builds.
class WwmHomeCard extends StatefulWidget {
  const WwmHomeCard({super.key});

  @override
  State<WwmHomeCard> createState() => _WwmHomeCardState();
}

class _WwmHomeCardState extends State<WwmHomeCard> {
  WwmController get _controller => WwmController.instance;

  Future<void> _refresh() async {
    final WwmFetchResult result = await _controller.fetchNow();
    if (!mounted) return;
    final ScaffoldMessengerState? messenger = ScaffoldMessenger.maybeOf(context);
    if (result == WwmFetchResult.debounced) {
      messenger?.showSnackBar(
        const SnackBar(content: Text('Fetched just now')),
      );
      return;
    }
    if (result != WwmFetchResult.fetched) return;
    final WwmSnapshotResult? res = _controller.lastSnapshotResult;
    if (res != null && res.isNewBuild) {
      final int rank = res.rank > 0 ? res.rank : res.build.rank;
      messenger?.showSnackBar(
        SnackBar(content: Text('New build detected · ranked #$rank')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _controller,
      builder: (BuildContext context, Widget? _) {
        final bool dark = Theme.of(context).brightness == Brightness.dark;
        final WwmStatus status = _controller.status;
        final WwmLink? link = _controller.link;
        final List<WwmBuildCard> builds = _controller.builds;
        final bool unlinked = status == WwmStatus.unlinked ||
            (link == null &&
                status == WwmStatus.idle &&
                builds.isEmpty &&
                _controller.error == null);

        final Widget body;
        if (unlinked) {
          body = _teaser(context, dark);
        } else if (status == WwmStatus.error &&
            link == null &&
            builds.isEmpty) {
          body = _errorChip(context, dark);
        } else if (link == null && builds.isEmpty) {
          body = _loadingSkeleton();
        } else {
          body = _linkedBody(context, dark, status, link, builds);
        }

        return AppCard(
          padding: AppSpacing.all16,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                'WHERE WINDS MEET',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.8,
                  color: dark
                      ? AppColors.textSecondaryDark
                      : AppColors.textSecondaryLight,
                ),
              ),
              const SizedBox(height: 10),
              body,
            ],
          ),
        );
      },
    );
  }

  Widget _teaser(BuildContext context, bool dark) {
    final Color textColor =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    return Row(
      children: <Widget>[
        const Icon(Icons.auto_graph, size: 20, color: AppColors.gold),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            'Link Where Winds Meet to see your build DPS',
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w500,
              color: textColor,
            ),
          ),
        ),
        const SizedBox(width: 10),
        AppButton(
          label: 'Link',
          variant: AppButtonVariant.primary,
          onPressed: () => context.push('/me/wwm/link'),
        ),
      ],
    );
  }

  Widget _errorChip(BuildContext context, bool dark) {
    final String? err = _controller.error;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.crimsonGlow,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.crimson.withValues(alpha: 0.45)),
      ),
      child: Row(
        children: <Widget>[
          const Icon(Icons.error_outline, size: 18, color: AppColors.crimson),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              "Couldn't load build DPS."
              '${(err ?? '').trim().isNotEmpty ? ' ${err!.trim()}' : ''}',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 12.5,
                color: AppColors.textPrimaryDark,
              ),
            ),
          ),
          TextButton(
            onPressed: () => unawaited(_refresh()),
            child: const Text('Retry'),
          ),
        ],
      ),
    );
  }

  Widget _loadingSkeleton() {
    return const Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        SkeletonLoader(width: 120, height: 12),
        SizedBox(height: 10),
        SkeletonLoader(width: 190, height: 32),
        SizedBox(height: 8),
        SkeletonLoader(width: 220, height: 14),
        SizedBox(height: 14),
        Row(
          children: <Widget>[
            Expanded(child: SkeletonLoader(width: double.infinity, height: 68)),
            SizedBox(width: 8),
            Expanded(child: SkeletonLoader(width: double.infinity, height: 68)),
            SizedBox(width: 8),
            Expanded(child: SkeletonLoader(width: double.infinity, height: 68)),
          ],
        ),
      ],
    );
  }

  Widget _linkedBody(
    BuildContext context,
    bool dark,
    WwmStatus status,
    WwmLink? link,
    List<WwmBuildCard> builds,
  ) {
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color muted = dark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final bool fetching = status == WwmStatus.fetching;
    final bool needsRelogin = status == WwmStatus.needsRelogin;
    final DateTime? updatedAt = _controller.lastFetchAt ?? link?.lastFetchAt;
    final String name = link == null
        ? 'Wanderer'
        : (link.roleName.isNotEmpty ? link.roleName : 'Wanderer');
    final String school = link?.school.name ?? '';

    final Widget content;
    if (builds.isEmpty) {
      if (fetching) {
        content = _loadingSkeleton();
      } else {
        content = Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              'No builds yet. Fetch now to estimate your build DPS.',
              style: TextStyle(fontSize: 13, color: secondary),
            ),
            const SizedBox(height: 10),
            AppButton(
              label: 'Fetch now',
              icon: Icons.refresh,
              variant: AppButtonVariant.secondary,
              onPressed: () => unawaited(_refresh()),
            ),
          ],
        );
      }
    } else {
      final WwmBuildCard top = _topBuild(builds);
      final double? topDps = top.dps;
      final String topMatched = top.matchedBuild?.name ?? '';
      final String topTitle = top.label.isNotEmpty
          ? top.label
          : (topMatched.isNotEmpty
              ? topMatched
              : (top.rank > 0 ? 'Build #${top.rank}' : 'Build'));
      final List<WwmBuildCard> rest = builds
          .where((WwmBuildCard b) => b.id != top.id)
          .toList()
        ..sort((WwmBuildCard a, WwmBuildCard b) {
          final int ra = a.rank > 0 ? a.rank : 999;
          final int rb = b.rank > 0 ? b.rank : 999;
          return ra.compareTo(rb);
        });
      final List<WwmBuildCard> next = rest.take(3).toList();

      content = Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          if (fetching) ...<Widget>[
            const LinearProgressIndicator(
              minHeight: 2,
              color: AppColors.gold,
              backgroundColor: AppColors.darkBorder,
            ),
            const SizedBox(height: 10),
          ],
          InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: top.id.isEmpty
                ? null
                : () => showWwmBuildDetailSheet(context, top.id),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    top.dps == null
                        ? 'DPS estimate unavailable'
                        : 'Estimated DPS',
                    style: TextStyle(fontSize: 11.5, color: muted),
                  ),
                  const SizedBox(height: 2),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: <Widget>[
                      Flexible(
                        child: Text(
                          formatWwmDps(topDps),
                          style: TextStyle(
                            fontSize: 36,
                            fontWeight: FontWeight.w800,
                            letterSpacing: -0.5,
                            height: 1.05,
                            color: topDps == null
                                ? muted
                                : (dark
                                    ? AppColors.goldLight
                                    : AppColors.goldOnLight),
                            fontFeatures: const <FontFeature>[
                              FontFeature.tabularFigures(),
                            ],
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 8),
                      if (formatWwmConfidence(top.matchConfidence).isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 5),
                          child: WwmConfidenceChip(
                            confidence: top.matchConfidence,
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    topTitle,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: primary,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  if (top.label.isNotEmpty && topMatched.isNotEmpty)
                    Text(
                      topMatched,
                      style: TextStyle(fontSize: 12, color: secondary),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  if (top.dps == null && (top.dpsReason ?? '').isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      top.dpsReason!,
                      style: TextStyle(fontSize: 12, color: secondary),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ],
              ),
            ),
          ),
          if (next.isNotEmpty) ...<Widget>[
            const SizedBox(height: 12),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: next
                    .map((WwmBuildCard b) => Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: _miniBuild(
                            context,
                            dark,
                            b,
                            topDps,
                            primary,
                            secondary,
                            muted,
                          ),
                        ))
                    .toList(),
              ),
            ),
          ],
          const SizedBox(height: 4),
          Row(
            children: <Widget>[
              Text(
                '${builds.length} ${builds.length == 1 ? 'build' : 'builds'} tracked',
                style: TextStyle(fontSize: 11.5, color: muted),
              ),
              const Spacer(),
              TextButton(
                onPressed: () => context.push('/me/wwm'),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  minimumSize: const Size(0, 36),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: const Text('See all builds'),
              ),
            ],
          ),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: <Widget>[
            WwmIconAvatar(
              iconUrl: link?.school.iconUrl,
              name: name,
              size: 38,
              borderColor: AppColors.gold.withValues(alpha: 0.5),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    name,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: primary,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 1),
                  Text(
                    <String>[
                      if (school.isNotEmpty) school,
                      'Updated ${formatWwmRelative(updatedAt)}',
                    ].join(' · '),
                    style: TextStyle(fontSize: 11.5, color: muted),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            if (fetching)
              const Padding(
                padding: EdgeInsets.all(10),
                child: SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: AppColors.gold,
                  ),
                ),
              )
            else
              IconButton(
                tooltip: 'Refresh DPS',
                onPressed: () => unawaited(_refresh()),
                icon: const Icon(Icons.refresh, size: 20),
                color: dark ? AppColors.gold : AppColors.goldOnLight,
                visualDensity: VisualDensity.compact,
              ),
          ],
        ),
        if (needsRelogin) ...<Widget>[
          const SizedBox(height: 10),
          _reloginBanner(context, dark),
        ] else if (status == WwmStatus.error) ...<Widget>[
          const SizedBox(height: 10),
          _errorChip(context, dark),
        ],
        const SizedBox(height: 12),
        content,
      ],
    );
  }

  Widget _reloginBanner(BuildContext context, bool dark) {
    return Material(
      color: AppColors.gold.withValues(alpha: dark ? 0.14 : 0.16),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: () => context.push('/me/wwm/link'),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.gold.withValues(alpha: 0.45)),
          ),
          child: Row(
            children: <Widget>[
              const Icon(
                Icons.warning_amber_rounded,
                size: 18,
                color: AppColors.gold,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Re-login needed to refresh DPS',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: dark
                        ? AppColors.goldLight
                        : AppColors.goldOnLightStrong,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                'Re-login',
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: dark ? AppColors.gold : AppColors.goldOnLight,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _miniBuild(
    BuildContext context,
    bool dark,
    WwmBuildCard b,
    double? topDps,
    Color primary,
    Color secondary,
    Color muted,
  ) {
    final double? dps = b.dps;
    final num? gearScore = dps == null ? b.gearScore : null;
    String delta = '';
    Color deltaColor = muted;
    if (dps != null && topDps != null && topDps > 0) {
      final double pct = (dps - topDps) / topDps * 100;
      final String sign = pct > 0 ? '+' : '';
      delta = '$sign${pct.toStringAsFixed(0)}%';
      deltaColor = pct >= 0 ? AppColors.jade : AppColors.crimson;
    }
    final String matched = b.matchedBuild?.name ?? '';
    final String title = b.label.isNotEmpty
        ? b.label
        : (matched.isNotEmpty ? matched : 'Build #${b.rank}');
    final List<WwmNamedIcon> miniIcons = <WwmNamedIcon>[
      if (b.martialMain.name.isNotEmpty || b.martialMain.iconUrl.isNotEmpty)
        b.martialMain,
      if (b.martialSub.name.isNotEmpty || b.martialSub.iconUrl.isNotEmpty)
        b.martialSub,
      ...b.innerWays.take(2),
    ];

    return WwmNewBuildReveal(
      isNew: b.isNew,
      child: Material(
        color: dark ? AppColors.darkSurface : AppColors.lightCardHover,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: b.id.isEmpty
              ? null
              : () => showWwmBuildDetailSheet(context, b.id),
          child: Container(
            width: 148,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              border: Border.all(
                color: dark ? AppColors.darkBorder : AppColors.lightBorder,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Text(
                      b.rank > 0 ? '#${b.rank}' : '--',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: b.rank == 1 ? AppColors.gold : muted,
                      ),
                    ),
                    const Spacer(),
                    if (delta.isNotEmpty)
                      Text(
                        delta,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: deltaColor,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  gearScore != null
                      ? 'Gear score ${formatWwmGearScore(gearScore)}'
                      : formatWwmDps(dps),
                  style: TextStyle(
                    fontSize: gearScore != null ? 13 : 17,
                    fontWeight: FontWeight.w700,
                    color: (dps == null && gearScore == null)
                        ? muted
                        : (dark
                            ? AppColors.goldLight
                            : AppColors.goldOnLight),
                    fontFeatures: const <FontFeature>[
                      FontFeature.tabularFigures(),
                    ],
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 6),
                SizedBox(
                  height: 22,
                  child: miniIcons.isEmpty
                      ? Text(
                          'Custom',
                          style: TextStyle(fontSize: 11, color: secondary),
                        )
                      : Row(
                          children: miniIcons
                              .take(4)
                              .map((WwmNamedIcon icon) => Padding(
                                    padding: const EdgeInsets.only(right: 4),
                                    child: WwmNamedIconChip(
                                      named: icon,
                                      size: 22,
                                      borderColor: dark
                                          ? AppColors.darkBorder
                                          : AppColors.lightBorder,
                                    ),
                                  ))
                              .toList(),
                        ),
                ),
                const SizedBox(height: 6),
                Text(
                  title,
                  style: TextStyle(fontSize: 11.5, color: secondary),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  WwmBuildCard _topBuild(List<WwmBuildCard> builds) {
    for (final WwmBuildCard b in builds) {
      if (b.rank == 1) return b;
    }
    WwmBuildCard best = builds.first;
    for (final WwmBuildCard b in builds) {
      if ((b.dps ?? -1) > (best.dps ?? -1)) best = b;
    }
    return best;
  }
}
