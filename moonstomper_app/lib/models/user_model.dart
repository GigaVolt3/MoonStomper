class UserModel {
  final String userId;
  final String username;
  final String? displayName;
  final String? discordUsername;
  final String? bio;
  final String? discriminator;
  final String avatar;
  final String role;
  final bool isTestUser;
  final bool appAccount;
  final List<String> managedGuilds;

  const UserModel({
    required this.userId,
    required this.username,
    this.displayName,
    this.discordUsername,
    this.bio,
    this.discriminator,
    required this.avatar,
    required this.role,
    this.isTestUser = false,
    this.appAccount = false,
    this.managedGuilds = const <String>[],
  });

  bool get isOwner => role == 'owner';
  bool get isAdmin => role == 'server_admin' || role == 'owner';

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      userId: json['userId']?.toString() ??
          json['discordUserId']?.toString() ??
          json['id']?.toString() ??
          '',
      username: json['username']?.toString() ?? 'Wanderer',
      displayName: json['displayName']?.toString(),
      discordUsername: json['discordUsername']?.toString(),
      bio: json['bio']?.toString(),
      discriminator: json['discriminator']?.toString(),
      avatar: json['avatar']?.toString() ?? '',
      role: json['role']?.toString() ?? 'user',
      isTestUser: json['isTestUser'] == true,
      appAccount: json['appAccount'] == true || json['discordUserId'] != null,
      managedGuilds: (json['managedGuilds'] as List<dynamic>?)
              ?.map((e) => e.toString())
              .toList() ??
          const <String>[],
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'userId': userId,
      'username': username,
      if (displayName != null) 'displayName': displayName,
      if (discordUsername != null) 'discordUsername': discordUsername,
      if (bio != null) 'bio': bio,
      'discriminator': discriminator,
      'avatar': avatar,
      'role': role,
      'isTestUser': isTestUser,
      'appAccount': appAccount,
      'managedGuilds': managedGuilds,
    };
  }
}
