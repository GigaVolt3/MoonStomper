class UserModel {
  final String userId;
  final String username;
  final String? discriminator;
  final String avatar;
  final String role;
  final bool isTestUser;
  final List<String> managedGuilds;

  const UserModel({
    required this.userId,
    required this.username,
    this.discriminator,
    required this.avatar,
    required this.role,
    this.isTestUser = false,
    this.managedGuilds = const <String>[],
  });

  bool get isOwner => role == 'owner';
  bool get isAdmin => role == 'server_admin' || role == 'owner';

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      userId: json['userId']?.toString() ?? json['id']?.toString() ?? '',
      username: json['username']?.toString() ?? 'Wanderer',
      discriminator: json['discriminator']?.toString(),
      avatar: json['avatar']?.toString() ?? '',
      role: json['role']?.toString() ?? 'user',
      isTestUser: json['isTestUser'] == true,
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
      'discriminator': discriminator,
      'avatar': avatar,
      'role': role,
      'isTestUser': isTestUser,
      'managedGuilds': managedGuilds,
    };
  }
}
