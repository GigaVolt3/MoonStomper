import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/widgets/owned_controllers.dart';

void main() {
  testWidgets('a dialog can close while its text field is still on screen',
      (WidgetTester tester) async {
    late TextEditingController controller;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (BuildContext context) => TextButton(
          onPressed: () {
            controller = TextEditingController();
            showDialog<void>(
              context: context,
              builder: (_) => OwnedControllers(
                controllers: <TextEditingController>[controller],
                child: AlertDialog(content: TextField(controller: controller)),
              ),
            );
          },
          child: const Text('Open'),
        ),
      ),
    ));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Raid team');

    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await tester.pump();
    // Still fading out: the field and its text must keep working.
    controller.text = 'Raid team 2';
    await tester.pump(const Duration(milliseconds: 40));
    expect(find.byType(TextField), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
    // Gone for real, so the controller is released.
    expect(() => controller.addListener(() {}), throwsFlutterError);
  });
}
