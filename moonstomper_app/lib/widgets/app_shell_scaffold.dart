import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import '../core/notifications/notification_hub.dart';
import '../core/notifications/notification_settings_cache.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_typography.dart';
import '../core/utils/responsive.dart';
import '../features/chat/voice_dock.dart';
import '../features/chat/voice_overlay.dart';
import '../models/user_model.dart';
import '../state/auth_controller.dart';
import 'app_page.dart';
import 'app_section_tabs.dart';
import 'responsive_scaffold.dart' show GlobalUpdateBanner;
import 'shell_pages.dart';

class _ShellDest {
  final String label;
  final IconData icon;
  final IconData selectedIcon;

  /// Shell branch, or null for a plain link ([path]).
  final int? branch;
  final String path;

  const _ShellDest(
    this.label,
    this.icon,
    this.selectedIcon,
    this.path, {
    this.branch,
  });
}

const _ShellDest _homeDest = _ShellDest(
    'Home', Icons.home_outlined, Icons.home, '/home',
    branch: ShellBranch.home);
const _ShellDest _wikiDest = _ShellDest(
    'Wiki', Icons.menu_book_outlined, Icons.menu_book, '/wiki',
    branch: ShellBranch.wiki);

const List<_ShellDest> _memberDests = <_ShellDest>[
  _homeDest,
  _ShellDest('Events', Icons.calendar_month_outlined, Icons.calendar_month,
      '/events',
      branch: ShellBranch.events),
  _ShellDest('Guild', Icons.shield_outlined, Icons.shield, '/guild',
      branch: ShellBranch.guild),
  _wikiDest,
  _ShellDest('Chat', Icons.forum_outlined, Icons.forum, '/chat',
      branch: ShellBranch.chat),
];

const List<_ShellDest> _guestDests = <_ShellDest>[
  _homeDest,
  _ShellDest('Codes', Icons.redeem_outlined, Icons.redeem, '/home/codes'),
  _wikiDest,
  _ShellDest('Sign in', Icons.login, Icons.login, '/login'),
];

/// Navigation around every page: bottom bar below 600, rail from 600,
/// sidebar from 1024. All three show the same sections in the same order.
/// The shell also draws the page title, the way back and the section tabs.
class AppShellScaffold extends StatelessWidget {
  final StatefulNavigationShell navigationShell;
  final String currentPath;

  const AppShellScaffold({
    super.key,
    required this.navigationShell,
    required this.currentPath,
  });

  ShellPage get _page => ShellPage.of(currentPath);

  List<_ShellDest> get _dests =>
      AuthController.instance.isAuthenticated ? _memberDests : _guestDests;

  /// Index of the highlighted section, or null when the page belongs to the
  /// account or to a management area.
  int? _selectedIndex(List<_ShellDest> dests) {
    if (ShellRole.forPath(currentPath) != null) return null;
    int best = -1;
    for (int i = 0; i < dests.length; i++) {
      final String path = dests[i].path;
      if (currentPath != path && !currentPath.startsWith('$path/')) continue;
      if (best < 0 || path.length > dests[best].path.length) best = i;
    }
    return best < 0 ? null : best;
  }

  void _select(BuildContext context, _ShellDest dest) {
    final int? branch = dest.branch;
    if (branch != null) {
      navigationShell.goBranch(
        branch,
        initialLocation: branch == navigationShell.currentIndex,
      );
    } else if (dest.path == '/login') {
      context.go('/login?next=${Uri.encodeComponent(currentPath)}');
    } else {
      context.go(dest.path);
    }
  }

  void _back(BuildContext context) {
    if (context.canPop()) {
      context.pop();
      return;
    }
    final String? target = ShellPage.backTarget(currentPath);
    if (target != null) context.go(target);
  }

  Widget _avatar(UserModel? user, double radius) => CircleAvatar(
        // A new key stops the last person's picture from lingering.
        key: ValueKey<String?>(user?.avatar),
        radius: radius,
        backgroundColor: AppColors.cardHover,
        backgroundImage: user != null && user.avatar.isNotEmpty
            ? NetworkImage(user.avatar)
            : null,
        child: user == null || user.avatar.isEmpty
            ? Icon(Icons.person_outline,
                size: radius * 1.2, color: AppColors.textSecondary)
            : null,
      );

