import _discordPkg from 'discord.js';
const { REST, Routes  } = _discordPkg;
import dotenv from 'dotenv';



import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const commands = (() => {
  try {
    const manifest = JSON.parse(readFileSync(path.join(__dirname, 'commands', 'manifest.json'), 'utf8'));
    return manifest.map((m) => m.json);
  } catch (err) {
    console.warn('[register-commands] manifest.json unavailable, falling back to eager imports:', err.message);
    return null;
  }
})();

export async function registerCommands(clientId, token, guildId = null, isGuildOnly = false) {

  const rest = new REST({ version: '10', timeout: 15000 }).setToken(token);


  let commandList = commands;
  if (commandList === null) {
    const names = ['profile','vacation','admin','lookup','stats','help','invite','key','status','register','server','playercard','wiki','mystats','memories','event','giveaway','tournament','cluster','set'];
    commandList = (await Promise.all(names.map((n) => import(`./commands/${n}.js`)))).map((m) => m.data.toJSON());
  }

  if (isGuildOnly && guildId) {

    console.log('🧹 Clearing global commands to prevent duplicates...');
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
    console.log('✅ Global commands cleared.');

    console.log(`🔄 Registering ${commandList.length} guild-specific (/) commands for guild ${guildId}...`);
    const data = await rest.put(
      Routes.applicationGuildCommands(clientId, guildId),
      { body: commandList }
    );
    console.log(`✅ Successfully registered ${data.length} guild commands.`);
    for (const cmd of data) {
      console.log(`💬 Guild Command: </${cmd.name}:${cmd.id}>`);
    }
  } else {
    // ── Global registration only ────────────────────────────────────────────
    console.log(`🔄 Registering ${commandList.length} global (/) commands...`);
    const data = await rest.put(
      Routes.applicationCommands(clientId),
      { body: commandList }
    );
    console.log(`✅ Successfully registered ${data.length} global commands.`);



    try {
      console.log('🧹 Clearing guild-specific command overrides to prevent duplicates...');
      const guilds = await rest.get(Routes.userGuilds());
      for (const guild of guilds) {
        try {
          await rest.put(
            Routes.applicationGuildCommands(clientId, guild.id),
            { body: [] }
          );
          console.log(`   ✅ Cleared guild overrides for: ${guild.name}`);
        } catch (guildErr) {
          console.warn(`   ⚠️ Could not clear overrides for ${guild.name}: ${guildErr.message}`);
        }
      }
      console.log('✅ Guild-specific overrides cleared. Only global commands will show.');
    } catch (guildsErr) {
      console.error('⚠️ Failed to clear guild-specific command overrides:', guildsErr.message);
    }
  }
}

const isCLI = process.argv[1] && process.argv[1] === __filename;

if (isCLI) {
  if (!process.env.DISCORD_TOKEN || !process.env.DISCORD_CLIENT_ID) {
    console.error('❌ ERROR: Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environmental variables.');
    process.exit(1);
  }

  const clientId  = process.env.DISCORD_CLIENT_ID;
  const guildId   = process.env.DISCORD_TEST_GUILD_ID;
  const isGuildOnly = process.argv.includes('--guild-only');

  (async () => {
  try {
    await registerCommands(clientId, process.env.DISCORD_TOKEN, guildId, isGuildOnly);
  } catch (error) {
    console.error('❌ Error registering commands:', error);
  } finally {
    process.exit(0);
  }
})();
}
