import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';

/// Manage section pills; index matches the Manage [TabBarView] ordering.

/// One Manage section pill. [id] is used for stable widget keys in tests.
class GuildAdminPillTab {
  const GuildAdminPillTab({
    required this.id,
    required this.text,
    required this.icon,
  });

  final String id;
  final String text;
  final IconData icon;
}

/// Horizontal, scrollable pill row for the Manage sections. Mirrors the web
/// manage sub-nav: rounded 999, accent-soft fill + accent border selected.
class GuildAdminSectionNav extends StatefulWidget {
  const GuildAdminSectionNav({
    super.key,
    required this.tabs,
    required this.selectedIndex,
    required this.onSelected,
    this.onWikiModeration,
  });

  final List<GuildAdminPillTab> tabs;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final VoidCallback? onWikiModeration;

  @override
  State<GuildAdminSectionNav> createState() => _GuildAdminSectionNavState();
}

class _GuildAdminSectionNavState extends State<GuildAdminSectionNav> {
  final Map<String, GlobalKey> _pillKeys = <String, GlobalKey>{};
  final GlobalKey _scrollKey = GlobalKey();
  final ScrollController _scrollController = ScrollController();

  GlobalKey _keyFor(String id) =>
      _pillKeys.putIfAbsent(id, () => GlobalKey());

  String? get _activeId {
    if (widget.selectedIndex < 0 ||
        widget.selectedIndex >= widget.tabs.length) {
      return null;
    }
    return widget.tabs[widget.selectedIndex].id;
  }

  @override
  void initState() {
    super.initState();
    _scheduleEnsureActive();
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant GuildAdminSectionNav oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.selectedIndex != widget.selectedIndex) {
      _scheduleEnsureActive();
    }
  }

  void _scheduleEnsureActive() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final String? id = _activeId;
      if (id == null) return;
      final BuildContext? activeContext = _pillKeys[id]?.currentContext;
      if (activeContext == null || !activeContext.mounted) return;
      final RenderObject? pillObject = activeContext.findRenderObject();
      if (pillObject is! RenderBox || !pillObject.hasSize) return;
      final RenderObject? scrollObject =
          _scrollKey.currentContext?.findRenderObject();
      if (scrollObject is! RenderBox || !scrollObject.hasSize) return;
      if (!_scrollController.hasClients) return;
      final Offset pillCenter = scrollObject.globalToLocal(
        pillObject.localToGlobal(
          Offset(pillObject.size.width / 2, pillObject.size.height / 2),
        ),
      );
      final double target = (_scrollController.offset +
              pillCenter.dx -
              scrollObject.size.width / 2)
          .clamp(0.0, _scrollController.position.maxScrollExtent)
          .toDouble();
      _scrollController.animateTo(
        target,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOutCubic,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      key: _scrollKey,
      controller: _scrollController,
      scrollDirection: Axis.horizontal,
      child: Row(
        children: <Widget>[
          for (int i = 0; i < widget.tabs.length; i++) ...<Widget>[
            KeyedSubtree(
              key: _keyFor(widget.tabs[i].id),
              child: GuildAdminPillButton(
                key: ValueKey<String>('manage-pill-${widget.tabs[i].id}'),
                text: widget.tabs[i].text,
                icon: widget.tabs[i].icon,
                selected: i == widget.selectedIndex,
                onTap: () => widget.onSelected(i),
              ),
            ),
            if (i < widget.tabs.length - 1 || widget.onWikiModeration != null)
              const SizedBox(width: AppSpacing.sm),
          ],
          if (widget.onWikiModeration != null)
            KeyedSubtree(
              key: _keyFor('wiki'),
              child: GuildAdminPillButton(
                key: const ValueKey<String>('manage-pill-wiki'),
                text: 'Wiki moderation',
                icon: Icons.menu_book_outlined,
                selected: false,
                onTap: widget.onWikiModeration!,
              ),
            ),
        ],
      ),
    );
  }
}

class GuildAdminPillButton extends StatelessWidget {
  const GuildAdminPillButton({
    super.key,
    required this.text,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String text;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color border = selected
        ? accent
        : (isDark ? AppColors.darkBorder : AppColors.lightBorder);
    final Color foreground = selected
        ? accent
        : (isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight);

    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? AppColors.goldGlow : Colors.transparent,
        shape: StadiumBorder(side: BorderSide(color: border)),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 40),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.card,
                vertical: AppSpacing.xs,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Icon(icon, size: 16, color: foreground),
                  const SizedBox(width: AppSpacing.xs + AppSpacing.xxs),
                  Text(
                    text,
                    style: AppTypography.label13SemiBold.copyWith(
                      color: foreground,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
