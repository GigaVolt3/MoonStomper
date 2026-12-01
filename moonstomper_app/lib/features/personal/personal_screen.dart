import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import 'personal_repository.dart';




class PersonalScreen extends StatefulWidget {
  final PersonalRepository? repository;

  const PersonalScreen({super.key, this.repository});

  @override
  State<PersonalScreen> createState() => _PersonalScreenState();
}

class _PersonalScreenState extends State<PersonalScreen> {
  late final PersonalRepository _repo;
  final TextEditingController _newKeyController = TextEditingController();

  List<ContributedKey> _keys = const <ContributedKey>[];
  MemoryOverview? _memories;
  CommandOverview? _activity;

  bool _loadingKeys = true;
  bool _loadingMemory = true;
  bool _loadingActivity = true;
  bool _submitting = false;
  String? _keysError;
  String? _memoryError;
  String? _activityError;

  @override
  void initState() {
    super.initState();
    _repo = widget.repository ?? PersonalRepository();
    _loadKeys();
    _loadMemories();
    _loadActivity();
  }

  @override
  void dispose() {
    _newKeyController.dispose();
    super.dispose();
  }

  Future<void> _loadKeys() async {
    if (!mounted) return;
    setState(() {
      _loadingKeys = true;
      _keysError = null;
    });
    try {
      final List<ContributedKey> keys = await _repo.loadKeys();
      if (!mounted) return;
      setState(() {
        _keys = keys;
        _loadingKeys = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _keysError = _message(e);
        _loadingKeys = false;
      });
    }
  }

  Future<void> _loadMemories() async {
    if (!mounted) return;
    setState(() {
      _loadingMemory = true;
      _memoryError = null;
    });
    try {
      final MemoryOverview overview = await _repo.loadMemories();
      if (!mounted) return;
      setState(() {
        _memories = overview;
        _loadingMemory = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _memoryError = _message(e);
        _loadingMemory = false;
      });
    }
  }

  Future<void> _loadActivity() async {
    if (!mounted) return;
    setState(() {
      _loadingActivity = true;
      _activityError = null;
    });
    try {
      final CommandOverview overview = await _repo.loadActivity();
      if (!mounted) return;
      setState(() {
        _activity = overview;
        _loadingActivity = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _activityError = _message(e);
        _loadingActivity = false;
      });
    }
  }

  Future<void> _submitKey() async {
    final String key = _newKeyController.text.trim();
    if (key.isEmpty) {
      _toast('Enter a Groq API key first.', isError: true);
      return;
    }
    if (!mounted) return;
    setState(() => _submitting = true);
    try {
      await _repo.submitKey(key);
      if (!mounted) return;
      _newKeyController.clear();
      _toast('API key contributed successfully.');
      await _loadKeys();
    } catch (e) {
      if (!mounted) return;
      _toast(_message(e), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _toggleKey(ContributedKey key) async {
    final bool enable = !key.isActive;
    final bool confirmed = await _confirm(
      title: enable ? 'Enable API key?' : 'Disable API key?',
      message: enable
          ? 'This key will be used again for AI requests.'
          : 'This key will be excluded from AI requests until re-enabled.',
      destructive: !enable,
    );
    if (!confirmed || !mounted) return;
    try {
      await _repo.setKeyStatus(key.id, enable);
      if (!mounted) return;
      _toast(enable ? 'Key enabled.' : 'Key disabled.');
      await _loadKeys();
    } catch (e) {
      if (mounted) _toast(_message(e), isError: true);
    }
  }

  Future<void> _deleteKey(ContributedKey key) async {
    final bool confirmed = await _confirm(
      title: 'Delete API key?',
      message: 'This permanently removes the key. This action cannot be undone.',
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    try {
      await _repo.deleteKey(key.id);
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      _toast('Key deleted permanently.');
      await _loadKeys();
    } catch (e) {
      if (mounted) _toast(_message(e), isError: true);
    }
  }

  Future<bool> _confirm({
    required String title,
    required String message,
    required bool destructive,
  }) async {
    final bool? result = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            style: destructive
                ? TextButton.styleFrom(foregroundColor: AppColors.crimson)
                : null,
            child: Text(destructive ? 'Delete' : 'Confirm'),
          ),
        ],
      ),
    );
    return result ?? false;
  }

