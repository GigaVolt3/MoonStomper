import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../widgets/app_badge.dart';
import '../../../widgets/app_card.dart';
import '../models/wwm_models.dart';
import 'wwm_formatters.dart';

/// Circular network icon with an initials fallback. Null/empty URLs and
/// failed loads both render the fallback circle.
class WwmIconAvatar extends StatelessWidget {
  final String? iconUrl;
  final String? name;
  final double size;
  final Color? borderColor;
  final Color? backgroundColor;

  const WwmIconAvatar({
    super.key,
    this.iconUrl,
    this.name,
    this.size = 28,
    this.borderColor,
    this.backgroundColor,
  });

  @override
  Widget build(BuildContext context) {
    final String url = (iconUrl ?? '').trim();
    final Color border = borderColor ?? AppColors.darkBorder;
    final Color bg = backgroundColor ?? AppColors.goldGlow;
    final Widget fallback = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: bg,
        shape: BoxShape.circle,
        border: Border.all(color: border),
      ),
      alignment: Alignment.center,
      child: Text(
        wwmInitials(name),
        style: TextStyle(
          fontSize: (size * 0.4).clamp(9.0, 18.0),
          fontWeight: FontWeight.w700,
          color: AppColors.gold,
          height: 1,
        ),
      ),
    );
    if (url.isEmpty) return fallback;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(color: border),
      ),
      padding: EdgeInsets.all(size >= 36 ? 2 : 1),
      child: ClipOval(
        child: Image.network(
          url,
          width: size,
          height: size,
          fit: BoxFit.cover,
          errorBuilder: (BuildContext context, Object error, StackTrace? st) =>
              fallback,
        ),
      ),
    );
  }
}

/// Small named icon with tooltip, used for martial arts / inner ways /
/// mystic skills.
class WwmNamedIconChip extends StatelessWidget {
  final dynamic named;
  final double size;
  final Color? borderColor;

  const WwmNamedIconChip({
    super.key,
    required this.named,
    this.size = 28,
    this.borderColor,
  });

  @override
  Widget build(BuildContext context) {
    final String name = wwmStr(wwmGet(named, 'name'));
    final String url = wwmStr(wwmGet(named, 'iconUrl'));
    final Widget avatar = WwmIconAvatar(
      iconUrl: url,
      name: name,
      size: size,
      borderColor: borderColor,
    );
    if (name.isEmpty) return avatar;
    return Tooltip(message: name, child: avatar);
  }
}

/// A single ranked build card. Shows rank, DPS vs #1, identity, matched
/// build / confidence, icons, gear rarity pips and seen stats.
class WwmBuildCardTile extends StatelessWidget {
  final WwmBuildCard card;
  final double? bestDps;
  final VoidCallback? onTap;

