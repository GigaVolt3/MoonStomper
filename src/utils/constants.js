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





export function validateEnv() {
  const missing = [];

  for (const varName of REQUIRED_ENV_VARS) {
    const value = process.env[varName];
    if (!value || value === `YOUR_${varName}_HERE` || value === 'YOUR_DISCORD_BOT_TOKEN_HERE') {
      missing.push(varName);
    }
  }

  if (missing.length > 0) {
    console.error('❌ [Config] Missing required environment variables:');
    for (const v of missing) {
      console.error(`   - ${v}`);
    }
    console.error('\nPlease configure your .env file. See .env.example for reference.');
    process.exit(1);
  }


  const jwtSecret = process.env.JWT_SECRET;
  if (jwtSecret && jwtSecret.length < 32) {
    console.error('❌ [Security] JWT_SECRET must be at least 32 characters long');
    process.exit(1);
  }


  const ownerId = process.env.BOT_OWNER_ID;
  if (ownerId && !/^\d{17,19}$/.test(ownerId)) {
    console.error('❌ [Security] BOT_OWNER_ID must be a valid Discord snowflake (17-19 digits)');
    process.exit(1);
  }

  console.log('✅ [Config] All required environment variables validated');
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


// The eager `export const OWNER_ID = getBotOwnerId()` that used to live here
// threw at module-eval whenever BOT_OWNER_ID was unset, making any import of
// this file a landmine for tests and lazy loaders. Call getBotOwnerId()
// lazily at the point of use instead.