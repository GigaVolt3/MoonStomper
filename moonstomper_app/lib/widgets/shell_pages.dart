import '../models/user_model.dart';
import 'app_section_tabs.dart';

/// Order of the shell branches. Must match `AppRouter.createRouter`.
class ShellBranch {
  ShellBranch._();

  static const int home = 0;
  static const int events = 1;
  static const int guild = 2;
  static const int wiki = 3;
  static const int chat = 4;
  static const int me = 5;
  static const int count = 6;
}

/// How wide a page may grow in a large window.
enum ShellWidth { full, list, form }

/// Title, way back, tab row and width of one page. The shell draws these, so
/// every page is named and left in the same way.
class ShellPage {
  final String title;

  /// Where back leads, or null for a page in the main navigation.
  final String? parent;
  final List<AppSectionTab>? tabs;
  final ShellWidth width;

  const ShellPage(
    this.title, {
    this.parent,
    this.tabs,
    this.width = ShellWidth.list,
  });

  static const List<AppSectionTab> eventTabs = <AppSectionTab>[
    AppSectionTab('Events', '/events'),
    AppSectionTab('Tournaments', '/events/tournaments'),
  ];

  static const List<AppSectionTab> guildTabs = <AppSectionTab>[
    AppSectionTab('Weekly rewards', '/guild'),
    AppSectionTab('My guild', '/guild/mine'),
    AppSectionTab('Players', '/guild/players'),
  ];

  static const Map<String, ShellPage> _pages = <String, ShellPage>{
    '/home': ShellPage('Home'),
    '/home/codes': ShellPage('Redeem codes', parent: '/home'),
    '/home/search': ShellPage('Search', parent: '/home'),
    '/events': ShellPage('Events', tabs: eventTabs),
    '/events/tournaments': ShellPage('Events', tabs: eventTabs),
    '/events/admin': ShellPage('Manage events', parent: '/me/guild-admin'),
    '/guild': ShellPage('Guild', tabs: guildTabs),
    '/guild/mine': ShellPage('Guild', tabs: guildTabs),
    '/guild/players': ShellPage('Guild', tabs: guildTabs),
    '/guild/upload': ShellPage('Upload score', parent: '/guild'),
    '/wiki': ShellPage('Wiki', width: ShellWidth.full),
    '/wiki/admin': ShellPage('Wiki moderation', parent: '/me/guild-admin'),
    '/chat': ShellPage('Chat', width: ShellWidth.full),
    '/chat/assistant': ShellPage('Chat', width: ShellWidth.full),
    '/me': ShellPage('Me', width: ShellWidth.form),
    '/me/profile': ShellPage('Profile', parent: '/me'),
    '/me/notifications': ShellPage('Inbox', parent: '/me'),
    '/me/invitations': ShellPage('Invitations', parent: '/me'),
    '/me/settings':
        ShellPage('Settings', parent: '/me', width: ShellWidth.form),
    '/me/settings/link-device': ShellPage('Link a device',
        parent: '/me/settings', width: ShellWidth.form),
    '/me/personal': ShellPage('Advanced', parent: '/me/settings'),
    '/me/updates': ShellPage('App updates', parent: '/me'),
    '/me/downloads': ShellPage('Get the app', parent: '/me'),
    '/me/wwm': ShellPage('My builds', parent: '/me'),
    '/me/wwm/link': ShellPage('Link game character',
        parent: '/me/wwm', width: ShellWidth.form),
    '/me/guild-admin': ShellPage('Manage', parent: '/me'),
    '/me/guild-rewards/manage':
        ShellPage('Manage rewards', parent: '/me/guild-admin'),
    '/me/owner': ShellPage('Admin', parent: '/me'),
    '/me/owner-tools': ShellPage('Admin tools', parent: '/me/owner'),
  };

  static ShellPage of(String path) {
    String key = path;
    while (key.isNotEmpty) {
      final ShellPage? page = _pages[key];
      if (page != null) return page;
      key = key.substring(0, key.lastIndexOf('/'));
    }
    return const ShellPage('MoonStomper');
  }

  /// Where the system back button leads once the page itself has nothing
  /// left to close: up one page, then Home, then out of the app (null).
  static String? backTarget(String path) {
    if (path == '/home') return null;
    return of(path).parent ?? '/home';
  }
}

/// Management pages. They are left out for people who cannot use them.
enum ShellRole {
  manage('Manage', '/me/guild-admin'),
  admin('Admin', '/me/owner');

  const ShellRole(this.label, this.path);

  final String label;
  final String path;

  /// Members and guests get none, server managers get Manage, and the bot
  /// owner gets every option.
  static List<ShellRole> visibleTo(UserModel? user) => <ShellRole>[
        if (user?.isAdmin ?? false) ShellRole.manage,
        if (user?.isOwner ?? false) ShellRole.admin,
      ];

  /// The management area [path] belongs to, if any.
  static ShellRole? forPath(String path) {
    if (path.startsWith('/me/owner')) return ShellRole.admin;
    if (path.startsWith('/me/guild-admin') ||
        path == '/me/guild-rewards/manage' ||
        path == '/events/admin' ||
        path == '/wiki/admin') {
      return ShellRole.manage;
    }
    return null;
  }
}
