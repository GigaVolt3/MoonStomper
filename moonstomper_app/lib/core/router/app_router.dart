import 'dart:io';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/link_device_screen.dart';
import '../../features/auth/login_screen.dart';
import '../../features/chat/chat_screen.dart';
import '../../features/downloads/downloads_screen.dart';
import '../../features/events/event_admin_screen.dart';
import '../../features/events/events_screen.dart';
import '../../features/guild_admin/guild_admin_screen.dart';
import '../../features/guild_rewards/guild_rewards_manage_screen.dart';
import '../../features/guild_rewards/guild_rewards_screen.dart';
import '../../features/guild_rewards/guild_rewards_upload_screen.dart';
import '../../features/guilds/guild_roster_screen.dart';
import '../../features/home/home_screen.dart';
import '../../features/me/invitations_screen.dart';
import '../../features/me/me_screen.dart';
import '../../features/me/my_guild_screen.dart';
import '../../features/notifications/notifications_screen.dart';
import '../../features/owner/owner_screen.dart';
import '../../features/owner/owner_tools_screen.dart';
import '../../features/personal/personal_screen.dart';
import '../../features/settings/settings_screen.dart';
import '../../features/settings/updates_screen.dart';
import '../../features/profile/profile_screen.dart';
import '../../features/redeem_codes/redeem_codes_screen.dart';
import '../../features/search/global_search_screen.dart';
import '../../features/tournaments/tournament_screen.dart';
import '../../features/wiki/wiki_admin_screen.dart';
import '../../features/wiki/wiki_screen.dart';
import '../../features/wwm/wwm_builds_screen.dart';
import '../../features/wwm/wwm_link_screen.dart';
import '../../models/user_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_shell_scaffold.dart';
import '../../widgets/shell_pages.dart';

class AppRouter {
  AppRouter._();

  static String? sanitizeNextRoute(String? raw) {
    if (raw == null) return null;
    final String trimmed = raw.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
    final String path = Uri.tryParse(trimmed)?.path ?? '';
    if (path.isEmpty || path == '/login') return null;
    return trimmed;
  }

  /// Decides where [location] should redirect, or null to stay.
  ///
  /// While auth is loading the role is not known yet, so nothing
  /// redirects: owners and admins must not be bounced to /login or
  /// /me on refresh or deep links while the session resolves.
  static String? redirectFor(AuthController auth, String location) {
    final Uri uri = Uri.tryParse(location) ?? Uri();
    final String path = uri.path.isEmpty ? '/' : uri.path;
    final bool isLoggingIn = path == '/login';
    const Set<String> publicRoutes = <String>{
      '/login',
      '/codes',
      '/home',
      '/home/codes',
      // H1: guests can open the wiki and the downloads page (downloads legacy
      // path redirects to /me/downloads, so both spellings are public).
      '/wiki',
      '/downloads',
      '/me/downloads',
      // An old version may be the reason why signing in fails.
      '/me/updates',
    };
    if (auth.isLoading) return null;
    if (!auth.isAuthenticated) {
      return publicRoutes.contains(path) ? null : '/login';
    }
    if (isLoggingIn) {
      return sanitizeNextRoute(uri.queryParameters['next']) ?? '/home';
    }
    // Both the legacy paths and their current addresss are listed:
    // a legacy deep link is route-redirected into the shell, and the
    // guard must hold on whichever spelling arrives first.
    const ownerRoutes = <String>{
      '/owner',
      '/owner-tools',
      '/me/owner',
      '/me/owner-tools',
    };
    const adminRoutes = <String>{
      '/guild-admin',
      '/wiki-admin',
      '/event-admin',
      '/me/guild-admin',
      '/me/guild-rewards/manage',
      '/wiki/admin',
      '/events/admin',
    };
    if (ownerRoutes.contains(path) && !(auth.user?.isOwner ?? false)) {
      return '/me';
    }
    if (adminRoutes.contains(path) && !(auth.user?.isAdmin ?? false)) {
      return '/me';
    }
    return null;
  }

  static final GlobalKey<NavigatorState> _rootNavigatorKey =
      GlobalKey<NavigatorState>();
  static final List<GlobalKey<NavigatorState>> _branchNavigatorKeys =
      List<GlobalKey<NavigatorState>>.generate(
    ShellBranch.count,
    (_) => GlobalKey<NavigatorState>(),
  );

