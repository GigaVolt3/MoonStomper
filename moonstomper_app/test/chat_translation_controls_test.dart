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
          onTranslateToChanged: (String v) => setState(() => _in = v),
          onTranslateOutChanged: (String v) => setState(() => _out = v),
          onAutoTranslateChanged: (bool v) => setState(() => _auto = v),
        ),
      ),
    );
  }
}

void main() {
  testWidgets('text bar shows In/Out language chips and Auto toggle on compact width',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const _Harness());
    await tester.pump();

    expect(find.text('In: English'), findsOneWidget);
    expect(find.text('Out: Off'), findsOneWidget);
    expect(find.text('Auto'), findsOneWidget);
    expect(find.byType(Checkbox), findsOneWidget);

    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);

    await tester.tap(find.text('Out: Off'));
    await tester.pumpAndSettle();
    expect(find.text('Spanish'), findsOneWidget);
    await tester.tap(find.text('Spanish'));
    await tester.pumpAndSettle();
    expect(find.text('Out: Spanish'), findsOneWidget);

    await tester.tap(find.text('In: English'));
    await tester.pumpAndSettle();
    expect(find.text('Off'), findsOneWidget);
    await tester.tap(find.text('Off'));
    await tester.pumpAndSettle();
    expect(find.text('In: Off'), findsOneWidget);
  });
}
