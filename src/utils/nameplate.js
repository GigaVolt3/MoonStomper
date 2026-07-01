import { INNER_WAYS_DB, validateLoadout } from './innerWays.js';
import { processSVGToPNG } from '../workers/imageWorkerPool.js';

// Embed Color Coding based on the highest Inner Way level
export function getTierColor(innerWays) {
  if (!innerWays) return 0x95a5a6;
  const tiers = Object.values(innerWays)
    .map(i => {
      const match = i?.tier?.match(/(\d+)/);
      return match ? parseInt(match[1]) : 0;
    });
  const maxTier = Math.max(0, ...tiers);

  if (maxTier >= 6) return 0xe74c3c; // Red/Crimson for T6
  if (maxTier === 5) return 0xe67e22; // Orange for T5
  if (maxTier === 4) return 0xf1c40f; // Gold for T4
  if (maxTier === 3) return 0x9b59b6; // Purple for T3
  if (maxTier === 2) return 0x3498db; // Blue for T2
  if (maxTier === 1) return 0x2ecc71; // Green for T1
  return 0x95a5a6;                    // Grey for T0
}

/**
 * Smartly truncates a string on word boundaries, appending ... if truncated.
 */
export function smartTruncate(text, limit) {
  if (!text) return '';
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;

  // Truncate to limit - 3 to accommodate '...'
  const truncated = trimmed.slice(0, limit - 3);
  
  // Find the last space inside the truncated portion to break at word boundary
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > 0) {
    return truncated.slice(0, lastSpace) + '...';
  }
  return truncated + '...';
}

/**
 * Generates the highly stylized native Markdown Nameplate text representation.
 */
export function createNameplateText(profile, username, isRegistered = true, isSelf = false) {
  const displayUsername = smartTruncate(username, 20);

  if (!isRegistered) {
    const lines = [];
    lines.push(`🏯 **WANDERER REGISTER** | \`Unregistered\``);
    lines.push(`👤 **Player**: @${displayUsername}`);
    lines.push('');
    lines.push(`⚠️ **This Wanderer has not registered their nameplate yet.**`);
    lines.push('');
    if (isSelf) {
      lines.push(`*Click any button below to customize your loadout and register your nameplate!*`);
    } else {
      lines.push(`*(They need to run \`/profile\` to register and customize their nameplate)*`);
    }
    return lines.join('\n');
  }

  const lines = [];

  // Sect / Guild rank formatting in header
  const rawSect = profile.sect && profile.sect !== 'None' ? profile.sect : 'Wanderer';
  const displaySect = profile.leave_status?.on_leave
    ? `ON LEAVE (Return: ${profile.leave_status.return_date || 'N/A'})`
    : smartTruncate(rawSect, 30);

  lines.push(`🏯 **WANDERER REGISTER** | \`${displaySect}\``);
  lines.push(`👤 **Player**: @${displayUsername}`);
  if (profile.game_username && profile.game_username.trim()) {
    const displayGameUsername = smartTruncate(profile.game_username, 20);
    lines.push(`🎮 **In-Game Name**: \`${displayGameUsername}\``);
  }

  // Bio / personal quote
  if (profile.bio && profile.bio.trim()) {
    const displayBio = smartTruncate(profile.bio, 80);
    lines.push(`*"${displayBio}"*`);
  }

  // Equipped Loadout
  lines.push(`🔹 **EQUIPPED LOADOUT**`);
  lines.push(`├─ **Primary**: \`${profile.loadout.primary}\``);
  lines.push(`└─ **Secondary**: \`${profile.loadout.secondary}\``);
  lines.push('');

  // Slotted Inner Ways
  lines.push(`☯️ **SLOTTED INNER WAYS (Internal Arts)**`);

  const slots = ['slot_1', 'slot_2', 'slot_3', 'slot_4'];
  const slotSymbols = ['①', '②', '③', '④'];

  slots.forEach((slotKey, index) => {
    const item = profile.inner_ways[slotKey];
    const symbol = slotSymbols[index];

    if (item && item.name && item.name !== 'None') {
      const dbItem = INNER_WAYS_DB[item.name];
      const typeStr = dbItem ? dbItem.type : 'Universal';
      lines.push(`${symbol} \`[${typeStr}]\` **${item.name}** \`(${item.tier || 'T0'})\``);
    } else {
      lines.push(`${symbol} \`[Empty Slot]\` *(Empty)*`);
    }
  });

  // Relationships (Partners & Disciples)
  lines.push('');
  lines.push(`👥 **RELATIONSHIPS**`);

  const partners = profile.partners || [];
  const disciples = profile.disciples || [];

  if (partners.length === 0) {
    lines.push(`├─ **Partner**: *None*`);
  } else if (partners.length === 1) {
    lines.push(`├─ **Partner**: <@${partners[0]}>`);
  } else {
    lines.push(`├─ **Partners**: ${partners.map(id => `<@${id}>`).join(', ')}`);
  }

  if (disciples.length === 0) {
    lines.push(`└─ **Disciples**: *None*`);
  } else {
    lines.push(`└─ **Disciples**: ${disciples.map(id => `<@${id}>`).join(', ')}`);
  }

  // Validations & Warnings
  const warnings = validateLoadout(profile.loadout.primary, profile.loadout.secondary, profile.inner_ways);
  if (warnings.length > 0) {
    lines.push('');
    lines.push(`⚠️ **LOADOUT WARNINGS**`);
    warnings.forEach(warning => {
      lines.push(`- ${warning}`);
    });
  }

  return lines.join('\n');
}

