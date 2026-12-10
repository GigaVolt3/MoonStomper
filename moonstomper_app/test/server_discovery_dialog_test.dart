import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/guilds/server_discovery_dialog.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('discovery dialog renders member/pending/closed/open/approved states',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async {
        if (request.url.path.contains('/api/servers/discover')) {
          return http.Response(
            jsonEncode(<String, dynamic>{
              'success': true,
              'servers': <Map<String, dynamic>>[
                <String, dynamic>{
                  'id': 'g1',
                  'name': 'Member Guild',
                  'memberCount': 10,
                  'joiningPolicy': <String, dynamic>{'policy': 'request_to_join'},
                  'userStatus': 'member',
                  'requestId': null,
                },
                <String, dynamic>{
                  'id': 'g2',
                  'name': 'Pending Guild',
                  'memberCount': 20,
                  'joiningPolicy': <String, dynamic>{'policy': 'request_to_join'},
                  'userStatus': 'pending',
                  'requestId': 'r1',
                },
                <String, dynamic>{
                  'id': 'g3',
                  'name': 'Closed Guild',
                  'memberCount': 30,
                  'joiningPolicy': <String, dynamic>{'policy': 'disable_joining'},
                  'userStatus': 'none',
                },
                // Legacy shape: joiningPolicy as a bare string, no userStatus.
                <String, dynamic>{
                  'id': 'g4',
                  'name': 'Open Guild',
                  'memberCount': 40,
                  'joiningPolicy': 'allow_automatically',
                },
                <String, dynamic>{
                  'id': 'g5',
                  'name': 'Approved Guild',
                  'memberCount': 50,
                  'joiningPolicy': <String, dynamic>{'policy': 'request_to_join'},
                  'userStatus': 'approved',
                  'myRequest': <String, dynamic>{
                    'id': 'r5',
                    'status': 'approved',
                    'inviteUrl': 'https://discord.gg/xyz',
                  },
                },
              ],
            }),
            200,
            headers: const <String, String>{'content-type': 'application/json'},
          );
        }
        return http.Response('{}', 200,
            headers: const <String, String>{'content-type': 'application/json'});
      },
    ));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: ElevatedButton(
                onPressed: () => ServerDiscoveryDialog.show(context),
                child: const Text('Open Discovery'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open Discovery'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Member Guild'), findsOneWidget);
    expect(find.text('Joined'), findsOneWidget);

    expect(find.text('Pending Guild'), findsOneWidget);
    expect(find.text('Cancel Request'), findsOneWidget);

    expect(find.text('Closed Guild'), findsOneWidget);
    expect(find.text('Closed'), findsOneWidget);

    expect(find.text('Open Guild'), findsOneWidget);
    expect(find.text('Join Server'), findsOneWidget);

    expect(find.text('Approved Guild'), findsOneWidget);
    expect(find.text('Open Invite'), findsOneWidget);
  });
}
