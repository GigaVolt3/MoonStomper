import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import '../core/api/api_client.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';
import '../core/updates/update_service.dart';
import '../core/utils/formatters.dart';
import '../core/utils/responsive.dart';
import '../state/auth_controller.dart';
import '../state/theme_controller.dart';
import 'app_badge.dart';
import '../core/theme/app_typography.dart';

class NavDestinationItem {
  final String route;
  final String label;
  final IconData icon;
  final String section;
  final bool requiresAdmin;
  final bool requiresOwner;

  const NavDestinationItem({
    required this.route,
    required this.label,
    required this.icon,
    this.section = 'EXPLORE',
    this.requiresAdmin = false,
    this.requiresOwner = false,
  });
}

const List<NavDestinationItem> allNavDestinations = <NavDestinationItem>[
  NavDestinationItem(
      route: '/events',
      label: 'Events & Raids',
      icon: Icons.calendar_month,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/codes',
      label: 'Redeem Codes',
      icon: Icons.confirmation_number_outlined,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/tournaments',
      label: 'Tournaments & Brackets',
      icon: Icons.emoji_events,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/wiki',
      label: 'Game Wiki',
      icon: Icons.menu_book,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/search',
      label: 'Player Search',
      icon: Icons.person_search,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/downloads',
      label: 'Get Apps',
      icon: Icons.download,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/guild-rewards',
      label: 'Guild Rewards',
      icon: Icons.card_giftcard,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/guild-roster',
      label: 'Guild Overview',
      icon: Icons.table_chart_outlined,
      section: 'EXPLORE'),
  NavDestinationItem(
      route: '/profile',
      label: 'My Profile',
      icon: Icons.account_circle,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/ai-chat',
      label: 'AI Chat',
      icon: Icons.smart_toy,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/community-chat',
      label: 'Community Chat',
      icon: Icons.forum,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/notifications',
      label: 'Notifications',
      icon: Icons.notifications,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/personal',
      label: 'My Data',
      icon: Icons.manage_accounts,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/settings',
      label: 'Settings',
      icon: Icons.settings,
      section: 'PERSONAL'),
  NavDestinationItem(
      route: '/event-admin',
      label: 'Event Admin',
      icon: Icons.event_available,
      section: 'GUILD MANAGEMENT',
      requiresAdmin: true),
  NavDestinationItem(
      route: '/wiki-admin',
      label: 'Wiki Moderation',
      icon: Icons.gavel,
      section: 'GUILD MANAGEMENT',
      requiresAdmin: true),
  NavDestinationItem(
      route: '/guild-admin',
      label: 'Server Admin',
      icon: Icons.admin_panel_settings,
      section: 'GUILD MANAGEMENT',
      requiresAdmin: true),
  NavDestinationItem(
      route: '/guild-rewards/manage',
      label: 'Manage Rewards',
      icon: Icons.card_giftcard,
      section: 'GUILD MANAGEMENT',
      requiresAdmin: true),
  NavDestinationItem(
      route: '/owner',
      label: 'Owner Panel',
      icon: Icons.dashboard_customize,
      section: 'ADMINISTRATION',
      requiresOwner: true),
  NavDestinationItem(
      route: '/owner-tools',
      label: 'Owner Tools',
      icon: Icons.terminal,
      section: 'ADMINISTRATION',
      requiresOwner: true),
];

class ResponsiveScaffold extends StatefulWidget {
  final Widget child;
  final String currentRoute;

  const ResponsiveScaffold({
    super.key,
    required this.child,
    required this.currentRoute,
  });

  @override
  State<ResponsiveScaffold> createState() => _ResponsiveScaffoldState();
}

class _ResponsiveScaffoldState extends State<ResponsiveScaffold> {
  bool _sidebarCollapsed = false;