/**
 * Builds the complete Discord Embed configuration for the player nameplate.
 */
export function createNameplateEmbed(
  profile,
  user,
  isRegistered = true,
  isSelf = false,
  isVacationChannel = false,
  sameSectCount = 0
) {
  const nameplateText = createNameplateText(profile, user.username, isRegistered, isSelf);
  const tierColor = getTierColor(profile.inner_ways);

  const embed = {
    color: tierColor,
    title: `🏯 Wanderer Register — ${user.displayName || user.username}`,
    description: nameplateText,
    thumbnail: {
      url: user.displayAvatarURL({ dynamic: true, size: 256 })
    },
    timestamp: new Date().toISOString(),
    footer: {
      text: `MoonStomper • Combat Level Record`
    }
  };

  embed.fields = [
    {
      name: '👤 Wanderer',
      value: `<@${user.id}>`,
      inline: true
    }
  ];

  // Sect member count field (shown when value > 0 and member has a sect)
  if (sameSectCount > 0 && profile.sect && profile.sect !== 'None') {
    embed.fields.push({
      name: '🏰 Sect Members',
      value: `${sameSectCount} active`,
      inline: true
    });
  }

  if (isVacationChannel && profile.vacation) {
    const isPrivate = profile.vacation.is_private;
    const publicReason = isPrivate ? '🔒 Private Reason (Sent to Leader)' : (profile.vacation.reason || 'None');
    embed.fields.push(
      {
        name: '📅 Expected Return',
        value: profile.vacation.duration_raw || profile.leave_status?.return_date || 'Unknown',
        inline: true
      },
      {
        name: '📝 Reason for Leave',
        value: publicReason,
        inline: true
      }
    );
  }

  return embed;
}

/**
 * Dynamically generates a stylized Chinese Wuxia-themed character card/nameplate SVG.
 */
