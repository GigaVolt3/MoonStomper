export const REQUIRED_ENV_VARS = [
  'DISCORD_TOKEN',
  'BOT_OWNER_ID',
  'JWT_SECRET'
];


export const OPTIONAL_ENV_VARS = {
  NODE_ENV: 'production',
  IS_WEB: 'false',
  MOONSTOMPER_DISABLE_AUTO_SYNC: 'false',
  DISCORD_TEST_GUILD_ID: '',
  TURSO_MEMORY_DATABASE_URL: '',
  TURSO_MEMORY_AUTH_TOKEN: '',
  TURSO_GAME_DATABASE_URL: '',
  TURSO_GAME_AUTH_TOKEN: '',
  GROQ_API_KEY: '',
  ENCRYPTION_SECRET: ''
};

/** True for the bot owner, who may use every option. Never throws. */
export function isBotOwner(userId) {
  const ownerId = process.env.BOT_OWNER_ID?.trim();
  return Boolean(ownerId) && String(userId) === ownerId;
}

export function getBotOwnerId() {
  const ownerId = process.env.BOT_OWNER_ID;
  if (!ownerId || !ownerId.trim()) {
    throw new Error('BOT_OWNER_ID is not configured. Set it in your .env file.');
  }
  return ownerId;
}





export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured. Set it in your .env file.');
  }
  return secret;
}





export function getDiscordToken() {
  const token = process.env.DISCORD_TOKEN;
  if (!token || token === 'YOUR_DISCORD_BOT_TOKEN_HERE') {
    throw new Error('DISCORD_TOKEN is not configured. Set it in your .env file.');
  }
  return token;
}