  @override
  Widget build(BuildContext context) {
    final bool isCompact = Responsive.isCompact(context);
    final AuthController auth = AuthController.instance;
    final ThemeController theme = ThemeController.instance;

    final List<NavDestinationItem> allowedItems =
        allNavDestinations.where((item) {
      if (!auth.isAuthenticated) {
        return item.section == 'EXPLORE';
      }
      if (item.requiresOwner && !(auth.user?.isOwner ?? false)) return false;
      if (item.requiresAdmin && !(auth.user?.isAdmin ?? false)) return false;
      return true;
    }).toList();

    final Map<ShortcutActivator, VoidCallback> bindings =
        <ShortcutActivator, VoidCallback>{};
    for (int i = 0; i < allowedItems.length && i < 10; i++) {
      final NavDestinationItem dest = allowedItems[i];
      bindings[LogicalKeySet(
        LogicalKeyboardKey.control,
        _digitKey(i),
      )] = () => _activateDestination(context, dest, auth);
    }
    bindings[LogicalKeySet(LogicalKeyboardKey.escape)] = () {
      if (auth.isAuthenticated) _go(context, '/profile');
    };

    final Widget body = isCompact
        ? _buildMobileScaffold(context, allowedItems, auth, theme)
        : _buildDesktopScaffold(context, allowedItems, auth, theme);
    return CallbackShortcuts(
      bindings: bindings,
      child: Focus(autofocus: true, child: body),
    );
  }

  static LogicalKeyboardKey _digitKey(int index) {
    switch (index) {
      case 0:
        return LogicalKeyboardKey.digit1;
      case 1:
        return LogicalKeyboardKey.digit2;
      case 2:
        return LogicalKeyboardKey.digit3;
      case 3:
        return LogicalKeyboardKey.digit4;
      case 4:
        return LogicalKeyboardKey.digit5;
      case 5:
        return LogicalKeyboardKey.digit6;
      case 6:
        return LogicalKeyboardKey.digit7;
      case 7:
        return LogicalKeyboardKey.digit8;
      case 8:
        return LogicalKeyboardKey.digit9;
      default:
        return LogicalKeyboardKey.digit0;
    }
  }

  String _routePath(String route) {
    return Uri.tryParse(route)?.path ?? route;
  }

  bool _isLockedForGuest(NavDestinationItem item, AuthController auth) {
    return !auth.isAuthenticated && item.route != '/codes';
  }

  void _go(BuildContext context, String location) {
    if (GoRouter.maybeOf(context) != null) {
      context.go(location);
    }
  }

  void _activateDestination(
    BuildContext context,
    NavDestinationItem item,
    AuthController auth,
  ) {
    if (_isLockedForGuest(item, auth)) {
      _go(context, '/login?next=${Uri.encodeComponent(item.route)}');
      return;
    }
    _go(context, item.route);
  }

