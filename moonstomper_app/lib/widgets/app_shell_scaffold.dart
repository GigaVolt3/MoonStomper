import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import '../core/api/api_client.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_typography.dart';
import '../core/utils/responsive.dart';
import '../state/auth_controller.dart';
import '../state/theme_controller.dart';
import 'app_badge.dart';
import 'responsive_scaffold.dart' show GlobalUpdateBanner;
import '../features/chat/voice_dock.dart';
import '../features/chat/voice_overlay.dart';

/// Five member destinations (plan D6): Home, Events, Wiki, Chat, Me.
/// Branch indices must match the StatefulShellRoute branch order in
/// `AppRouter.createRouter`.
class _ShellDest {
  final String label;
  final IconData icon;
  final IconData selectedIcon;

  /// StatefulShell branch index, or null for the guest Sign-in action.
  final int? branchIndex;

  const _ShellDest(
    this.label,
    this.icon,
    this.selectedIcon, {
    this.branchIndex,
  });
}

const List<_ShellDest> _branchDests = <_ShellDest>[
  _ShellDest('Home', Icons.home_outlined, Icons.home, branchIndex: 0),
  _ShellDest('Events', Icons.calendar_month_outlined, Icons.calendar_month,
      branchIndex: 1),
  _ShellDest('Wiki', Icons.menu_book_outlined, Icons.menu_book, branchIndex: 2),
  _ShellDest('Chat', Icons.forum_outlined, Icons.forum, branchIndex: 3),
  _ShellDest('Me', Icons.account_circle_outlined, Icons.account_circle,
      branchIndex: 4),
];

const _ShellDest _signInDest =
    _ShellDest('Sign in', Icons.login, Icons.login);

/// SH6: role decides what shows. Manage appears for server admins and
/// owners, Admin for owners only (plan 2.2). These are entries, not a
/// sixth primary destination, and they are never swapped in by a mode.
class _RoleEntry {
  final String label;
  final IconData icon;
  final String path;

  const _RoleEntry(this.label, this.icon, this.path);
}

List<_RoleEntry> _roleEntries(AuthController auth) {
  if (!auth.isAuthenticated) return const <_RoleEntry>[];
  final List<_RoleEntry> entries = <_RoleEntry>[];
  if (auth.user?.isAdmin ?? false) {
    entries.add(const _RoleEntry(
        'Manage', Icons.admin_panel_settings_outlined, '/me/guild-admin'));
  }
  if (auth.user?.isOwner ?? false) {
    entries.add(const _RoleEntry(
        'Admin', Icons.dashboard_customize_outlined, '/me/owner'));
  }
  return entries;
}

/// Which role entry (Manage/Admin) the current route belongs to, if any.
/// Manage and Admin pages are routed under /me, so without this the top bar
/// and sidebar would keep saying "Me" while the user is inside Manage.
String? _activeRoleEntryPath(BuildContext context) {
  String location;
  try {
    location = GoRouterState.of(context).uri.path;
  } catch (_) {
    return null;
  }
  if (location.startsWith('/me/guild-admin') ||
      location.startsWith('/me/guild-rewards/manage')) {
    return '/me/guild-admin';
  }
  if (location.startsWith('/me/owner')) return '/me/owner';
  return null;
}

/// Where the shell back button goes from a nested page, or null when the page
/// is a top-level destination (or draws its own back, like wiki and chat).
String? _shellBackTarget(BuildContext context) {
  String location;
  try {
    location = GoRouterState.of(context).uri.path;
  } catch (_) {
    return null;
  }
  final List<String> parts =
      location.split('/').where((String p) => p.isNotEmpty).toList();
  if (parts.length < 2) return null;
  if (!const <String>{'me', 'home', 'events'}.contains(parts.first)) return null;
  // Rewards tools are opened from Manage, so back returns there.
  if (location.startsWith('/me/guild-rewards/manage')) return '/me/guild-admin';
  // Pages that render their own section pill tabs do not get a shell back
  // arrow, even though they are nested under a destination branch.
  const Set<String> tabRoots = <String>{
    '/me/profile',
    '/me/guild',
    '/me/notifications',
    '/me/invitations',
    '/me/settings',
    '/me/personal',
    '/me/downloads',
    '/me/guild-rewards',
    '/me/guild-admin',
  };
  if (tabRoots.contains(location)) return null;
  if (location == '/events/tournaments' ||
      location.startsWith('/events/tournaments/')) {
    return null;
  }
  return '/${parts.sublist(0, parts.length - 1).join('/')}';
}