  List<Widget> _actions(BuildContext context,
      {required bool account, bool search = true}) {
    final UserModel? user = AuthController.instance.user;
    return <Widget>[
      if (search && currentPath != '/home/search' && user != null)
        IconButton(
          icon: const Icon(Icons.search),
          tooltip: 'Search guides and players',
          onPressed: () => context.go('/home/search'),
        ),
      if (user != null)
        ValueListenableBuilder<int>(
          valueListenable: NotificationHub.instance.unreadCount,
          builder: (BuildContext context, int unread, Widget? _) => IconButton(
            icon: Badge(
              isLabelVisible: unread > 0 &&
                  NotificationSettingsCache.instance.badgeEnabled,
              label: Text(unread > 99 ? '99+' : '$unread'),
              backgroundColor: AppColors.dangerFill,
              textColor: Colors.white,
              child: const Icon(Icons.notifications_outlined),
            ),
            tooltip: unread > 0 ? 'Inbox, $unread unread' : 'Inbox',
            onPressed: () => context.go('/me/notifications'),
          ),
        ),
      if (account && user != null)
        IconButton(
          key: const ValueKey<String>('shell-account'),
          tooltip: 'Me: profile, settings and more',
          icon: _avatar(user, 14),
          onPressed: () => context.go('/me'),
        ),
    ];
  }

  PreferredSizeWidget _appBar(BuildContext context, {required bool account}) {
    // Me is not in the phone bar, so it needs its own way back.
    final bool back = _page.parent != null ||
        (account && navigationShell.currentIndex == ShellBranch.me);
    return AppBar(
      automaticallyImplyLeading: false,
      leading: back
          ? IconButton(
              icon: const Icon(Icons.arrow_back),
              tooltip: 'Back',
              onPressed: () => _back(context),
            )
          : null,
      titleSpacing: back ? 0 : 16,
      title: FittedBox(
        fit: BoxFit.scaleDown,
        alignment: Alignment.centerLeft,
        child: Text(_page.title),
      ),
      shape: _page.tabs == null
          ? Border(bottom: BorderSide(color: AppColors.border))
          : null,
      actions: <Widget>[
        // On the smallest phones a page below a tab gives its room to the
        // title; search stays one step back, on every tab.
        ..._actions(
          context,
          account: account,
          search: !back || MediaQuery.sizeOf(context).width >= 360,
        ),
        const SizedBox(width: 4),
      ],
    );
  }

  Widget _content(BuildContext context) {
    final List<AppSectionTab>? tabs = _page.tabs;
    // One wrapper for every width. Wrapping only some pages would move the
    // whole page tree when going from a column page to Chat.
    final Widget body = AppPage(
      maxWidth: switch (_page.width) {
        ShellWidth.full => double.infinity,
        ShellWidth.list => AppPage.listWidth,
        ShellWidth.form => AppPage.formWidth,
      },
      child: navigationShell,
    );
    return Column(
      children: <Widget>[
        if (tabs != null && AuthController.instance.isAuthenticated)
          AppSectionTabs(
            tabs: tabs,
            currentPath: currentPath,
            onSelected: (String path) => context.go(path),
          ),
        GlobalUpdateBanner(currentRoute: currentPath),
        Expanded(child: body),
      ],
    );
  }

