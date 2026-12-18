import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/chat/chat_message_widgets.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';

class _Harness extends StatefulWidget {
  const _Harness();

  @override
  State<_Harness> createState() => _HarnessState();
}

class _HarnessState extends State<_Harness> {
  final TextEditingController _msg = TextEditingController();
  final ScrollController _scroll = ScrollController();
  String _in = 'en';
  String _out = '';
  bool _auto = false;
  String? lastTranslateTo;
  String? lastTranslateOut;
  bool? lastAutoTranslate;

  @override
  void dispose() {
    _msg.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: Scaffold(
        body: ChatTextStage(
          channel: null,
          guild: null,
          currentUserId: 'me',
          username: 'me',
          isOwner: false,
          isLoading: false,
          isSending: false,
          messages: const <ChatMessageModel>[],
          translations: const <String, String>{},
          translatingIds: const <String>{},
          highlightedMessageId: null,
          replyingTo: null,
          translateTo: _in,
          translateOut: _out,
          autoTranslate: _auto,
          translateLangs: const <String, String>{
            'en': 'English',
            'es': 'Spanish',
          },
          scrollController: _scroll,
          msgController: _msg,
          onRefresh: () {},
          onDeleteMessage: (_) {},
          onReplyMessage: (_) {},
          onCancelReply: () {},
          onTranslateMessage: (_) async {},
          onEditMessage: (_) async {},
          onJumpToMessage: (_) {},
          onSendMessage: () {},
          onShowMentionPicker: () {},
          onTranslateToChanged: (String v) {
            lastTranslateTo = v;
            setState(() => _in = v);
          },
          onTranslateOutChanged: (String v) {
            lastTranslateOut = v;
            setState(() => _out = v);
          },
          onAutoTranslateChanged: (bool v) {
            lastAutoTranslate = v;
            setState(() => _auto = v);
          },
        ),
      ),
    );
  }
}

void main() {
  testWidgets('chat settings popup holds translation controls',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const _Harness());
    await tester.pump();
    final _HarnessState state = tester.state(find.byType(_Harness));

    expect(find.text('In: English'), findsNothing);
    expect(find.text('Auto'), findsNothing);

    await tester.tap(find.byTooltip('Channel settings'));
    await tester.pumpAndSettle();

    expect(find.text('Notify level'), findsNothing);
    expect(find.text('Translate to'), findsOneWidget);
    expect(find.text('English'), findsOneWidget);
    expect(find.text('Auto-translate incoming'), findsOneWidget);

    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    expect(state.lastAutoTranslate, isTrue);

    await tester.tap(find.text('English'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spanish').last);
    await tester.pumpAndSettle();
    expect(find.text('Spanish'), findsWidgets);
    expect(state.lastTranslateTo, 'es');

    await tester.ensureVisible(find.text('Off'));
    await tester.tap(find.text('Off'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spanish').last);
    await tester.pumpAndSettle();
    expect(state.lastTranslateOut, 'es');
  });
}