/// Shell for the five-destination StatefulShellRoute: bottom bar under 600,
/// rail 600-1023, sidebar from 1024 (shared breakpoints, plan section 2.3).
/// Guests see Home, Wiki and Sign in only.
class AppShellScaffold extends StatelessWidget {
  final StatefulNavigationShell navigationShell;
  final String currentPath;

  const AppShellScaffold({
    super.key,
    required this.navigationShell,
    required this.currentPath,
  });

  List<_ShellDest> _visibleDests(AuthController auth) {
    if (auth.isAuthenticated) return _branchDests;
    return const <_ShellDest>[
      _ShellDest('Home', Icons.home_outlined, Icons.home, branchIndex: 0),
      _ShellDest('Wiki', Icons.menu_book_outlined, Icons.menu_book,
          branchIndex: 2),
      _signInDest,
    ];
  }

  void _goBranch(int index) {
    navigationShell.goBranch(
      index,
      initialLocation: index == navigationShell.currentIndex,
    );
  }

  void _select(BuildContext context, _ShellDest dest) {
    final int? branch = dest.branchIndex;
    if (branch == null) {
      context.go('/login?next=${Uri.encodeComponent(currentPath)}');
      return;
    }
    _goBranch(branch);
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
      default:
        return LogicalKeyboardKey.digit5;
    }
  }

  Widget _topBar(
    BuildContext context,
    ThemeController theme,
    bool isDark, {
    required bool showCacheClear,
  }) {
    final String? activeEntry = _activeRoleEntryPath(context);
    final String title = activeEntry == null
        ? _branchDests[navigationShell.currentIndex].label
        : _roleEntries(AuthController.instance)
            .firstWhere((e) => e.path == activeEntry,
                orElse: () => const _RoleEntry('Me', Icons.person, '/me'))
            .label;
    return Container(
      height: 48,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkSurface : AppColors.lightSurface,
        border: Border(
          bottom: BorderSide(
            color: isDark ? AppColors.darkBorder : AppColors.lightBorder,
            width: 1,
          ),
        ),
      ),
      child: Row(
        children: [
          if (_shellBackTarget(context) != null)
            IconButton(
              icon: const Icon(Icons.arrow_back, size: 20),
              tooltip: 'Back',
              onPressed: () {
                final String target = _shellBackTarget(context)!;
                if (context.canPop()) {
                  context.pop();
                } else {
                  context.go(target);
                }
              },
            ),
          Expanded(
            child: Text(
              title,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              overflow: TextOverflow.ellipsis,
            ),
          ),
          IconButton(
            icon: const Icon(Icons.search, size: 20),
            tooltip: 'Search guides and players',
            onPressed: () => context.go('/home/search'),
          ),
          if (showCacheClear)
            IconButton(
              icon: const Icon(Icons.refresh, size: 20),
              tooltip: 'Clear client cache',
              onPressed: () {
                ApiClient.instance.clearCache();
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Client cache cleared.')),
                );
              },
            ),
          IconButton(
            icon: Icon(theme.isDark ? Icons.light_mode : Icons.dark_mode,
                size: 20),
            tooltip: 'Toggle theme',
            onPressed: () => theme.toggleTheme(),
          ),
        ],
      ),
    );
  }

  Widget _contentColumn(BuildContext context, ThemeController theme,
      bool isDark,
      {required bool showCacheClear}) {
    return Column(
      children: [
        _topBar(context, theme, isDark, showCacheClear: showCacheClear),
        GlobalUpdateBanner(currentRoute: currentPath),
        Expanded(child: navigationShell),
        const VoiceDock(),
      ],
    );
  }

  Widget _buildCompact(BuildContext context, List<_ShellDest> dests,
      int selectedIndex, bool isDark, ThemeController theme,
      AuthController auth) {
    // The chat branch owns its compact header; a second AppBar would
    // duplicate it. Navigation stays visible (no hidden-nav mode).
    final bool isChat = navigationShell.currentIndex == 3;
    final List<_RoleEntry> roles = _roleEntries(auth);
    return Scaffold(
      appBar: isChat
          ? null
          : AppBar(
              title: Text(
                _branchDests[navigationShell.currentIndex].label,
                style: AppTypography.heading15Bold,
              ),
              actions: [
                if (roles.isNotEmpty)
                  PopupMenuButton<String>(
                    tooltip: 'Manage and admin',
                    icon: const Icon(Icons.more_vert),
                    onSelected: (String path) => context.go(path),
                    itemBuilder: (BuildContext menuContext) => <PopupMenuEntry<String>>[
                      for (final _RoleEntry entry in roles)
                        PopupMenuItem<String>(
                          value: entry.path,
                          child: Text(entry.label),
                        ),
                    ],
                  ),
                IconButton(
                  icon: const Icon(Icons.search, size: 20),
                  tooltip: 'Search guides and players',
                  onPressed: () => context.go('/home/search'),
                ),
                IconButton(
                  icon:
                      Icon(theme.isDark ? Icons.light_mode : Icons.dark_mode),
                  tooltip: 'Toggle theme',
                  onPressed: () => theme.toggleTheme(),
                ),
              ],
            ),
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          const VoiceDock(),
          NavigationBar(
            selectedIndex: selectedIndex,
            backgroundColor:
                isDark ? AppColors.darkSurface : AppColors.lightSurface,
            indicatorColor: AppColors.gold.withValues(alpha: 0.25),
            destinations: dests
                .map(
                  (d) => NavigationDestination(
                    icon: Icon(d.icon),
                    selectedIcon: Icon(d.selectedIcon, color: AppColors.gold),
                    label: d.label,
                  ),
                )
                .toList(),
            onDestinationSelected: (index) => _select(context, dests[index]),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            GlobalUpdateBanner(currentRoute: currentPath),
            Expanded(child: navigationShell),
          ],
        ),
      ),
    );
  }

  Widget _buildRail(BuildContext context, List<_ShellDest> dests,
      int selectedIndex, bool isDark, ThemeController theme,
      AuthController auth) {
    final List<_RoleEntry> roles = _roleEntries(auth);
    return Scaffold(
      body: Row(
        children: [
          NavigationRail(
            selectedIndex: selectedIndex,
            labelType: NavigationRailLabelType.all,
            backgroundColor:
                isDark ? AppColors.darkSurface : AppColors.lightSurface,
            selectedIconTheme: const IconThemeData(color: AppColors.gold),
            indicatorColor: AppColors.gold.withValues(alpha: 0.25),
            onDestinationSelected: (index) => _select(context, dests[index]),
            destinations: dests
                .map(
                  (d) => NavigationRailDestination(
                    icon: Icon(d.icon),
                    selectedIcon: Icon(d.selectedIcon),
                    label: Text(d.label),
                  ),
                )
                .toList(),
            trailing: Column(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                const Divider(),
                for (final _RoleEntry entry in roles)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: IconButton(
                      tooltip: entry.label,
                      icon: Icon(entry.icon, size: 20),
                      onPressed: () => context.go(entry.path),
                    ),
                  ),
              ],
            ),
          ),
          const VerticalDivider(width: 1),
          Expanded(
            child: _contentColumn(context, theme, isDark,
                showCacheClear: false),
          ),
        ],
      ),
    );
  }

  Widget _sidebarTile(
      BuildContext context, _ShellDest dest, bool isDark, bool selected) {
    final Color contentColor = selected
        ? AppColors.gold
        : (isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: InkWell(
        onTap: () => _select(context, dest),
        borderRadius: BorderRadius.circular(8),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
          decoration: BoxDecoration(
            color: selected ? AppColors.goldGlow : null,
            borderRadius: BorderRadius.circular(8),
            border: selected
                ? Border.all(
                    color: AppColors.gold.withValues(alpha: 0.4), width: 1)
                : null,
          ),
          child: Row(
            children: [
              Icon(selected ? dest.selectedIcon : dest.icon,
                  size: 18, color: contentColor),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  dest.label,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    color: contentColor,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildSidebar(BuildContext context, List<_ShellDest> dests,
      bool isDark, ThemeController theme, AuthController auth) {
    return Scaffold(
      body: Row(
        children: [
          SizedBox(
            width: 240,
            child: Container(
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
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(6),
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
                  const Divider(height: 1),
                  Padding(
                    padding: const EdgeInsets.all(12),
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
                                  color: AppColors.gold,
                                )
                              : null,
                        ),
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
                    ),
                  ),
                  const Divider(height: 1),
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      children: [
                        for (final _ShellDest dest in dests)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 2),
                            child: _sidebarTile(
                              context,
                              dest,
                              isDark,
                              dest.branchIndex ==
                                      navigationShell.currentIndex &&
                                  _activeRoleEntryPath(context) == null,
                            ),
                          ),
                        if (_roleEntries(auth).isNotEmpty) ...[
                          const Divider(height: 16),
                          for (final _RoleEntry entry in _roleEntries(auth))
                            _sidebarActionTile(
                              entry.label,
                              entry.icon,
                              _activeRoleEntryPath(context) == entry.path
                                  ? AppColors.gold
                                  : (isDark
                                      ? AppColors.textSecondaryDark
                                      : AppColors.textSecondaryLight),
                              () => context.go(entry.path),
                            ),
                        ],
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: const EdgeInsets.all(10),
                    child: auth.isAuthenticated
                        ? _sidebarActionTile(
                            'Logout',
                            Icons.logout,
                            isDark
                                ? AppColors.textSecondaryDark
                                : AppColors.textSecondaryLight,
                            () async {
                              await auth.logout();
                              if (context.mounted) context.go('/login');
                            },
                          )
                        : _sidebarActionTile(
                            'Sign in',
                            Icons.login,
                            AppColors.gold,
                            () => _select(context, _signInDest),
                          ),
                  ),
                ],
              ),
            ),
          ),
          Expanded(
            child: _contentColumn(context, theme, isDark,
                showCacheClear: true),
          ),
        ],
      ),
    );
  }

  Widget _sidebarActionTile(
      String label, IconData icon, Color color, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
        child: Row(
          children: [
            Icon(icon, size: 18, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                label,
                style: TextStyle(fontSize: 13, color: color),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final AuthController auth = AuthController.instance;
    final ThemeController theme = ThemeController.instance;
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final List<_ShellDest> dests = _visibleDests(auth);
    final int foundIndex = dests.indexWhere(
        (d) => d.branchIndex == navigationShell.currentIndex);
    final int selectedIndex = foundIndex >= 0 ? foundIndex : 0;

    final Map<ShortcutActivator, VoidCallback> bindings =
        <ShortcutActivator, VoidCallback>{};
    for (int i = 0; i < _branchDests.length; i++) {
      final int branch = i;
      bindings[LogicalKeySet(
        LogicalKeyboardKey.control,
        _digitKey(branch),
      )] = () => _goBranch(branch);
    }
    bindings[LogicalKeySet(LogicalKeyboardKey.escape)] = () {
      if (auth.isAuthenticated) _goBranch(0);
    };

    final Widget body;
    switch (Responsive.getDeviceType(context)) {
      case DeviceType.compact:
        body = _buildCompact(context, dests, selectedIndex, isDark, theme, auth);
        break;
      case DeviceType.medium:
        body = _buildRail(context, dests, selectedIndex, isDark, theme, auth);
        break;
      case DeviceType.expanded:
        body = _buildSidebar(context, dests, isDark, theme, auth);
        break;
    }
    return CallbackShortcuts(
      bindings: bindings,
      child: Focus(
        autofocus: true,
        child: Stack(
          children: <Widget>[
            body,
            const VoiceOverlay(),
          ],
        ),
      ),
    );
  }
}