  const WwmBuildCardTile({
    super.key,
    required this.card,
    this.bestDps,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color muted = dark ? AppColors.textMutedDark : AppColors.textMutedLight;

    final dynamic c = card;
    final int rank = wwmInt(wwmGet(c, 'rank'));
    final String label = wwmStr(wwmGet(c, 'label'));
    final String matchedName = wwmMatchedName(c);
    final double? dps = wwmDouble(wwmGet(c, 'dps'));
    final String dpsReason = wwmStr(wwmGet(c, 'dpsReason'));
    final dynamic gearRaw = wwmGet(c, 'gearScore');
    final num? gearScore =
        gearRaw is num ? gearRaw : num.tryParse(gearRaw?.toString() ?? '');
    final bool showGearScore = dps == null && gearScore != null;
    final double? confidence = wwmDouble(wwmGet(c, 'matchConfidence'));
    final bool pinned = wwmBool(wwmGet(c, 'pinned'));
    final bool isNew = wwmBool(wwmGet(c, 'isNew'));
    final bool isCurrent = wwmBool(wwmGet(c, 'isCurrent'));
    final int timesSeen = wwmInt(wwmGet(c, 'timesSeen'));
    final DateTime? firstSeen = _asDate(wwmGet(c, 'firstSeen'));
    final DateTime? lastSeen = _asDate(wwmGet(c, 'lastSeen'));

    final String title = label.isNotEmpty
        ? label
        : matchedName.isNotEmpty
            ? matchedName
            : (rank > 0 ? 'Build #$rank' : 'Build');

    final double best = bestDps ?? dps ?? 0;
    final double ratio = (dps != null && best > 0)
        ? (dps / best).clamp(0.0, 1.0).toDouble()
        : 0.0;

    final List<dynamic> rarities = wwmDynList(wwmGet(c, 'gearRarities'));

    return AppCard(
      onTap: onTap,
      padding: AppSpacing.all14,
      semanticLabel: '$title, rank $rank',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              _RankBadge(rank: rank),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      title,
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        color: primary,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 3),
                    if (matchedName.isNotEmpty)
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          Text(
                            'Matched: $matchedName',
                            style: TextStyle(fontSize: 12, color: secondary),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          if (formatWwmConfidence(confidence).isNotEmpty)
                            _ConfidenceChip(confidence: confidence),
                        ],
                      )
                    else
                      Text(
                        dpsReason.isNotEmpty ? dpsReason : 'Custom build',
                        style: TextStyle(
                          fontSize: 12,
                          color: dps == null
                              ? AppColors.gold
                              : (dark
                                  ? AppColors.textMutedDark
                                  : AppColors.textMutedLight),
                        ),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    if (isCurrent || pinned || isNew) ...<Widget>[
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: <Widget>[
                          if (isCurrent)
                            const AppBadge(
                              label: 'Current',
                              variant: AppBadgeVariant.azure,
                            ),
                          if (pinned)
                            const AppBadge(
                              label: 'Pinned',
                              variant: AppBadgeVariant.violet,
                            ),
                          if (isNew)
                            const AppBadge(
                              label: 'New',
                              variant: AppBadgeVariant.jade,
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: <Widget>[
                  if (showGearScore)
                    Text(
                      'Gear score ${formatWwmGearScore(gearScore)}',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: dark
                            ? AppColors.goldLight
                            : AppColors.goldOnLight,
                        fontFeatures: const <FontFeature>[
                          FontFeature.tabularFigures(),
                        ],
                      ),
                    )
                  else ...<Widget>[
                    Text(
                      formatWwmDps(dps),
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                        color: dps == null
                            ? muted
                            : (dark
                                ? AppColors.goldLight
                                : AppColors.goldOnLight),
                        fontFeatures: const <FontFeature>[
                          FontFeature.tabularFigures(),
                        ],
                      ),
                    ),
                    Text(
                      dps == null ? 'no estimate' : 'DPS',
                      style: TextStyle(fontSize: 11, color: muted),
                    ),
                  ],
                ],
              ),
            ],
          ),
          if (dps != null) ...<Widget>[
            const SizedBox(height: 10),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: ratio,
                minHeight: 6,
                backgroundColor:
                    dark ? AppColors.darkBorder : AppColors.lightBorder,
                color: rank == 1 ? AppColors.gold : AppColors.goldDark,
                semanticsLabel: 'DPS relative to the best build',
              ),
            ),
          ],
          if (_hasAnyIcons(c)) ...<Widget>[
            const SizedBox(height: 12),
            _iconRow(c),
          ],
          if (rarities.isNotEmpty) ...<Widget>[
            const SizedBox(height: 10),
            Wrap(
              spacing: 4,
              runSpacing: 4,
              children: rarities.map((dynamic g) {
                final int star = wwmInt(wwmGet(g, 'star'));
                final String slot = wwmStr(wwmGet(g, 'slot'));
                return Tooltip(
                  message:
                      '${slot.isEmpty ? 'Gear' : slot}: ${wwmRarityName(star)} ($star star)',
                  child: Container(
                    width: 24,
                    height: 7,
                    decoration: BoxDecoration(
                      color: wwmRarityColor(star),
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
          const SizedBox(height: 10),
          Text(
            'First seen ${formatWwmRelative(firstSeen)} · '
            'Last seen ${formatWwmRelative(lastSeen)} · ${timesSeen}x',
            style: TextStyle(fontSize: 11, color: muted),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }

  bool _hasAnyIcons(dynamic c) {
    if (wwmGet(c, 'martialMain') != null) return true;
    if (wwmGet(c, 'martialSub') != null) return true;
    if (wwmDynList(wwmGet(c, 'innerWays')).isNotEmpty) return true;
    return wwmDynList(wwmGet(c, 'mysticSkills')).isNotEmpty;
  }

  Widget _iconRow(dynamic c) {
    final dynamic main = wwmGet(c, 'martialMain');
    final dynamic sub = wwmGet(c, 'martialSub');
    final List<dynamic> inner = wwmDynList(wwmGet(c, 'innerWays'));
    final List<dynamic> mystic = wwmDynList(wwmGet(c, 'mysticSkills'));
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: <Widget>[
        if (main != null)
          WwmNamedIconChip(
            named: main,
            size: 34,
            borderColor: AppColors.gold,
          ),
        if (sub != null)
          WwmNamedIconChip(
            named: sub,
            size: 30,
            borderColor: AppColors.goldDark,
          ),
        if (main != null || sub != null)
          if (inner.isNotEmpty || mystic.isNotEmpty) const SizedBox(width: 4),
        ...inner.take(4).map((dynamic e) => WwmNamedIconChip(
              named: e,
              size: 26,
              borderColor: AppColors.azure,
            )),
        if (inner.isNotEmpty && mystic.isNotEmpty) const SizedBox(width: 4),
        ...mystic.take(8).map((dynamic e) => WwmNamedIconChip(
              named: e,
              size: 26,
              borderColor: AppColors.violet,
            )),
      ],
    );
  }

  DateTime? _asDate(dynamic v) {
    if (v is DateTime) return v;
    if (v is String && v.isNotEmpty) return DateTime.tryParse(v);
    return null;
  }
}

class _RankBadge extends StatelessWidget {
  final int rank;

  const _RankBadge({required this.rank});

  @override
  Widget build(BuildContext context) {
    final bool top = rank == 1;
    return Container(
      width: 40,
      height: 40,
      decoration: BoxDecoration(
        color: top ? AppColors.goldGlow : AppColors.darkCardHover,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: top ? AppColors.gold : AppColors.darkBorder,
          width: top ? 1.5 : 1,
        ),
      ),
      alignment: Alignment.center,
      child: Text(
        rank > 0 ? '#$rank' : '--',
        style: TextStyle(
          fontSize: rank >= 100 ? 13 : 15,
          fontWeight: FontWeight.w800,
          color: top ? AppColors.gold : AppColors.textSecondaryDark,
        ),
      ),
    );
  }
}

class _ConfidenceChip extends StatelessWidget {
  final double? confidence;

  const _ConfidenceChip({this.confidence});

  @override
  Widget build(BuildContext context) {
    final String label = wwmConfidenceChip(confidence);
    if (label.isEmpty) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: AppColors.jadeGlow,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: AppColors.jade.withValues(alpha: 0.5)),
      ),
      child: Text(
        label,
        style: const TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w600,
          color: AppColors.jade,
        ),
      ),
    );
  }
}

