import _discordPkg from 'discord.js';
const { REST, Routes  } = _discordPkg;
import dotenv from 'dotenv';
import { data as profileData }  from './commands/profile.js';
import { data as vacationData } from './commands/vacation.js';
import { data as adminData }    from './commands/admin.js';
import { data as lookupData }   from './commands/lookup.js';
import { data as statsData }    from './commands/stats.js';
import { data as helpData }     from './commands/help.js';
import { data as inviteData }   from './commands/invite.js';
import { data as keyData }      from './commands/key.js';
import { data as statusData }   from './commands/status.js';
import { data as registerData }    from './commands/register.js';
import { data as serverData }      from './commands/server.js';
import { data as playercardData }  from './commands/playercard.js';
import { data as wikiData }        from './commands/wiki.js';
import { data as myStatsData }     from './commands/mystats.js';
import { data as memoriesData }    from './commands/memories.js';
import { data as eventData }        from './commands/event.js';
import { data as giveawayData }     from './commands/giveaway.js';
import { data as tournamentData }   from './commands/tournament.js';

// Game Commands Imports (Dynamic to avoid crash if game directory is missing)
const gameCommands = [];
try {
  const [
    { data: startData },
    { data: rpgProfileData },
    { data: adventureData },
    { data: huntData },
    { data: exploreData },
    { data: inventoryData },
    { data: equipData },
    { data: craftData },
    { data: sectData },
    { data: skillsData },
    { data: breakthroughData },
    { data: leaderboardData },
    { data: bossData },
    { data: arenaData },
    { data: mapData },
    { data: shopData },
    { data: upgradeData },
    { data: storyData },
    { data: raidData }
  ] = await Promise.all([
    import('./game/commands/start.js'),
    import('./game/commands/profile.js'),
    import('./game/commands/adventure.js'),
    import('./game/commands/hunt.js'),
    import('./game/commands/explore.js'),
    import('./game/commands/inventory.js'),
    import('./game/commands/equip.js'),
    import('./game/commands/craft.js'),
    import('./game/commands/sect.js'),
    import('./game/commands/skills.js'),
    import('./game/commands/breakthrough.js'),
    import('./game/commands/leaderboard.js'),
    import('./game/commands/boss.js'),
    import('./game/commands/arena.js'),
    import('./game/commands/map.js'),
    import('./game/commands/shop.js'),
    import('./game/commands/upgrade.js'),
    import('./game/commands/story.js'),
    import('./game/commands/raid.js')
  ]);

  gameCommands.push(
    startData.toJSON(),
    rpgProfileData.toJSON(),
    adventureData.toJSON(),
    huntData.toJSON(),
    exploreData.toJSON(),
    inventoryData.toJSON(),
    equipData.toJSON(),
    craftData.toJSON(),
    sectData.toJSON(),
    skillsData.toJSON(),
    breakthroughData.toJSON(),
    leaderboardData.toJSON(),
    bossData.toJSON(),
    arenaData.toJSON(),
    mapData.toJSON(),
    shopData.toJSON(),
    upgradeData.toJSON(),
    storyData.toJSON(),
    raidData.toJSON()
  );
  console.log('✅ Loaded optional game commands successfully.');
} catch (e) {
  console.warn('⚠️ [Game Plugin] Game commands skipped (missing optional game plugin directory).');
}

dotenv.config();

const commands = [
  profileData.toJSON(),
  vacationData.toJSON(),
  adminData.toJSON(),
  lookupData.toJSON(),
  statsData.toJSON(),
  helpData.toJSON(),
  inviteData.toJSON(),
  keyData.toJSON(),
  statusData.toJSON(),
  registerData.toJSON(),
  serverData.toJSON(),
  playercardData.toJSON(),
  wikiData.toJSON(),
  myStatsData.toJSON(),
  memoriesData.toJSON(),
  eventData.toJSON(),
  giveawayData.toJSON(),
  tournamentData.toJSON(),
  ...gameCommands
];


import path from 'path';
import { fileURLToPath } from 'url';

export async function registerCommands(clientId, token, guildId = null, isGuildOnly = false) {
  const rest = new REST({ version: '10' }).setToken(token);
  
  if (isGuildOnly && guildId) {
    // ── Guild-only registration (instant, no propagation delay) ────────────
    console.log('🧹 Clearing global commands to prevent duplicates...');
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
    console.log('✅ Global commands cleared.');

    console.log(`🔄 Registering ${commands.length} guild-specific (/) commands for guild ${guildId}...`);
    const data = await rest.put(
      Routes.applicationGuildCommands(clientId, guildId),
      { body: commands }
    );
    console.log(`✅ Successfully registered ${data.length} guild commands.`);
    for (const cmd of data) {
      console.log(`💬 Guild Command: </${cmd.name}:${cmd.id}>`);
    }
  } else {
    // ── Global registration only ────────────────────────────────────────────
    console.log(`🔄 Registering ${commands.length} global (/) commands...`);
    const data = await rest.put(
      Routes.applicationCommands(clientId),
      { body: commands }
    );
    console.log(`✅ Successfully registered ${data.length} global commands.`);

    // Clear guild-specific command overrides so they don't appear twice
    try {
      console.log('🧹 Clearing guild-specific command overrides to prevent duplicates...');
      const guilds = await rest.get(Routes.userGuilds());
      for (const guild of guilds) {
        await rest.put(
          Routes.applicationGuildCommands(clientId, guild.id),
          { body: [] }
        );
        console.log(`   ✅ Cleared guild overrides for: ${guild.name}`);
      }
      console.log('✅ Guild-specific overrides cleared. Only global commands will show.');
    } catch (guildsErr) {
      console.error('⚠️ Failed to clear guild-specific command overrides:', guildsErr.message);
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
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
