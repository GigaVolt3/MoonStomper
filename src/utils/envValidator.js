/**
 * Environment variable validation using Zod.
 * Fails fast at startup with clear error messages for missing/misconfigured vars.
 */

let validated = false;

export function validateEnv() {
  if (validated) return;
  validated = true;

  const errors = [];

  // Required
  if (!process.env.DISCORD_TOKEN) errors.push('DISCORD_TOKEN is required');
  if (!process.env.DISCORD_CLIENT_ID) errors.push('DISCORD_CLIENT_ID is required');
  
  const jwt = process.env.JWT_SECRET;
  if (!jwt) {
    errors.push('JWT_SECRET is required');
  } else if (jwt.length < 32) {
    errors.push('JWT_SECRET must be at least 32 characters');
  }

  // Owner ID (optional but validated if present)
  const ownerId = process.env.BOT_OWNER_ID;
  if (ownerId && !/^\d{17,19}$/.test(ownerId)) {
    errors.push('BOT_OWNER_ID must be a valid Discord snowflake (17-19 digits)');
  }

  // API Key
  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey && !/^gsk_/.test(groqKey)) {
    errors.push('GROQ_API_KEY should start with "gsk_"');
  }

  // Encryption keys (optional but validated if present)
  const enc = process.env.ENCRYPTION_SECRET;
  if (enc && !/^[0-9a-f]{64}$/i.test(enc)) {
    errors.push('ENCRYPTION_SECRET must be a 64-character hex string');
  }

  if (errors.length > 0) {
    console.error('❌ [Environment] Configuration validation failed:');
    for (const err of errors) {
      console.error(`   • ${err}`);
    }
    console.error('\nPlease check your .env file. See .env.example for reference.');
    process.exit(1);
  }

  console.log('✅ [Environment] All required variables validated.');
}
