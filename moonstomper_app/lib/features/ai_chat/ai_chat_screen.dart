import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/responsive.dart';
import '../../widgets/app_badge.dart';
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
  http.Client? _streamClient;

  @override
  void initState() {
    super.initState();
    _loadHistory();
  }

  @override
  void dispose() {
    _streamClient?.close();
    _promptController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadHistory() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.userChatHistory);
      final dynamic rows = res == null ? null : (res['history'] ?? res['messages']);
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
    } catch (_) {}
  }

  Future<void> _sendPrompt() async {
    final String prompt = _promptController.text.trim();
    if (prompt.isEmpty || _isGenerating) return;

    _promptController.clear();
    setState(() {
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

      response.stream
          .transform(const Utf8Decoder(allowMalformed: true))
          .transform(const LineSplitter())
          .listen(
        (line) {
          if (!mounted) return;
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
          if (mounted) setState(() => _isGenerating = false);
        },
        onError: (e) {
          if (mounted) {
            setState(() {
              _isGenerating = false;
              if (_messages.isNotEmpty && _messages.last.text.isEmpty) {
                _messages[_messages.length - 1] = AiChatMessage(
                  role: 'assistant',
                  text: 'Could not reach the AI service. Try again.',
                );
              }
            });
          }
        },
        cancelOnError: true,
      );
    } catch (e) {
      if (mounted) {
        setState(() {
          _isGenerating = false;
          _messages[_messages.length - 1] = AiChatMessage(
            role: 'assistant',
            text: 'Connection failed. Try again.',
          );
        });
      }
    }
  }

  Future<void> _clearChat() async {
    try {
      await ApiClient.instance.post(ApiEndpoints.userChatClear);
      if (mounted) setState(() => _messages.clear());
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
    return Column(
      children: [

        Container(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
          decoration: BoxDecoration(
            color: AppColors.darkSurface,
            border: Border(
              bottom: BorderSide(
                color: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.darkBorder
                    : AppColors.lightBorder,
              ),
            ),
          ),
          child: Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              const Icon(Icons.psychology, color: AppColors.gold, size: 20),
              ConstrainedBox(
                constraints: BoxConstraints(
                    maxWidth: Responsive.isCompact(context) ? 150 : 320),
                child: const Text(
                  'MoonStomper AI Engine',
                  style: AppTypography.label13SemiBold,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (!Responsive.isCompact(context))
                AppBadge(
                  label: _currentModel ?? 'llama-3.1-8b-instant',
                  variant: AppBadgeVariant.gold,
                ),
              TextButton.icon(
                icon: const Icon(Icons.delete_outline,
                    size: 16, color: AppColors.crimson),
                label: const Text('Clear Chat',
                    style: AppTypography.caption12Crimson),
                onPressed: _clearChat,
              ),
            ],
          ),
        ),


        Expanded(
          child: _messages.isEmpty
              ? Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 480),
                    child: SingleChildScrollView(
                      child: Padding(
                        padding: AppSpacing.all24,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              padding: AppSpacing.all20,
                              decoration: const BoxDecoration(
                                color: AppColors.goldGlow,
                                shape: BoxShape.circle,
                              ),
                              child: const Icon(Icons.smart_toy,
                                  size: 48, color: AppColors.gold),
                            ),
                            const SizedBox(height: 16),
                            const Text(
                              'Where Winds Meet Knowledge Engine',
                              style: AppTypography.heading18Bold,
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 8),
                            const Text(
                              'Ask questions about martial arts inner ways, weapon combos, raid mechanics, and Jianghu lore.',
                              textAlign: TextAlign.center,
                              style: AppTypography.body13SecondaryHeight,
                            ),
                            const SizedBox(height: 20),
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
                                  text: 'How does Inner Ways synergy work?',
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
                  padding: AppSpacing.all20,
                  itemCount: _messages.length,
                  itemBuilder: (context, idx) {
                    final AiChatMessage msg = _messages[idx];
                    final bool isUser = msg.role == 'user';

                    return Align(
                      alignment:
                          isUser ? Alignment.centerRight : Alignment.centerLeft,
                      child: Container(
                        margin: AppSpacing.v6,
                        constraints: const BoxConstraints(maxWidth: 680),
                        padding: AppSpacing.all14,
                        decoration: BoxDecoration(
                          color: isUser
                              ? AppColors.darkCardHover
                              : AppColors.darkSurface,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: isUser
                                ? AppColors.gold.withValues(alpha: 0.4)
                                : AppColors.darkBorder,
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
                                  color:
                                      isUser ? AppColors.gold : AppColors.jade,
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  isUser ? 'You' : 'MoonStomper AI',
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: isUser
                                        ? AppColors.gold
                                        : AppColors.jade,
                                  ),
                                ),
                                if (!isUser && msg.model != null) ...[
                                  const SizedBox(width: 8),
                                  Text(
                                    msg.model!,
                                    style: const TextStyle(
                                        fontSize: 10,
                                        color: AppColors.textMutedDark),
                                  ),
                                ],
                              ],
                            ),
                            const SizedBox(height: 6),
                            if (!isUser)
                              MarkdownViewer(
                                markdown: msg.text.isNotEmpty
                                    ? msg.text
                                    : (_isGenerating &&
                                            idx == _messages.length - 1
                                        ? 'Thinking...'
                                        : ''),
                              )
                            else
                              SelectableText(
                                msg.text,
                                style:
                                    const TextStyle(fontSize: 14, height: 1.45),
                              ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),


        Container(
          padding: AppSpacing.all14,
          decoration: BoxDecoration(
            color: AppColors.darkSurface,
            border: Border(
              top: BorderSide(
                color: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.darkBorder
                    : AppColors.lightBorder,
              ),
            ),
          ),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _promptController,
                  maxLines: 3,
                  minLines: 1,
                  decoration: const InputDecoration(
                    hintText: 'Ask MoonStomper about Where Winds Meet...',
                    isDense: true,
                    contentPadding:
                        AppSpacing.h16v12,
                  ),
                  onSubmitted: (_) => _sendPrompt(),
                ),
              ),
              const SizedBox(width: 10),
              IconButton.filled(
                style: IconButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: Colors.black,
                ),
                icon: _isGenerating
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Colors.black),
                      )
                    : const Icon(Icons.arrow_upward),
                onPressed: _sendPrompt,
              ),
            ],
          ),
        ),
      ],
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
      backgroundColor: AppColors.darkCardHover,
      side: const BorderSide(color: AppColors.darkBorder),
      onPressed: () => onTap(text),
    );
  }
}
