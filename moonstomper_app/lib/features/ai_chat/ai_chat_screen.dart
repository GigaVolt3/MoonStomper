import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../core/api/api_client.dart';
import '../../core/utils/formatters.dart';
import '../../state/auth_controller.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/markdown_viewer.dart';
import '../../core/theme/app_typography.dart';

class AiChatMessage {
  final String role;
  final String text;
  final String? model;

  AiChatMessage({required this.role, required this.text, this.model});
}

class AiChatScreen extends StatefulWidget {
  const AiChatScreen({super.key});

  @override
  State<AiChatScreen> createState() => _AiChatScreenState();
}

class _AiChatScreenState extends State<AiChatScreen> {
  final TextEditingController _promptController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final List<AiChatMessage> _messages = <AiChatMessage>[];

  bool _isGenerating = false;
  String? _currentModel;
  String? _loadError;
  String? _streamError;
  String _lastPrompt = '';
  http.Client? _streamClient;
  StreamSubscription<String>? _streamSub;
  int _streamGeneration = 0;

  @override
  void initState() {
    super.initState();
    _loadHistory();
  }

  @override
  void dispose() {
    _streamGeneration++;
    unawaited(_streamSub?.cancel());
    _streamSub = null;
    _streamClient?.close();
    _streamClient = null;
    _promptController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  /// Stops the running stream (user stop, new chat, leaving the page).
  void _cancelStream() {
    _streamGeneration++;
    unawaited(_streamSub?.cancel());
    _streamSub = null;
    _streamClient?.close();
    _streamClient = null;
    if (!mounted) return;
    setState(() {
      _isGenerating = false;
      if (_messages.isNotEmpty &&
          _messages.last.role == 'assistant' &&
          _messages.last.text.isEmpty) {
        _messages[_messages.length - 1] =
            AiChatMessage(role: 'assistant', text: 'Stopped.');
      }
    });
  }

  void _failStream(String prompt) {
    if (!mounted) return;
    setState(() {
      _isGenerating = false;
      _streamError = 'Could not reach the AI service. Try again.';
      final bool noAnswer = _messages.isNotEmpty &&
          _messages.last.role == 'assistant' &&
          _messages.last.text.isEmpty;
      if (noAnswer) _messages.removeLast();
      if (_promptController.text.isEmpty && prompt.isNotEmpty) {
        // The question goes back to the text box, so take its bubble out:
        // trying again would show it twice.
        if (noAnswer && _messages.isNotEmpty && _messages.last.role == 'user') {
          _messages.removeLast();
        }
        _promptController.text = prompt;
      }
    });
  }

  Future<void> _loadHistory() async {
    if (mounted) setState(() => _loadError = null);
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.userChatHistory);
      final dynamic rows =
          res == null ? null : (res['history'] ?? res['messages']);
      if (rows is List<dynamic> && mounted) {
        setState(() {
          _messages.clear();
          for (final dynamic m in rows) {
            if (m is Map<String, dynamic>) {
              _messages.add(
                AiChatMessage(
                  role: m['role']?.toString() ?? 'user',
                  text: m['content']?.toString() ?? '',
                  model: (m['model_used'] ?? m['model'])?.toString(),
                ),
              );
            }
          }
        });
        _scrollToBottom();
      }
    } catch (_) {
      if (mounted) {
        setState(() => _loadError = 'Could not load your chat history.');
      }
    }
  }

  Future<void> _sendPrompt() async {
    final String prompt = _promptController.text.trim();
    if (prompt.isEmpty) return;
    if (_isGenerating) _cancelStream();
    _lastPrompt = prompt;
    final int generation = ++_streamGeneration;

    _promptController.clear();
    setState(() {
      _streamError = null;
      _messages.add(AiChatMessage(role: 'user', text: prompt));
      _messages.add(
          AiChatMessage(role: 'assistant', text: '', model: 'Groq Cascade'));
      _isGenerating = true;
    });
    _scrollToBottom();

    final String token =
        LocalStorage.instance.getSecureToken('auth_token') ?? '';
    final Uri uri =
        Uri.parse('${ApiClient.instance.baseUrl}${ApiEndpoints.userChat}');

    _streamClient = http.Client();
    final http.Request request = http.Request('POST', uri)
      ..headers.addAll({
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
        if (token.isNotEmpty) 'Authorization': 'Bearer $token',
        if (token.isNotEmpty) 'Cookie': 'token=$token',
      })
      ..body = jsonEncode(<String, dynamic>{'message': prompt});

    try {
      final http.StreamedResponse response = await _streamClient!
          .send(request)
          .timeout(const Duration(seconds: 30));
      if (generation != _streamGeneration) return;
      if (response.statusCode != 200) {
        await response.stream.drain<void>().catchError((_) {});
        _streamClient?.close();
        _streamClient = null;
        _failStream(prompt);
        return;
      }

      _streamSub = response.stream
          .transform(const Utf8Decoder(allowMalformed: true))
          .transform(const LineSplitter())
          .listen(
        (line) {
          if (!mounted || generation != _streamGeneration) return;
          if (line.startsWith('data:')) {
            final String rawData = line.substring(5).trim();
            if (rawData.isEmpty || rawData == '[DONE]') return;

            try {
              final dynamic parsed = jsonDecode(rawData);
              if (parsed is Map<String, dynamic>) {
                // Server events: {type:'chunk', text} while streaming, then
                // {type:'done', reply, modelUsed}. The done reply repeats the
                // streamed text, so only use it when nothing streamed.
                final String type = parsed['type']?.toString() ?? '';
                final bool nothingStreamed =
                    _messages.isNotEmpty && _messages.last.text.isEmpty;
                final String? chunk = type == 'done'
                    ? (nothingStreamed ? parsed['reply']?.toString() : null)
                    : (parsed['text'] ?? parsed['chunk'])?.toString();
                final String? model =
                    (parsed['modelUsed'] ?? parsed['model'])?.toString();

                if (model != null) _currentModel = model;

                if (chunk != null && _messages.isNotEmpty) {
                  setState(() {
                    final AiChatMessage last = _messages.last;
                    _messages[_messages.length - 1] = AiChatMessage(
                      role: 'assistant',
                      text: last.text + chunk,
                      model: _currentModel ?? last.model,
                    );
                  });
                  _scrollToBottom();
                }
              }
            } catch (_) {
              if (_messages.isNotEmpty) {
                setState(() {
                  final AiChatMessage last = _messages.last;
                  _messages[_messages.length - 1] = AiChatMessage(
                    role: 'assistant',
                    text: last.text + rawData,
                    model: _currentModel ?? last.model,
                  );
                });
                _scrollToBottom();
              }
            }
          }
        },
        onDone: () {
          if (!mounted || generation != _streamGeneration) return;
          _streamSub = null;
          setState(() => _isGenerating = false);
          if (_messages.isNotEmpty &&
              _messages.last.role == 'assistant' &&
              _messages.last.text.isEmpty) {
            _failStream(prompt);
          }
        },
        onError: (e) {
          if (!mounted || generation != _streamGeneration) return;
          _streamSub = null;
          _failStream(prompt);
        },
        cancelOnError: true,
      );
    } catch (e) {
      if (!mounted || generation != _streamGeneration) return;
      _streamClient?.close();
      _streamClient = null;
      _failStream(prompt);
    }
  }

  Future<void> _clearChat() async {
    final bool ok = await showDestructiveConfirm(
      context,
      title: 'Clear chat?',
      message: 'All messages in this chat will be deleted.',
      confirmLabel: 'Clear',
    );
    if (!ok || !mounted) return;
    _cancelStream();
    try {
      await ApiClient.instance.post(ApiEndpoints.userChatClear);
      if (mounted) {
        setState(() {
          _messages.clear();
          _streamError = null;
          _loadError = null;
        });
      }
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not clear chat history. Try again.')),
        );
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      color: AppColors.surface,
      child: Column(
        children: [
          Container(
            height: 48,
            padding: AppSpacing.h12,
            decoration: BoxDecoration(
              color: AppColors.surface,
              border: Border(
                bottom: BorderSide(color: AppColors.border),
              ),
            ),
            child: Row(
              children: [
                Icon(Icons.psychology, color: AppColors.gold, size: 18),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Assistant',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: AppColors.discordTextActive,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                IconButton(
                  icon: Icon(Icons.delete_outline,
                      size: 18, color: AppColors.textSecondary),
                  tooltip: 'Clear chat',
                  splashRadius: 16,
                  onPressed: _clearChat,
                ),
              ],
            ),
          ),
          Expanded(
            child: _loadError != null && _messages.isEmpty
                ? AppErrorState(
                    title: 'Could not load chat',
                    message: 'Check your connection and try again.',
                    onRetry: _loadHistory,
                  )
                : _messages.isEmpty
                    ? Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 480),
                          child: SingleChildScrollView(
                            child: Padding(
                              padding: AppSpacing.all20,
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    padding: AppSpacing.all16,
                                    decoration: BoxDecoration(
                                      color: AppColors.card,
                                      shape: BoxShape.circle,
                                    ),
                                    child: Icon(Icons.smart_toy,
                                        size: 36, color: AppColors.gold),
                                  ),
                                  const SizedBox(height: 12),
                                  Text(
                                    'Ask MoonStomper',
                                    style: TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.discordTextActive,
                                    ),
                                    textAlign: TextAlign.center,
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    'Questions about martial arts inner ways, weapon combos, raid mechanics, and Jianghu lore.',
                                    textAlign: TextAlign.center,
                                    style: AppTypography.body13SecondaryHeight,
                                  ),
                                  const SizedBox(height: 16),
                                  Wrap(
                                    spacing: 8,
                                    runSpacing: 8,
                                    alignment: WrapAlignment.center,
                                    children: [
                                      _PromptChip(
                                        text: 'Best weapons for Wudang Sect?',
                                        onTap: (t) {
                                          _promptController.text = t;
                                          _sendPrompt();
                                        },
                                      ),
                                      _PromptChip(
                                        text:
                                            'How does Inner Ways synergy work?',
                                        onTap: (t) {
                                          _promptController.text = t;
                                          _sendPrompt();
                                        },
                                      ),
                                      _PromptChip(
                                        text: 'Guild War strategies and roles',
                                        onTap: (t) {
                                          _promptController.text = t;
                                          _sendPrompt();
                                        },
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      )
                    : ListView.builder(
                        controller: _scrollController,
                        padding: AppSpacing.h12v8,
                        itemCount: _messages.length,
                        itemBuilder: (context, idx) {
                          final AiChatMessage msg = _messages[idx];
                          final bool isUser = msg.role == 'user';

                          return Align(
                            alignment: isUser
                                ? Alignment.centerRight
                                : Alignment.centerLeft,
                            child: Container(
                              margin: AppSpacing.v6,
                              constraints: const BoxConstraints(maxWidth: 680),
                              padding: AppSpacing.all12,
                              decoration: BoxDecoration(
                                color: isUser
                                    ? AppColors.cardHover
                                    : AppColors.card,
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(
                                  color: isUser
                                      ? AppColors.gold.withValues(alpha: 0.4)
                                      : AppColors.border,
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        isUser ? Icons.person : Icons.smart_toy,
                                        size: 14,
                                        color: isUser
                                            ? AppColors.gold
                                            : AppColors.jade,
                                      ),
                                      const SizedBox(width: 6),
                                      Text(
                                        isUser ? 'You' : 'MoonStomper AI',
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w600,
                                          color: isUser
                                              ? AppColors.gold
                                              : AppColors.jade,
                                        ),
                                      ),
                                      if (!isUser &&
                                          msg.model != null &&
                                          (AuthController
                                                  .instance.user?.isOwner ??
                                              false)) ...[
                                        const SizedBox(width: 8),
                                        Text(
                                          msg.model!,
                                          style: TextStyle(
                                              fontSize: 12,
                                              color: AppColors.textMuted),
                                        ),
                                      ],
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  if (!isUser)
                                    MarkdownViewer(
                                      markdown: msg.text.isNotEmpty
                                          ? Formatters.tidyAssistantText(
                                              msg.text)
                                          : (_isGenerating &&
                                                  idx == _messages.length - 1
                                              ? 'Thinking...'
                                              : ''),
                                    )
                                  else
                                    SelectableText(
                                      msg.text,
                                      style: const TextStyle(
                                          fontSize: 14, height: 1.45),
                                    ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
          ),
          if (_streamError != null)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              padding: AppSpacing.h12v8,
              decoration: BoxDecoration(
                color: AppColors.card,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: AppColors.border),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      _streamError!,
                      style: TextStyle(fontSize: 14, color: AppColors.text),
                    ),
                  ),
                  const SizedBox(width: 8),
                  AppButton(
                    label: 'Retry',
                    onPressed: () {
                      if (_promptController.text.trim().isEmpty &&
                          _lastPrompt.isNotEmpty) {
                        _promptController.text = _lastPrompt;
                      }
                      _sendPrompt();
                    },
                  ),
                ],
              ),
            ),
          Container(
            margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: AppColors.discordInput,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: AppColors.border),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    controller: _promptController,
                    maxLines: 6,
                    minLines: 1,
                    keyboardType: TextInputType.multiline,
                    textInputAction: TextInputAction.newline,
                    style: TextStyle(
                        fontSize: 14, color: AppColors.discordTextActive),
                    decoration: InputDecoration(
                      hintText: 'Ask MoonStomper about Where Winds Meet...',
                      hintStyle: TextStyle(
                          fontSize: 14, color: AppColors.discordTextMuted),
                      isDense: true,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      contentPadding: EdgeInsets.symmetric(vertical: 10),
                    ),
                    onSubmitted: (_) => _sendPrompt(),
                  ),
                ),
                IconButton(
                  style: IconButton.styleFrom(
                    backgroundColor: AppColors.gold,
                    foregroundColor: AppColors.canvas,
                  ),
                  tooltip: _isGenerating ? 'Stop' : 'Send',
                  icon: _isGenerating
                      ? const Icon(Icons.stop, size: 20)
                      : const Icon(Icons.arrow_upward, size: 20),
                  onPressed: _isGenerating ? _cancelStream : _sendPrompt,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PromptChip extends StatelessWidget {
  final String text;
  final ValueChanged<String> onTap;

  const _PromptChip({required this.text, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return ActionChip(
      label: Text(text, style: AppTypography.caption12),
      backgroundColor: AppColors.cardHover,
      side: BorderSide(color: AppColors.border),
      onPressed: () => onTap(text),
    );
  }
}