  /// Legacy path -> current address. Query params are preserved
  /// unless [target] already fixes them (e.g. /messages forces dm=1).
  static GoRoute _legacyRedirect(
    String path,
    String Function(GoRouterState state) target, {
    bool preserveQuery = false,
  }) {
    return GoRoute(
      path: path,
      redirect: (context, state) {
        final String dest = target(state);
        if (!preserveQuery || state.uri.queryParameters.isEmpty) {
          return dest;
        }
        final Uri destUri = Uri.parse(dest);
        final Map<String, String> merged = <String, String>{
          ...state.uri.queryParameters,
          ...destUri.queryParameters,
        };
        return destUri.replace(queryParameters: merged).toString();
      },
    );
  }

  /// Section roots stay alive in the background. Keying them on the account
  /// makes them load again after signing in or switching accounts, instead
  /// of showing the previous person's data.
  /// Who is signed in and what they may do. A new role shows or hides
  /// buttons at once instead of after the next reload.
  static String accountViewKey(UserModel? user) => user == null
      ? 'guest'
      : <String>[
          user.userId,
          user.role,
          ...(List<String>.of(user.managedGuilds)..sort()),
        ].join('|');

  static Widget _forUser(Widget child) => ListenableBuilder(
        listenable: AuthController.instance,
        builder: (BuildContext context, Widget? _) => KeyedSubtree(
          key: ValueKey<String>(accountViewKey(AuthController.instance.user)),
          child: child,
        ),
      );

