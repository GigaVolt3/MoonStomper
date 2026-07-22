/**
 * Centralized constants and configuration validation
 * Single source of truth for all environment variables and constants
 */

// Required environment variables that must be set
export const REQUIRED_ENV_VARS = [
  'DISCORD_TOKEN',
  'BOT_OWNER_ID',
  'JWT_SECRET'
];

// Optional environment variables with defaults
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

/**
 * Validates all required environment variables are set
 * Exits process with code 1 if any are missing
 */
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
  
  // Validate JWT_SECRET strength
  const jwtSecret = process.env.JWT_SECRET;
  if (jwtSecret && jwtSecret.length < 32) {
    console.error('❌ [Security] JWT_SECRET must be at least 32 characters long');
    process.exit(1);
  }
  
  // Validate BOT_OWNER_ID is a valid Discord snowflake
  const ownerId = process.env.BOT_OWNER_ID;
  if (ownerId && !/^\d{17,19}$/.test(ownerId)) {
    console.error('❌ [Security] BOT_OWNER_ID must be a valid Discord snowflake (17-19 digits)');
    process.exit(1);
  }
  
  console.log('✅ [Config] All required environment variables validated');
}

/**
 * Get the bot owner ID - fails fast if not configured
 * @returns {string} The bot owner's Discord user ID
 */
export function getBotOwnerId() {
  const ownerId = process.env.BOT_OWNER_ID;
  if (!ownerId) {
    throw new Error('BOT_OWNER_ID is not configured. Set it in your .env file.');
  }
  return ownerId;
}

/**
 * Get the JWT secret - fails fast if not configured
 * @returns {string} The JWT secret
 */
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured. Set it in your .env file.');
  }
  return secret;
}

/**
 * Get the Discord bot token - fails fast if not configured
 * @returns {string} The Discord bot token
 */
export function getDiscordToken() {
  const token = process.env.DISCORD_TOKEN;
  if (!token || token === 'YOUR_DISCORD_BOT_TOKEN_HERE') {
    throw new Error('DISCORD_TOKEN is not configured. Set it in your .env file.');
  }
  return token;
}

// Export owner ID getter as default for backwards compatibility
export const OWNER_ID = getBotOwnerId();