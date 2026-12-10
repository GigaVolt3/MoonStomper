import 'dart:io';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../features/ai_chat/ai_chat_screen.dart';
import '../../features/auth/login_screen.dart';
import '../../features/chat/chat_screen.dart';
import '../../features/downloads/downloads_screen.dart';
import '../../features/events/event_admin_screen.dart';
import '../../features/events/events_screen.dart';
import '../../features/guild_admin/guild_admin_screen.dart';
import '../../features/notifications/notifications_screen.dart';
import '../../features/owner/owner_screen.dart';
import '../../features/owner/owner_tools_screen.dart';
import '../../features/personal/personal_screen.dart';
import '../../features/settings/settings_screen.dart';
import '../../features/profile/profile_screen.dart';
import '../../features/search/player_search_screen.dart';
import '../../features/tournaments/tournament_screen.dart';
import '../../features/wiki/wiki_admin_screen.dart';
import '../../features/wiki/wiki_screen.dart';
import '../../state/auth_controller.dart';
import '../../widgets/responsive_scaffold.dart';

class AppRouter {
  AppRouter._();

  static final GlobalKey<NavigatorState> _rootNavigatorKey = GlobalKey<NavigatorState>();
  static final GlobalKey<NavigatorState> _shellNavigatorKey = GlobalKey<NavigatorState>();

  static GoRouter createRouter() {
    final AuthController auth = AuthController.instance;

    return GoRouter(
      navigatorKey: _rootNavigatorKey,
      initialLocation:
          (const bool.fromEnvironment('VOICE_HARNESS_CHAT') ||
                  Platform.environment['VOICE_HARNESS_CHAT'] == '1')
              ? '/community-chat'
              : '/profile',
      refreshListenable: auth,
      redirect: (context, state) {
        final bool isLoggingIn = state.uri.toString() == '/login';
        if (!auth.isAuthenticated) {
          return isLoggingIn ? null : '/login';
        }
        if (isLoggingIn) {
          return '/community-chat';
        }
        return null;
      },
      routes: [
        GoRoute(
          path: '/login',
          builder: (context, state) => const LoginScreen(),
        ),
        ShellRoute(
          navigatorKey: _shellNavigatorKey,
          builder: (context, state, child) {
            return ResponsiveScaffold(
              currentRoute: state.uri.toString(),
              child: child,
            );
          },
          routes: [
            GoRoute(
              path: '/profile',
              builder: (context, state) => const ProfileScreen(),
            ),
            GoRoute(
              path: '/community-chat',
              builder: (context, state) => ChatScreen(
                initialDmMode: state.uri.queryParameters['dm'] == '1',
                initialConversationId:
                    state.uri.queryParameters['conversationId'],
              ),
            ),
            GoRoute(
              path: '/messages',
              redirect: (context, state) => '/community-chat?dm=1',
            ),
            GoRoute(
              path: '/ai-chat',
              builder: (context, state) => const AiChatScreen(),
            ),
            GoRoute(
              path: '/events',
              builder: (context, state) => const EventsScreen(),
            ),
            GoRoute(
              path: '/event-admin',
              builder: (context, state) => const EventAdminScreen(),
            ),
            GoRoute(
              path: '/tournaments',
              builder: (context, state) => TournamentScreen(
                initialEventId: state.uri.queryParameters['eventId'],
              ),
            ),
            GoRoute(
              path: '/wiki',
              builder: (context, state) => const WikiScreen(),
            ),
            GoRoute(
              path: '/wiki-admin',
              builder: (context, state) => const WikiAdminScreen(),
            ),
            GoRoute(
              path: '/search',
              builder: (context, state) => const PlayerSearchScreen(),
            ),
            GoRoute(
              path: '/downloads',
              builder: (context, state) => const DownloadsScreen(),
            ),
            GoRoute(
              path: '/notifications',
              builder: (context, state) => const NotificationsScreen(),
            ),
            GoRoute(
              path: '/personal',
              builder: (context, state) => const PersonalScreen(),
            ),
            GoRoute(
              path: '/guild-admin',
              builder: (context, state) => const GuildAdminScreen(),
            ),
            GoRoute(
              path: '/owner',
              builder: (context, state) => const OwnerScreen(),
            ),
            GoRoute(
              path: '/owner-tools',
              builder: (context, state) => const OwnerToolsScreen(),
            ),
            GoRoute(
              path: '/settings',
              builder: (context, state) => const SettingsScreen(),
            ),
          ],
        ),
      ],
    );
  }
}
