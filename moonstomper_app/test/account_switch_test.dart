import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/router/app_router.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';
import 'package:moonstomper_app/features/messages/messages_models.dart';
import 'package:moonstomper_app/main.dart' as app;
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';

UserModel _user(String id) =>
    UserModel(userId: id, username: id, avatar: '', role: 'member');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final AuthController auth = AuthController.instance;
  final GuildController guilds = GuildController.instance;
  final MessagesController messages = MessagesController.instance;

  void fill() {
    guilds.setGuildsForTesting(
        const <GuildModel>[GuildModel(id: 'g1', name: 'First guild')]);
    messages.conversations
        .add(const ConversationItem(id: 'c1', type: 'dm', title: 'Private'));
  }

  setUpAll(() {
    ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request _) async => http.Response('{}', 200)));
    auth.setUserForTesting(_user('a'));
    app.listenForAccountChanges();
  });

  test('switching account clears servers and private messages', () {
    auth.setUserForTesting(_user('a'));
    fill();
    auth.setUserForTesting(_user('b'));
    expect(guilds.guilds, isEmpty);
    expect(guilds.hasLoaded, isFalse);
    expect(messages.conversations, isEmpty);
  });

  test('a new role gives pages a new key', () {
    UserModel as(String role, [List<String> guilds = const <String>[]]) =>
        UserModel(
            userId: 'a',
            username: 'a',
            avatar: '',
            role: role,
            managedGuilds: guilds);
    final String member = AppRouter.accountViewKey(as('user'));
    expect(AppRouter.accountViewKey(as('server_admin')), isNot(member));
    expect(AppRouter.accountViewKey(as('user', <String>['g1'])), isNot(member));
    expect(AppRouter.accountViewKey(as('user')), member);
  });

  test('signing out clears servers and private messages', () {
    auth.setUserForTesting(_user('a'));
    fill();
    auth.setUserForTesting(null);
    expect(guilds.guilds, isEmpty);
    expect(messages.conversations, isEmpty);
  });

  test('refreshing the same account keeps them', () {
    auth.setUserForTesting(_user('a'));
    fill();
    auth.setUserForTesting(_user('a'));
    expect(guilds.guilds, hasLength(1));
    expect(messages.conversations, hasLength(1));
  });

  test('a server list that arrives after the switch is ignored', () async {
    auth.setUserForTesting(_user('a'));
    final Completer<http.Response> reply = Completer<http.Response>();
    ApiClient.instance
        .useHttpClientForTesting(MockClient((http.Request _) => reply.future));
    guilds.reset();
    final Future<void> load = guilds.fetchGuilds();
    auth.setUserForTesting(_user('b'));
    reply.complete(http.Response(
        jsonEncode(<Map<String, String>>[
          <String, String>{'id': 'g1', 'name': 'First guild'}
        ]),
        200,
        headers: <String, String>{'content-type': 'application/json'}));
    await load;
    expect(guilds.guilds, isEmpty);
  });
}