  void _toast(String message, {bool isError = false}) {
    if (!mounted) return;
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? AppColors.crimson : AppColors.jade,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  static String _message(Object error) {
    final String raw = error.toString();
    final String prefix = 'Exception: ';
    return raw.startsWith(prefix) ? raw.substring(prefix.length) : raw;
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 8),
              child: Text(
                'My Data',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
            ),
            const TabBar(
              isScrollable: true,
              tabs: <Widget>[
                Tab(text: 'API Keys', icon: Icon(Icons.key_outlined, size: 18)),
                Tab(text: 'AI Memories', icon: Icon(Icons.psychology_outlined, size: 18)),
                Tab(text: 'Activity', icon: Icon(Icons.history, size: 18)),
              ],
            ),
            Expanded(
              child: TabBarView(
                children: <Widget>[
                  _buildKeysTab(),
                  _buildMemoriesTab(),
                  _buildActivityTab(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildKeysTab() {
    if (_loadingKeys) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_keysError != null) {
      return _retry('Could not load API keys', _keysError!, _loadKeys);
    }
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final Widget contribute = AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                'Contribute a Groq API Key',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              const Text(
                'Free from the Groq Console. Enable all models so the AI cascade works correctly.',
              ),
              const SizedBox(height: 16),
              AppTextField(
                controller: _newKeyController,
                label: 'Groq API Key',
                hint: 'gsk_...',
                obscureText: true,
              ),
              const SizedBox(height: 12),
              Align(
                alignment: Alignment.centerLeft,
                child: AppButton(
                  label: 'Contribute Key',
                  icon: Icons.add,
                  isLoading: _submitting,
                  onPressed: _submitting ? null : _submitKey,
                ),
              ),
            ],
          ),
        );
        Widget buildList({required bool nestedScroll}) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Text(
                'My Contributed Keys (${_keys.length})',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 12),
              if (_keys.isEmpty)
                const AppCard(
                  child: Column(
                    children: <Widget>[
                      Icon(Icons.key_off, size: 48, color: AppColors.textMutedDark),
                      SizedBox(height: 8),
                      Text('No API Keys Contributed'),
                      SizedBox(height: 4),
                      Text('Add a key to unlock custom model selection.',
                          textAlign: TextAlign.center),
                    ],
                  ),
                )
              else if (nestedScroll)
                ListView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: _keys.length,
                  itemBuilder: (BuildContext context, int index) =>
                      _keyCard(_keys[index]),
                )
              else
                Flexible(
                  child: ListView.builder(
                    itemCount: _keys.length,
                    itemBuilder: (BuildContext context, int index) =>
                        _keyCard(_keys[index]),
                  ),
                ),
            ],
          );
        }
        if (constraints.maxWidth >= 900) {
          return Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SizedBox(width: 340, child: contribute),
                const SizedBox(width: 16),
                Expanded(child: buildList(nestedScroll: false)),
              ],
            ),
          );
        }
        return SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              contribute,
              const SizedBox(height: 20),
              buildList(nestedScroll: true),
            ],
          ),
        );
      },
    );
  }

  Widget _keyCard(ContributedKey key) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    key.provider,
                    style: const TextStyle(fontWeight: FontWeight.bold),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                _chip(
                  key.isActive ? 'ACTIVE' : 'DISABLED',
                  key.isActive ? AppColors.jade : AppColors.crimson,
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text('ID: ${key.id}', style: TextStyle(
              color: Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.6),
              fontSize: 12,
            )),
            const SizedBox(height: 12),
            Row(
              children: <Widget>[
                Expanded(
                  child: _stat('Requests Helped',
                      key.isSystemManaged ? 'System default pool' : '${key.requestsHelped}'),
                ),
                Expanded(
                  child: _stat('Tokens Contributed',
                      key.isSystemManaged ? 'N/A' : '${key.tokensContributed}'),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: <Widget>[
                Text(
                  'Added ${Formatters.timeAgo(key.addedAt)}',
                  style: TextStyle(
                    fontSize: 12,
                    color: Theme.of(context)
                        .colorScheme.onSurface.withValues(alpha: 0.6),
                  ),
                ),
                const Spacer(),
                if (!key.isSystemManaged) ...<Widget>[
                  TextButton(
                    onPressed: () => _toggleKey(key),
                    child: Text(key.isActive ? 'Disable' : 'Enable'),
                  ),
                  TextButton(
                    onPressed: () => _deleteKey(key),
                    style: TextButton.styleFrom(foregroundColor: AppColors.crimson),
                    child: const Text('Delete'),
                  ),
                ] else
                  const Text(
                    'Managed by Server Env',
                    style: TextStyle(fontStyle: FontStyle.italic, fontSize: 12),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMemoriesTab() {
    if (_loadingMemory) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_memoryError != null) {
      return _retry('Could not load AI memories', _memoryError!, _loadMemories);
    }
    final List<AiMemory> memories = _memories?.memories ?? const <AiMemory>[];
    if (memories.isEmpty) {
      return SingleChildScrollView(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: AppCard(
            child: Column(
              children: const <Widget>[
                Icon(Icons.psychology_outlined,
                    size: 48, color: AppColors.textMutedDark),
                SizedBox(height: 8),
                Text('No Memories Yet'),
                SizedBox(height: 4),
                Text(
                  'Chat with MoonStomper and it will start remembering facts about you.',
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
        ),
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: memories.length + 1,
      itemBuilder: (BuildContext context, int index) {
        if (index == memories.length) {
          return Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(
              'Last updated: ${Formatters.timeAgo(_memories?.updatedAt)}',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
          );
        }
        final AiMemory memory = memories[index];
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: AppCard(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                CircleAvatar(
                  backgroundColor: AppColors.gold.withValues(alpha: 0.18),
                  child: Text('${index + 1}'),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(memory.text.isEmpty ? 'Untitled fact' : memory.text),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: <Widget>[
                          if (memory.type.isNotEmpty)
                            _chip(memory.type, AppColors.violet),
                          _chip('Importance: ${memory.importance}/10', AppColors.azure),
                          if (memory.confidence != null)
                            _chip(
                              '${(memory.confidence! * 100).round()}% confidence',
                              AppColors.jade,
                            ),
                          if (memory.usageCount > 0)
                            _chip('Used ${memory.usageCount}x', AppColors.violet),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildActivityTab() {
    if (_loadingActivity) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_activityError != null) {
      return _retry('Could not load activity', _activityError!, _loadActivity);
    }
    final CommandOverview overview = _activity ??
        const CommandOverview(
          history: <CommandEntry>[],
          total: 0,
          successes: 0,
          topCommands: <TopCommand>[],
        );
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final bool wide = constraints.maxWidth >= 900;
        final Widget stats = Wrap(
          spacing: 12,
          runSpacing: 12,
          children: <Widget>[
            SizedBox(
              width: wide ? 200 : (constraints.maxWidth - 12) / 2,
              child: _statCard('Total Commands', '${overview.total}', AppColors.gold),
            ),
            SizedBox(
              width: wide ? 200 : (constraints.maxWidth - 12) / 2,
              child: _statCard('Success Rate', '${overview.successPercent}%', AppColors.jade),
            ),
            SizedBox(
              width: wide ? 200 : (constraints.maxWidth - 12) / 2,
              child: _statCard(
                'Favorite Command',
                overview.topCommands.isEmpty ? '—' : overview.topCommands.first.command,
                AppColors.cyan,
              ),
            ),
            SizedBox(
              width: wide ? 200 : (constraints.maxWidth - 12) / 2,
              child: AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    const Text('Top 5 Commands',
                        style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 6),
                    ...overview.topCommands.take(5).map(
                      (TopCommand item) => Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: <Widget>[
                          Expanded(
                            child: Text(
                              item.command,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12),
                            ),
                          ),
                          Text('${item.count}'),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        );
        final Widget history = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            const SizedBox(height: 16),
            Text('Recent Activity (Last 50)',
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            if (overview.history.isEmpty)
              const AppCard(child: Text('No activity yet.'))
            else
              ListView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: overview.history.length,
                  itemBuilder: (BuildContext context, int index) {
                    final CommandEntry entry = overview.history[index];
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: AppCard(
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Text('/${entry.command}',
                                  style: const TextStyle(fontFamily: 'monospace')),
                            ),
                            _chip(
                              entry.success ? 'Success' : 'Failed',
                              entry.success ? AppColors.jade : AppColors.crimson,
                            ),
                            const SizedBox(width: 8),
                            Text('${entry.executionMs}ms'),
                            const SizedBox(width: 8),
                            SizedBox(
                              width: 70,
                              child: Text(
                                Formatters.timeAgo(entry.timestamp),
                                textAlign: TextAlign.end,
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
          ],
        );
        return SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[stats, history],
          ),
        );
      },
    );
  }

  Widget _statCard(String label, String value, Color color) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(label, style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 6),
          Text(
            value,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: color),
          ),
        ],
      ),
    );
  }

  Widget _stat(String label, String value) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(label, style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 2),
        Text(value, style: const TextStyle(fontWeight: FontWeight.bold)),
      ],
    );
  }

  Widget _chip(String label, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Text(
        label,
        style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w600),
      ),
    );
  }

  Widget _retry(String title, String error, Future<void> Function() retry) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            const Icon(Icons.error_outline, size: 44, color: AppColors.crimson),
            const SizedBox(height: 12),
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(error, textAlign: TextAlign.center),
            const SizedBox(height: 16),
            AppButton(
              label: 'Retry',
              icon: Icons.refresh,
              onPressed: retry,
            ),
          ],
        ),
      ),
    );
  }
}