/// Confidence chip exported for the home card and detail sheet.
class WwmConfidenceChip extends StatelessWidget {
  final double? confidence;

  const WwmConfidenceChip({super.key, this.confidence});

  @override
  Widget build(BuildContext context) => _ConfidenceChip(confidence: confidence);
}

/// Fade + slide intro for newly discovered builds (~300ms).
class WwmNewBuildReveal extends StatefulWidget {
  final bool isNew;
  final Widget child;

  const WwmNewBuildReveal({
    super.key,
    required this.isNew,
    required this.child,
  });

  static const Duration duration = Duration(milliseconds: 300);

  @override
  State<WwmNewBuildReveal> createState() => _WwmNewBuildRevealState();
}

class _WwmNewBuildRevealState extends State<WwmNewBuildReveal>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  late final Animation<double> _fade;
  late final Animation<Offset> _slide;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: WwmNewBuildReveal.duration,
    );
    final CurvedAnimation curved = CurvedAnimation(
      parent: _controller,
      curve: Curves.easeOut,
    );
    _fade = curved;
    _slide = Tween<Offset>(
      begin: const Offset(0, 0.08),
      end: Offset.zero,
    ).animate(curved);
    if (widget.isNew) _controller.forward();
  }

  @override
  void didUpdateWidget(covariant WwmNewBuildReveal oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.isNew && !oldWidget.isNew) {
      _controller.forward(from: 0);
    } else if (!widget.isNew && oldWidget.isNew) {
      _controller.value = 1;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.isNew) return widget.child;
    return FadeTransition(
      opacity: _fade,
      child: SlideTransition(position: _slide, child: widget.child),
    );
  }
}