export function renderNameplateSVG(profile, username) {
  const displayUsername = smartTruncate(username, 20);
  const rawSect = profile.sect && profile.sect !== 'None' ? profile.sect : 'Wanderer';
  const displaySect = profile.leave_status?.on_leave
    ? `ON LEAVE (Return: ${profile.leave_status.return_date || 'N/A'})`
    : smartTruncate(rawSect, 30);
  const bioText = profile.bio ? profile.bio.trim() : '';
  const displayBio = smartTruncate(bioText, 80);

  const primary = profile.loadout?.primary || 'Strategic Sword';
  const secondary = profile.loadout?.secondary || 'None';

  // Wrap bio text into multiple lines for SVG rendering safely
  const words = displayBio.split(' ');
  let line1 = '';
  let line2 = '';
  for (const word of words) {
    if ((line1 + ' ' + word).length < 40) {
      line1 = (line1 + ' ' + word).trim();
    } else {
      line2 = (line2 + ' ' + word).trim();
    }
  }

  return `
    <svg width="600" height="300" viewBox="0 0 600 300" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1e1e2e"/>
          <stop offset="50%" stop-color="#252538"/>
          <stop offset="100%" stop-color="#0f0f14"/>
        </linearGradient>
        <linearGradient id="borderGrad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#c0a080"/>
          <stop offset="100%" stop-color="#806040"/>
        </linearGradient>
      </defs>
      
      <!-- Background -->
      <rect x="0" y="0" width="600" height="300" rx="15" fill="url(#bg)"/>
      
      <!-- Borders -->
      <rect x="10" y="10" width="580" height="280" rx="10" fill="none" stroke="url(#borderGrad)" stroke-width="2"/>
      <rect x="15" y="15" width="570" height="270" rx="8" fill="none" stroke="#c0a080" stroke-width="0.5" stroke-dasharray="5,5"/>
      
      <!-- Header -->
      <text x="40" y="55" font-family="sans-serif" font-size="24" font-weight="bold" fill="#e0c0a0">🏯 WANDERER REGISTER</text>
      <text x="560" y="55" font-family="sans-serif" font-size="14" font-weight="bold" fill="#806040" text-anchor="end">${displaySect.toUpperCase()}</text>
      <line x1="40" y1="70" x2="560" y2="70" stroke="#c0a080" stroke-width="1.5"/>
      
      <!-- Profile Details -->
      <text x="40" y="110" font-family="sans-serif" font-size="18" font-weight="bold" fill="#ffffff">👤 Player: @${displayUsername}</text>
      
      <!-- Bio / Personal quote -->
      <text x="40" y="150" font-family="sans-serif" font-size="14" font-style="italic" fill="#a0a0b0">"${line1}"</text>
      ${line2 ? `<text x="40" y="170" font-family="sans-serif" font-size="14" font-style="italic" fill="#a0a0b0">${line2}</text>` : ''}
      
      <!-- Loadout Section -->
      <text x="40" y="215" font-family="sans-serif" font-size="14" font-weight="bold" fill="#e0c0a0">🔹 EQUIPPED LOADOUT</text>
      <text x="50" y="240" font-family="sans-serif" font-size="14" fill="#d0d0d0">├─ Primary: ${primary}</text>
      <text x="50" y="260" font-family="sans-serif" font-size="14" fill="#d0d0d0">└─ Secondary: ${secondary}</text>
    </svg>
  `;
}

/**
 * Converts the generated SVG into a PNG Buffer.
 */
export async function renderNameplatePNG(profile, username) {
  const svg = renderNameplateSVG(profile, username);
  return await processSVGToPNG(svg);
}

/**
 * Layout stress test - renders nameplate with overflowing details to confirm constraints enforce boundary hygiene.
 */
export async function runLayoutStressTest() {
  const testProfile = {
    bio: 'This is an extremely long biography quote that spans way beyond the normal 80 characters limit and is meant to overflow the layout boundaries if not properly truncated by the smartTruncate logic.',
    sect: 'The Ancient Imperial Golden Dragon Cultivation Sect of Kaifeng Outskirts',
    loadout: { primary: 'Dragon-Slaying Divine Sword of Legends', secondary: 'None' }
  };
  const testUsername = 'GrandmasterCultivatorWindsMeet';

  const svg = renderNameplateSVG(testProfile, testUsername);

  // Validate the smart truncation boundaries
  const displayUsername = smartTruncate(testUsername, 20);
  const displaySect = smartTruncate(testProfile.sect, 30);
  const displayBio = smartTruncate(testProfile.bio, 80);

  if (displayUsername.length > 20) throw new Error('Username smart truncation failed');
  if (displaySect.length > 30) throw new Error('Sect smart truncation failed');
  if (displayBio.length > 80) throw new Error('Bio smart truncation failed');

  // Verify PNG rendering compiles and completes without throwing
  const pngBuffer = await processSVGToPNG(svg);

  return {
    success: true,
    displayUsername,
    displaySect,
    displayBio,
    pngBufferLength: pngBuffer.length
  };
}