  static GoRouter createRouter() {
    final AuthController auth = AuthController.instance;

    return GoRouter(
      navigatorKey: _rootNavigatorKey,
      initialLocation: (const bool.fromEnvironment('VOICE_HARNESS_CHAT') ||
              Platform.environment['VOICE_HARNESS_CHAT'] == '1')
          ? '/chat'
          : '/home',
      refreshListenable: auth,
      redirect: (context, state) => redirectFor(auth, state.uri.toString()),
      routes: [
        GoRoute(
          path: '/login',
          builder: (context, state) => LoginScreen(
            nextRoute: sanitizeNextRoute(state.uri.queryParameters['next']),
          ),
        ),
        // Legacy paths keep working as redirects into the shell.
        _legacyRedirect('/profile', (_) => '/me/profile'),
        _legacyRedirect('/community-chat', (_) => '/chat',
            preserveQuery: true),
        _legacyRedirect('/messages', (_) => '/chat?dm=1',
            preserveQuery: true),
        _legacyRedirect('/ai-chat', (_) => '/chat/assistant'),
        _legacyRedirect('/tournaments', (_) => '/events/tournaments',
            preserveQuery: true),
        _legacyRedirect('/codes', (_) => '/home/codes'),
        _legacyRedirect('/search', (_) => '/home/search'),
        _legacyRedirect('/downloads', (_) => '/me/downloads'),
        _legacyRedirect('/notifications', (_) => '/me/notifications'),
        _legacyRedirect('/personal', (_) => '/me/personal'),
        _legacyRedirect('/invitations', (_) => '/me/invitations'),
        _legacyRedirect('/settings', (_) => '/me/settings'),
        // Guild pages moved out of Me; saved links and notifications still
        // use the old addresses.
        _legacyRedirect('/me/guild', (_) => '/guild/mine'),
        _legacyRedirect('/me/guild-roster', (_) => '/guild/players'),
        _legacyRedirect('/me/guild-rewards', (_) => '/guild',
            preserveQuery: true),
        _legacyRedirect('/me/guild-rewards/upload', (_) => '/guild/upload'),
        _legacyRedirect('/guild-rewards', (_) => '/guild'),
        _legacyRedirect('/guild-roster', (_) => '/guild/players'),
        _legacyRedirect(
            '/guild-rewards/upload', (_) => '/guild/upload'),
        _legacyRedirect(
            '/guild-rewards/manage', (_) => '/me/guild-rewards/manage'),
        _legacyRedirect('/guild-admin', (_) => '/me/guild-admin'),
        _legacyRedirect('/wiki-admin', (_) => '/wiki/admin'),
        _legacyRedirect('/event-admin', (_) => '/events/admin'),
        _legacyRedirect('/owner', (_) => '/me/owner'),
        _legacyRedirect('/owner-tools', (_) => '/me/owner-tools'),
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) {
            if (auth.isLoading && auth.user == null) {
              return const Scaffold(
                body: Center(child: CircularProgressIndicator()),
              );
            }
            return AppShellScaffold(
              navigationShell: navigationShell,
              currentPath: state.uri.path,
            );
          },
          branches: [
            // Home: the hub cards (HOME-F). Codes/search keep their
            // screens here; /me owns the profile.
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.home],
              routes: [
                GoRoute(
                  path: '/home',
                  builder: (context, state) => _forUser(const HomeScreen()),
                  routes: [
                    GoRoute(
                      path: 'codes',
                      builder: (context, state) =>
                          const RedeemCodesScreen(),
                    ),
                    // SH5: /home/search is the global search (wiki +
                    // players); legacy /search redirects here.
                    GoRoute(
                      path: 'search',
                      builder: (context, state) =>
                          const GlobalSearchScreen(),
                    ),
                  ],
                ),
              ],
            ),
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.events],
              routes: [
                GoRoute(
                  path: '/events',
                  builder: (context, state) =>
                      _forUser(const EventsScreen()),
                  routes: [
                    GoRoute(
                      path: 'tournaments',
                      builder: (context, state) => TournamentScreen(
                        initialEventId:
                            state.uri.queryParameters['eventId'],
                      ),
                    ),
                    GoRoute(
                      path: 'admin',
                      builder: (context, state) => const EventAdminScreen(),
                    ),
                  ],
                ),
              ],
            ),
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.guild],
              routes: [
                GoRoute(
                  path: '/guild',
                  builder: (context, state) =>
                      _forUser(const GuildRewardsScreen()),
                  routes: [
                    GoRoute(
                      path: 'mine',
                      builder: (context, state) => const MyGuildScreen(),
                    ),
                    GoRoute(
                      path: 'players',
                      builder: (context, state) => const GuildRosterScreen(),
                    ),
                    GoRoute(
                      path: 'upload',
                      builder: (context, state) =>
                          const GuildRewardsUploadScreen(),
                    ),
                  ],
                ),
              ],
            ),
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.wiki],
              routes: [
                GoRoute(
                  path: '/wiki',
                  builder: (context, state) => WikiScreen(
                    initialSlug: state.uri.queryParameters['page'],
                  ),
                  routes: [
                    GoRoute(
                      path: 'admin',
                      builder: (context, state) => const WikiAdminScreen(),
                    ),
                  ],
                ),
              ],
            ),
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.chat],
              routes: [
                GoRoute(
                  path: '/chat',
                  builder: (context, state) => _forUser(ChatScreen(
                    initialDmMode: state.uri.queryParameters['dm'] == '1',
                    initialConversationId:
                        state.uri.queryParameters['conversationId'],
                    initialSegment:
                        state.uri.queryParameters['tab'] == 'assistant'
                            ? ChatSegment.assistant
                            : state.uri.queryParameters['tab'] == 'messages'
                                ? ChatSegment.messages
                                : null,
                  )),
                  routes: [
                    GoRoute(
                      path: 'assistant',
                      builder: (context, state) => _forUser(const ChatScreen(
                        initialSegment: ChatSegment.assistant,
                      )),
                    ),
                  ],
                ),
              ],
            ),
            StatefulShellBranch(
              navigatorKey: _branchNavigatorKeys[ShellBranch.me],
              routes: [
                GoRoute(
                  path: '/me',
                  builder: (context, state) => _forUser(const MeScreen()),
                  routes: [
                    GoRoute(
                      path: 'profile',
                      builder: (context, state) =>
                          _forUser(const ProfileScreen()),
                    ),
                    GoRoute(
                      path: 'invitations',
                      builder: (context, state) => const InvitationsScreen(),
                    ),
                    GoRoute(
                      path: 'notifications',
                      builder: (context, state) =>
                          const NotificationsScreen(),
                    ),
                    GoRoute(
                      path: 'settings',
                      builder: (context, state) =>
                          _forUser(const SettingsScreen()),
                      routes: <RouteBase>[
                        GoRoute(
                          path: 'link-device',
                          builder: (context, state) =>
                              const LinkDeviceScreen(),
                        ),
                      ],
                    ),
                    GoRoute(
                      path: 'personal',
                      builder: (context, state) => const PersonalScreen(),
                    ),
                    GoRoute(
                      path: 'updates',
                      builder: (context, state) => const UpdatesScreen(),
                    ),
                    GoRoute(
                      path: 'downloads',
                      builder: (context, state) => const DownloadsScreen(),
                    ),
                    GoRoute(
                      path: 'guild-rewards/manage',
                      builder: (context, state) =>
                          const GuildRewardsManageScreen(),
                    ),
                    GoRoute(
                      path: 'guild-admin',
                      builder: (context, state) =>
                          const GuildAdminScreen(),
                    ),
                    GoRoute(
                      path: 'owner',
                      builder: (context, state) => const OwnerScreen(),
                    ),
                    GoRoute(
                      path: 'owner-tools',
                      builder: (context, state) => const OwnerToolsScreen(),
                    ),
                    GoRoute(
                      path: 'wwm',
                      builder: (context, state) => const WwmBuildsScreen(),
                      routes: <RouteBase>[
                        GoRoute(
                          path: 'link',
                          builder: (context, state) => const WwmLinkScreen(),
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ],
        ),
      ],
    );
  }
}