  Widget _buildCompact(BuildContext context) {
    final List<_ShellDest> dests = _dests;
    final int? selected = _selectedIndex(dests);
    final bool chat = navigationShell.currentIndex == ShellBranch.chat;
    Widget bar = NavigationBar(
      selectedIndex: selected ?? 0,
      destinations: <Widget>[
        for (final _ShellDest d in dests)
          NavigationDestination(
            icon: Icon(d.icon),
            selectedIcon: Icon(selected == null ? d.icon : d.selectedIcon),
            label: d.label,
          ),
      ],
      onDestinationSelected: (int i) => _select(context, dests[i]),
    );
    if (selected == null) {
      // The bar always marks one item; on account pages none applies.
      bar = NavigationBarTheme(
        data: NavigationBarTheme.of(context).copyWith(
          indicatorColor: Colors.transparent,
          iconTheme: WidgetStatePropertyAll<IconThemeData>(
              IconThemeData(color: AppColors.textSecondary)),
          labelTextStyle: WidgetStatePropertyAll<TextStyle>(TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 12,
            fontWeight: FontWeight.w500,
            color: AppColors.textSecondary,
          )),
        ),
        child: bar,
      );
    }
    return Scaffold(
      // Chat draws its own header with the channel or person in it.
      appBar: chat ? null : _appBar(context, account: true),
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[const VoiceDock(), bar],
      ),
      body: SafeArea(bottom: false, child: _content(context)),
    );
  }

  Widget _wideContent(BuildContext context, {required bool account}) =>
      Column(
        children: <Widget>[
          _appBar(context, account: account),
          Expanded(child: _content(context)),
          const VoiceDock(),
        ],
      );

  static IconData _roleIcon(ShellRole role) => switch (role) {
        ShellRole.manage => Icons.tune,
        ShellRole.admin => Icons.admin_panel_settings_outlined,
      };

  Widget _buildRail(BuildContext context) {
    final List<_ShellDest> dests = _dests;
    final List<ShellRole> roles =
        ShellRole.visibleTo(AuthController.instance.user);
    final ShellRole? activeRole = ShellRole.forPath(currentPath);
    return Scaffold(
      body: SafeArea(
        child: Row(
          children: <Widget>[
            NavigationRail(
              selectedIndex: _selectedIndex(dests),
              labelType: NavigationRailLabelType.all,
              onDestinationSelected: (int i) => _select(context, dests[i]),
              destinations: <NavigationRailDestination>[
                for (final _ShellDest d in dests)
                  NavigationRailDestination(
                    icon: Icon(d.icon),
                    selectedIcon: Icon(d.selectedIcon),
                    label: Text(d.label),
                  ),
              ],
              trailing: roles.isEmpty
                  ? null
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        const SizedBox(width: 48, child: Divider(height: 17)),
                        for (final ShellRole role in roles)
                          TextButton(
                            onPressed: () => context.go(role.path),
                            style: TextButton.styleFrom(
                              foregroundColor: activeRole == role
                                  ? AppColors.gold
                                  : AppColors.textSecondary,
                              textStyle: const TextStyle(
                                  fontSize: 12, fontWeight: FontWeight.w500),
                            ),
                            child: Column(
                              children: <Widget>[
                                Icon(_roleIcon(role), size: 24),
                                const SizedBox(height: 4),
                                Text(role.label),
                              ],
                            ),
                          ),
                      ],
                    ),
            ),
            const VerticalDivider(width: 1),
            Expanded(child: _wideContent(context, account: true)),
          ],
        ),
      ),
    );
  }

  Widget _sidebarTile({
    required String label,
    required Widget icon,
    required bool selected,
    required VoidCallback onTap,
    String? subtitle,
    Key? key,
  }) {
    return Padding(
      key: key,
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
      child: Semantics(
        button: true,
        selected: selected,
        child: Material(
          color: selected
              ? AppColors.gold.withValues(alpha: 0.14)
              : Colors.transparent,
          borderRadius: BorderRadius.circular(8),
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(8),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Row(
                  children: <Widget>[
                    IconTheme(
                      data: IconThemeData(
                        size: 20,
                        color: selected
                            ? AppColors.gold
                            : AppColors.textSecondary,
                      ),
                      child: icon,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: selected
                                  ? FontWeight.w600
                                  : FontWeight.w500,
                              color: selected
                                  ? AppColors.text
                                  : AppColors.textSecondary,
                            ),
                          ),
                          if (subtitle != null)
                            Text(
                              subtitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                  fontSize: 12, color: AppColors.textMuted),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSidebar(BuildContext context) {
    final UserModel? user = AuthController.instance.user;
    final List<_ShellDest> dests = _dests;
    final int? selected = _selectedIndex(dests);
    final List<ShellRole> roles = ShellRole.visibleTo(user);
    final ShellRole? activeRole = ShellRole.forPath(currentPath);
    return Scaffold(
      body: Row(
        children: <Widget>[
          Container(
            width: 232,
            decoration: BoxDecoration(
              color: AppColors.surface,
              border: Border(right: BorderSide(color: AppColors.border)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const SizedBox(
                  height: 56,
                  child: Padding(
                    padding: EdgeInsets.symmetric(horizontal: 20),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        'MoonStomper',
                        style: TextStyle(
                          fontFamily: AppTypography.fontDisplay,
                          fontSize: 18,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ),
                const Divider(),
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    children: <Widget>[
                      for (int i = 0; i < dests.length; i++)
                        _sidebarTile(
                          label: dests[i].label,
                          icon: Icon(selected == i
                              ? dests[i].selectedIcon
                              : dests[i].icon),
                          selected: selected == i,
                          onTap: () => _select(context, dests[i]),
                        ),
                      if (roles.isNotEmpty) const Divider(height: 17),
                      for (final ShellRole role in roles)
                        _sidebarTile(
                          label: role.label,
                          icon: Icon(_roleIcon(role)),
                          selected: activeRole == role,
                          onTap: () => context.go(role.path),
                        ),
                    ],
                  ),
                ),
                if (user != null) ...<Widget>[
                  const Divider(),
                  const SizedBox(height: 8),
                  _sidebarTile(
                    key: const ValueKey<String>('shell-account'),
                    label: user.displayName ?? user.username,
                    subtitle: 'Profile and settings',
                    icon: _avatar(user, 14),
                    selected: selected == null && activeRole == null,
                    onTap: () => context.go('/me'),
                  ),
                  const SizedBox(height: 8),
                ],
              ],
            ),
          ),
          Expanded(child: _wideContent(context, account: false)),
        ],
      ),
    );
  }

  /// Lets the open page close something of its own first: an open chat or an
  /// open guide goes back to its list. The router only asks the outer page.
  Future<bool> _pageHandlesBack() async {
    final NavigatorState? page = navigationShell
        .route
        .branches[navigationShell.currentIndex]
        .navigatorKey
        .currentState;
    return page != null && await page.maybePop();
  }

  Widget _buildShell(BuildContext context) {
    final List<_ShellDest> dests = _dests;
    const List<LogicalKeyboardKey> digits = <LogicalKeyboardKey>[
      LogicalKeyboardKey.digit1,
      LogicalKeyboardKey.digit2,
      LogicalKeyboardKey.digit3,
      LogicalKeyboardKey.digit4,
      LogicalKeyboardKey.digit5,
    ];
    return PopScope(
      canPop: ShellPage.backTarget(currentPath) == null,
      onPopInvokedWithResult: (bool didPop, Object? _) async {
        if (didPop || await _pageHandlesBack()) return;
        final String? target = ShellPage.backTarget(currentPath);
        if (target != null && context.mounted) context.go(target);
      },
      child: CallbackShortcuts(
        bindings: <ShortcutActivator, VoidCallback>{
          for (int i = 0; i < dests.length; i++)
            SingleActivator(digits[i], control: true): () =>
                _select(context, dests[i]),
          const SingleActivator(LogicalKeyboardKey.escape): () async {
            if (await _pageHandlesBack()) return;
            if (_page.parent != null && context.mounted) _back(context);
          },
        },
        child: Focus(
          autofocus: true,
          child: Stack(
            children: <Widget>[
              switch (Responsive.getDeviceType(context)) {
                DeviceType.compact => _buildCompact(context),
                DeviceType.medium => _buildRail(context),
                DeviceType.expanded => _buildSidebar(context),
              },
              const VoiceOverlay(),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: AuthController.instance,
        builder: (BuildContext context, Widget? _) => _buildShell(context),
      );
}
