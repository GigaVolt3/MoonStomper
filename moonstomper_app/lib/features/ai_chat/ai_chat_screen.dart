import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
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
    final bool wide = MediaQuery.sizeOf(context).width >= 720;
    return Container(
      color: AppColors.darkSurface,
      child: Column(
        children: [
        Container(
          height: 48,
          padding: AppSpacing.h12,
          decoration: const BoxDecoration(
            color: AppColors.darkSurface,
            border: Border(
              bottom: BorderSide(color: AppColors.darkBorder),
            ),
          ),
          child: Row(
            children: [
              const Icon(Icons.psychology, color: AppColors.gold, size: 18),
              const SizedBox(width: 8),
              const Flexible(
                child: Text(
                  'AI Chat',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: AppColors.discordTextActive,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (wide) ...[
                const SizedBox(width: 8),
                AppBadge(
                  label: _currentModel ?? 'llama-3.1-8b-instant',
                  variant: AppBadgeVariant.gold,
                ),
              ],
              const Spacer(),
              IconButton(
                icon: const Icon(Icons.delete_outline,
                    size: 18, color: AppColors.crimson),
                tooltip: 'Clear Chat',
                splashRadius: 16,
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
                        padding: AppSpacing.all20,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              padding: AppSpacing.all16,
                              decoration: const BoxDecoration(
                                color: AppColors.darkCard,
                                shape: BoxShape.circle,
                              ),
                              child: const Icon(Icons.smart_toy,
                                  size: 36, color: AppColors.gold),
                            ),
                            const SizedBox(height: 12),
                            const Text(
                              'Ask MoonStomper',
                              style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w700,
                                color: AppColors.discordTextActive,
                              ),
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 6),
                            const Text(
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
                  padding: AppSpacing.h12v8,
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
                        padding: AppSpacing.all12,
                        decoration: BoxDecoration(
                          color: isUser
                              ? AppColors.darkCardHover
                              : AppColors.darkCard,
                          borderRadius: BorderRadius.circular(10),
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
          margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(
            color: AppColors.discordInput,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.darkBorder),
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
                  style: const TextStyle(
                      fontSize: 14, color: AppColors.discordTextActive),
                  decoration: const InputDecoration(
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
                  foregroundColor: AppColors.darkCanvas,
                ),
                icon: _isGenerating
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: AppColors.darkCanvas),
                      )
                    : const Icon(Icons.arrow_upward, size: 20),
                onPressed: _sendPrompt,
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
      backgroundColor: AppColors.darkCardHover,
      side: const BorderSide(color: AppColors.darkBorder),
      onPressed: () => onTap(text),
    );
  }
}