  Widget _buildModeSwitcher(
      BuildContext context, bool isServerMode, bool isDark,
      {bool isCompact = false, bool isAuthenticated = true}) {
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkCard : AppColors.lightCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: isDark ? AppColors.darkBorder : AppColors.lightBorder,
          width: 1,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Tooltip(
            message: '1:1 Discord Server Mirror (Chat & Voice Channels)',
            child: InkWell(
              onTap: () {
                if (!isAuthenticated) {
                  _go(context, '/login?next=${Uri.encodeComponent('/community-chat')}');
                  return;
                }
                if (!isServerMode) {
                  _go(context, '/community-chat');
                }
              },
              borderRadius: BorderRadius.circular(16),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                padding: EdgeInsets.symmetric(
                    horizontal: isCompact ? 8 : 10, vertical: 5),
                decoration: BoxDecoration(
                  color: isServerMode ? AppColors.gold : Colors.transparent,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: isServerMode
                      ? [
                          BoxShadow(
                            color: AppColors.gold.withValues(alpha: 0.35),
                            blurRadius: 6,
                            spreadRadius: 1,
                          )
                        ]
                      : null,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      Icons.forum,
                      size: 14,
                      color: isServerMode
                          ? Colors.black
                          : (isDark
                              ? AppColors.textSecondaryDark
                              : AppColors.textSecondaryLight),
                    ),
                    if (!isCompact) ...[
                      const SizedBox(width: 5),
                      Text(
                        'Server Mode',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: isServerMode
                              ? Colors.black
                              : (isDark
                                  ? AppColors.textSecondaryDark
                                  : AppColors.textSecondaryLight),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 2),
          Tooltip(
            message:
                'Portal Mode (Profile, Events, Wiki, Directory, AI, Admin)',
            child: InkWell(
              onTap: () {
                if (isServerMode) {
                  _go(context, isAuthenticated ? '/profile' : '/codes');
                }
              },
              borderRadius: BorderRadius.circular(16),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                padding: EdgeInsets.symmetric(
                    horizontal: isCompact ? 8 : 10, vertical: 5),
                decoration: BoxDecoration(
                  color: !isServerMode ? AppColors.gold : Colors.transparent,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: !isServerMode
                      ? [
                          BoxShadow(
                            color: AppColors.gold.withValues(alpha: 0.35),
                            blurRadius: 6,
                            spreadRadius: 1,
                          )
                        ]
                      : null,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      Icons.hub,
                      size: 14,
                      color: !isServerMode
                          ? Colors.black
                          : (isDark
                              ? AppColors.textSecondaryDark
                              : AppColors.textSecondaryLight),
                    ),
                    if (!isCompact) ...[
                      const SizedBox(width: 5),
                      Text(
                        'Portal Mode',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: !isServerMode
                              ? Colors.black
                              : (isDark
                                  ? AppColors.textSecondaryDark
                                  : AppColors.textSecondaryLight),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDesktopScaffold(
    BuildContext context,
    List<NavDestinationItem> items,
    AuthController auth,
    ThemeController theme,
  ) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final bool isServerMode = widget.currentRoute == '/community-chat';
    final double screenWidth = MediaQuery.of(context).size.width;
    final bool autoCollapse = screenWidth < 960;
    final bool isEffectivelyCollapsed = _sidebarCollapsed || autoCollapse;
    final double sidebarWidth =
        isServerMode ? 0.0 : (isEffectivelyCollapsed ? 68.0 : 250.0);

    return Scaffold(
      body: Row(
        children: [
          if (!isServerMode) ...[
            AnimatedContainer(
              duration: const Duration(milliseconds: 200),
              curve: Curves.easeInOut,
              width: sidebarWidth,
              decoration: BoxDecoration(
                color: isDark ? AppColors.darkSurface : AppColors.lightSurface,
                border: Border(
                  right: BorderSide(
                    color:
                        isDark ? AppColors.darkBorder : AppColors.lightBorder,
                    width: 1,
                  ),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    height: 64,
                    padding: EdgeInsets.symmetric(
                        horizontal: isEffectivelyCollapsed ? 8 : 14),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        if (!isEffectivelyCollapsed)
                          Expanded(
                            child: Row(
                              children: [
                                Container(
                                  padding: AppSpacing.all6,
                                  decoration: BoxDecoration(
                                    color: AppColors.goldGlow,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: const Icon(Icons.nightlight_round,
                                      color: AppColors.gold, size: 20),
                                ),
                                const SizedBox(width: 10),
                                const Flexible(
                                  child: Text(
                                    'MoonStomper',
                                    style: TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w700,
                                      letterSpacing: -0.3,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        IconButton(
                          icon: Icon(
                              isEffectivelyCollapsed
                                  ? Icons.menu
                                  : Icons.menu_open,
                              size: 20),
                          tooltip: 'Toggle sidebar (Ctrl+B)',
                          onPressed: () => setState(
                              () => _sidebarCollapsed = !_sidebarCollapsed),
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: AppSpacing.all12,
                    child: Row(
                      children: [
                        CircleAvatar(
                          radius: 18,
                          backgroundColor: AppColors.darkCardHover,
                          backgroundImage: auth.user != null &&
                                  auth.user!.avatar.isNotEmpty
                              ? NetworkImage(auth.user!.avatar)
                              : null,
                          child: (auth.user == null ||
                                  auth.user!.avatar.isEmpty)
                              ? Icon(
                                  auth.user != null
                                      ? Icons.person
                                      : Icons.person_outline,
                                  size: 18,
                                  color: AppColors.gold)
                              : null,
                        ),
                        if (!isEffectivelyCollapsed) ...[
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  auth.user?.username ?? 'Guest',
                                  style: AppTypography.label13SemiBold,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                const SizedBox(height: 2),
                                AppBadge(
                                  label: auth.user != null
                                      ? auth.user!.role.toUpperCase()
                                      : 'NOT SIGNED IN',
                                  variant: auth.user?.isOwner == true
                                      ? AppBadgeVariant.gold
                                      : (auth.user?.isAdmin == true
                                          ? AppBadgeVariant.azure
                                          : AppBadgeVariant.muted),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Expanded(
                    child: ListView(
                      padding: AppSpacing.v8,
                      children: _buildGroupedSidebarWidgets(
                        context,
                        items,
                        auth,
                        isEffectivelyCollapsed,
                        isDark,
                      ),
                    ),
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: EdgeInsets.all(isEffectivelyCollapsed ? 5 : 10),
                    child: auth.isAuthenticated
                        ? _SidebarTile(
                            item: const NavDestinationItem(
                              route: '/logout',
                              label: 'Logout',
                              icon: Icons.logout,
                            ),
                            isSelected: false,
                            collapsed: isEffectivelyCollapsed,
                            onTap: () async {
                              await auth.logout();
                              if (context.mounted) _go(context, '/login');
                            },
                          )
                        : _SidebarTile(
                            item: const NavDestinationItem(
                              route: '/login',
                              label: 'Sign in',
                              icon: Icons.login,
                            ),
                            isSelected: false,
                            collapsed: isEffectivelyCollapsed,
                            accentHighlight: true,
                            onTap: () {
                              final String nextPath = _routePath(widget.currentRoute);
                              _go(
                                context,
                                '/login?next=${Uri.encodeComponent(nextPath)}',
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
          ],
          Expanded(
            child: Column(
              children: [
                Container(
                  height: 48,
                  padding: AppSpacing.h16,
                  decoration: BoxDecoration(
                    color: isServerMode
                        ? AppColors.discordRail
                        : (isDark
                            ? AppColors.darkSurface
                            : AppColors.lightSurface),
                    border: Border(
                      bottom: BorderSide(
                        color: isServerMode
                            ? AppColors.chatSurface
                            : (isDark
                                ? AppColors.darkBorder
                                : AppColors.lightBorder),
                        width: 1,
                      ),
                    ),
                  ),
                  child: Row(
                    children: [
                      if (isServerMode) ...[
                        Expanded(
                          child: Row(
                            children: [
                              Container(
                                padding: AppSpacing.all6,
                                decoration: BoxDecoration(
                                  color: AppColors.goldGlow,
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: const Icon(Icons.nightlight_round,
                                    color: AppColors.gold, size: 18),
                              ),
                              const SizedBox(width: 8),
                              const Flexible(
                                child: Text(
                                  'MoonStomper · Discord Mirror',
                                  style: AppTypography.heading15Bold,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ] else ...[
                        Expanded(
                          child: Text(
                            _getRouteTitle(widget.currentRoute),
                            style: const TextStyle(
                                fontSize: 16, fontWeight: FontWeight.w600),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                      const SizedBox(width: 8),
                      _buildModeSwitcher(context, isServerMode, isDark,
                          isCompact: screenWidth < 820,
                          isAuthenticated: auth.isAuthenticated),
                      const SizedBox(width: 10),
                      IconButton(
                        icon: const Icon(Icons.refresh, size: 20),
                        tooltip: 'Clear client cache',
                        onPressed: () {
                          ApiClient.instance.clearCache();
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                                content: Text('Client cache cleared.')),
                          );
                        },
                      ),
                      IconButton(
                        icon: Icon(
                            theme.isDark ? Icons.light_mode : Icons.dark_mode,
                            size: 20),
                        tooltip: 'Toggle Theme',
                        onPressed: () => theme.toggleTheme(),
                      ),
                    ],
                  ),
                ),
                _buildGlobalUpdateBanner(context),
                Expanded(child: widget.child),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMobileScaffold(
    BuildContext context,
    List<NavDestinationItem> items,
    AuthController auth,
    ThemeController theme,
  ) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final String currentPath = _routePath(widget.currentRoute);
    final bool isServerMode = currentPath == '/community-chat';

    const List<String> primaryMobileRoutes = [
      '/events',
      '/codes',
      '/tournaments',
      '/wiki',
      '/profile',
    ];

    final int rawBottomIdx = primaryMobileRoutes.indexOf(currentPath);
    final bool hasBottomTab = rawBottomIdx >= 0;
    final int selectedBottomIdx = hasBottomTab ? rawBottomIdx : 0;

    return Scaffold(
      // Server (chat) mode owns its single Discord-style header inside
      // ChatCompactChrome; a second AppBar here squeezed the message list.
      // Portal access stays one tap away via the drawer that header opens.
      appBar: isServerMode
          ? null
          : AppBar(
              title: Text(
                _getRouteTitle(currentPath),
                style: AppTypography.heading15Bold,
              ),
              actions: [
                _buildModeSwitcher(
                  context,
                  isServerMode,
                  isDark,
                  isCompact: MediaQuery.sizeOf(context).width < 400,
                  isAuthenticated: auth.isAuthenticated,
                ),
                const SizedBox(width: 2),
                IconButton(
                  icon: Icon(theme.isDark ? Icons.light_mode : Icons.dark_mode),
                  tooltip: 'Toggle theme',
                  onPressed: () => theme.toggleTheme(),
                ),
              ],
            ),
      drawer: Drawer(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            UserAccountsDrawerHeader(
              decoration: const BoxDecoration(color: AppColors.darkSurface),
              accountName: Text(auth.user?.username ?? 'Guest'),
              accountEmail: Text(
                auth.user != null
                    ? auth.user!.role.toUpperCase()
                    : 'Sign in to sync across devices',
              ),
              currentAccountPicture: CircleAvatar(
                backgroundColor: AppColors.goldGlow,
                backgroundImage: auth.user?.avatar.isNotEmpty == true
                    ? NetworkImage(auth.user!.avatar)
                    : null,
                child: (auth.user == null || auth.user!.avatar.isEmpty)
                    ? const Icon(Icons.person, color: AppColors.gold)
                    : null,
              ),
            ),
            ..._buildGroupedDrawerWidgets(context, items, auth, currentPath, isDark),
            const Divider(),
            if (auth.isAuthenticated)
              ListTile(
                leading: const Icon(Icons.logout, color: AppColors.crimson),
                title: const Text('Logout',
                    style: TextStyle(color: AppColors.crimson)),
                onTap: () async {
                  Navigator.pop(context);
                  await auth.logout();
                  if (context.mounted) _go(context, '/login');
                },
              )
            else
              ListTile(
                leading: const Icon(Icons.login, color: AppColors.gold),
                title: const Text('Sign in',
                    style: TextStyle(
                        color: AppColors.gold, fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _go(
                    context,
                    '/login?next=${Uri.encodeComponent(currentPath)}',
                  );
                },
              ),
          ],
        ),
      ),
      bottomNavigationBar: isServerMode
          ? null
          : (!auth.isAuthenticated
              ? _buildGuestMobileBottomBar(context, isDark, currentPath)
              : NavigationBar(
                  selectedIndex: selectedBottomIdx,
                  backgroundColor:
                      isDark ? AppColors.darkSurface : AppColors.lightSurface,
                  indicatorColor: hasBottomTab
                      ? AppColors.gold.withValues(alpha: 0.25)
                      : Colors.transparent,
                  destinations: [
                    NavigationDestination(
                      icon: const Icon(Icons.calendar_month_outlined),
                      selectedIcon: Icon(
                        Icons.calendar_month,
                        color: hasBottomTab ? AppColors.gold : null,
                      ),
                      label: 'Events',
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.confirmation_number_outlined),
                      selectedIcon: Icon(
                        Icons.confirmation_number,
                        color: hasBottomTab ? AppColors.gold : null,
                      ),
                      label: 'Codes',
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.emoji_events_outlined),
                      selectedIcon: Icon(
                        Icons.emoji_events,
                        color: hasBottomTab ? AppColors.gold : null,
                      ),
                      label: 'Brackets',
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.menu_book_outlined),
                      selectedIcon: Icon(
                        Icons.menu_book,
                        color: hasBottomTab ? AppColors.gold : null,
                      ),
                      label: 'Wiki',
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.account_circle_outlined),
                      selectedIcon: Icon(
                        Icons.account_circle,
                        color: hasBottomTab ? AppColors.gold : null,
                      ),
                      label: 'Profile',
                    ),
                  ],
                  onDestinationSelected: (index) {
                    final String target = primaryMobileRoutes[index];
                    if (currentPath != target) {
                      _go(context, target);
                    }
                  },
                )),
      body: SafeArea(
        child: Column(
          children: [
            _buildGlobalUpdateBanner(context),
            Expanded(child: widget.child),
          ],
        ),
      ),
    );
  }

  Widget _buildGlobalUpdateBanner(BuildContext context) {
    return GlobalUpdateBanner(currentRoute: widget.currentRoute);
  }

  List<Widget> _buildGroupedSidebarWidgets(
    BuildContext context,
    List<NavDestinationItem> items,
    AuthController auth,
    bool collapsed,
    bool isDark,
  ) {
    final List<Widget> widgets = <Widget>[];
    String? currentSection;
    final String currentPath = _routePath(widget.currentRoute);
    final Color sectionColor =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;

    for (final NavDestinationItem item in items) {
      if (item.section != currentSection) {
        currentSection = item.section;
        if (collapsed) {
          if (widgets.isNotEmpty) {
            widgets.add(const Padding(
              padding: EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              child: Divider(height: 1),
            ));
          }
        } else {
          widgets.add(Padding(
            padding: EdgeInsets.fromLTRB(
              16,
              widgets.isEmpty ? 6 : 14,
              12,
              4,
            ),
            child: Text(
              currentSection,
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.9,
                color: sectionColor,
              ),
            ),
          ));
        }
      }
      final bool isSelected = currentPath == item.route;
      final bool locked = _isLockedForGuest(item, auth);
      widgets.add(Padding(
        padding: const EdgeInsets.only(bottom: 2),
        child: _SidebarTile(
          item: item,
          isSelected: isSelected,
          collapsed: collapsed,
          locked: locked,
          onTap: () => _activateDestination(context, item, auth),
        ),
      ));
    }
    return widgets;
  }

  List<Widget> _buildGroupedDrawerWidgets(
    BuildContext context,
    List<NavDestinationItem> items,
    AuthController auth,
    String currentPath,
    bool isDark,
  ) {
    final List<Widget> widgets = <Widget>[];
    String? currentSection;
    final Color sectionColor =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;

    for (final NavDestinationItem item in items) {
      if (item.section != currentSection) {
        currentSection = item.section;
        widgets.add(Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: Text(
            currentSection,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.9,
              color: sectionColor,
            ),
          ),
        ));
      }
      final bool locked = _isLockedForGuest(item, auth);
      widgets.add(ListTile(
        leading: Icon(item.icon, size: 22),
        title: Text(item.label),
        trailing: locked ? const Icon(Icons.lock_outline, size: 16) : null,
        selected: currentPath == item.route,
        selectedColor: AppColors.gold,
        onTap: () {
          Navigator.pop(context);
          _activateDestination(context, item, auth);
        },
      ));
    }
    return widgets;
  }

  Widget _buildGuestMobileBottomBar(
    BuildContext context,
    bool isDark,
    String currentPath,
  ) {
    final Color surface =
        isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color muted =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    return Container(
      decoration: BoxDecoration(
        color: surface,
        border: Border(top: BorderSide(color: border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  'Guest mode · Saved on this device',
                  style: TextStyle(fontSize: 12.5, color: muted),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const SizedBox(width: 10),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: Colors.black,
                ),
                onPressed: () => _go(
                  context,
                  '/login?next=${Uri.encodeComponent(currentPath)}',
                ),
                icon: const Icon(Icons.login, size: 16),
                label: const Text('Sign in'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _getRouteTitle(String route) {
    final String path = _routePath(route);
    final NavDestinationItem? item =
        allNavDestinations.cast<NavDestinationItem?>().firstWhere(
              (i) => i?.route == path,
              orElse: () => null,
            );
    return item?.label ?? 'MoonStomper';
  }
}

/// Mandatory/ready update banner shared by the legacy [ResponsiveScaffold]
/// and the five-destination app shell. Hidden on the settings routes, where
/// update state is already shown in full.
class GlobalUpdateBanner extends StatelessWidget {
  final String currentRoute;

  const GlobalUpdateBanner({super.key, required this.currentRoute});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: UpdateService.instance,
      builder: (BuildContext context, _) {
        final UpdateService svc = UpdateService.instance;
        final UpdateManifest? manifest = svc.manifest;
        if (manifest == null) return const SizedBox.shrink();
        final bool isMandatory = manifest.effectiveMandatory;
        if (svc.bannerDismissed && !isMandatory) return const SizedBox.shrink();
        if (currentRoute == '/settings' || currentRoute == '/me/settings') {
          return const SizedBox.shrink();
        }

        final bool show = isMandatory &&
                (svc.status == UpdateStatus.updateAvailable ||
                    svc.status == UpdateStatus.readyToInstall ||
                    svc.status == UpdateStatus.downloading ||
                    svc.status == UpdateStatus.reconstructing) ||
            svc.status == UpdateStatus.readyToInstall;
        if (!show) return const SizedBox.shrink();

        final bool ready = svc.status == UpdateStatus.readyToInstall;
        final int dlBytes = svc.plannedDownloadBytes;
        final Color accent = isMandatory ? AppColors.crimson : AppColors.gold;

        return Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: accent.withValues(alpha: 0.14),
            border: Border(
              bottom: BorderSide(color: accent.withValues(alpha: 0.35)),
            ),
          ),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 10,
            runSpacing: 6,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    ready ? Icons.system_update_alt : Icons.new_releases,
                    size: 16,
                    color: accent,
                  ),
                  const SizedBox(width: 8),
                  Text(
                    ready
                        ? 'Update v${manifest.latestVersion} ready to install'
                        : (isMandatory
                            ? 'Required update v${manifest.latestVersion} (${Formatters.formatBytes(dlBytes)})'
                            : 'Update v${manifest.latestVersion} available'),
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: accent,
                    ),
                  ),
                ],
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextButton(
                    onPressed: () {
                      if (ready && !svc.isCriticalOperationActive) {
                        svc.installUpdate();
                      } else {
                        context.go('/settings');
                      }
                    },
                    child: Text(ready && !svc.isCriticalOperationActive
                        ? 'Install Now'
                        : 'Open Updates'),
                  ),
                  if (!isMandatory)
                    IconButton(
                      icon: const Icon(Icons.close, size: 16),
                      tooltip: 'Dismiss',
                      onPressed: svc.dismissBanner,
                    ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}

class _SidebarTile extends StatefulWidget {
  final NavDestinationItem item;
  final bool isSelected;
  final bool collapsed;
  final bool locked;
  final bool accentHighlight;
  final VoidCallback onTap;

  const _SidebarTile({
    required this.item,
    required this.isSelected,
    required this.collapsed,
    this.locked = false,
    this.accentHighlight = false,
    required this.onTap,
  });

  @override
  State<_SidebarTile> createState() => _SidebarTileState();
}

class _SidebarTileState extends State<_SidebarTile> {
  bool _isHovered = false;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;

    Color tileColor = Colors.transparent;
    if (widget.isSelected) {
      tileColor = AppColors.goldGlow;
    } else if (_isHovered) {
      tileColor = isDark ? AppColors.darkCardHover : AppColors.lightCardHover;
    }

    final Color contentColor = widget.accentHighlight
        ? AppColors.gold
        : widget.isSelected
            ? AppColors.gold
            : (_isHovered
                ? (isDark
                    ? AppColors.textPrimaryDark
                    : AppColors.textPrimaryLight)
                : (isDark
                    ? AppColors.textSecondaryDark
                    : AppColors.textSecondaryLight));

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: MouseRegion(
        onEnter: (_) => setState(() => _isHovered = true),
        onExit: (_) => setState(() => _isHovered = false),
        child: InkWell(
          onTap: widget.onTap,
          borderRadius: BorderRadius.circular(8),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
            decoration: BoxDecoration(
              color: tileColor,
              borderRadius: BorderRadius.circular(8),
              border: widget.isSelected
                  ? Border.all(
                      color: AppColors.gold.withValues(alpha: 0.4), width: 1)
                  : null,
            ),
            child: Row(
              mainAxisSize:
                  widget.collapsed ? MainAxisSize.min : MainAxisSize.max,
              children: [
                Icon(widget.item.icon, size: 18, color: contentColor),
                if (!widget.collapsed) ...[
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      widget.item.label,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: widget.isSelected || widget.accentHighlight
                            ? FontWeight.w600
                            : FontWeight.w400,
                        color: contentColor,
                      ),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (widget.locked)
                    Icon(
                      Icons.lock_outline,
                      size: 14,
                      color: contentColor.withValues(alpha: 0.65),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
