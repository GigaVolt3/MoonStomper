import _discordPkg from 'discord.js';
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;

/**
 * Creates a health/progress bar of fixed length.
 */
export function getProgressBar(current, max, length = 20) {
  if (max <= 0) return '░'.repeat(length);
  const pct = Math.max(0, Math.min(1, current / max));
  const fillCount = Math.round(pct * length);
  const emptyCount = length - fillCount;
  return '█'.repeat(fillCount) + '░'.repeat(emptyCount);
}

/**
 * Formats the two-column participant raid frames.
 */
export function formatRaidFrame(raid) {
  const N = raid.participants.length;
  const teamSize = raid.teamSize;
  const half = Math.ceil(N / 2);

  const colALines = [];
  const colBLines = [];

  // Column A: indices 0 to half-1
  for (let i = 0; i < half; i++) {
    const p = raid.participants[i];
    const pct = Math.max(0, Math.min(1, p.hp / p.maxHp));
    const blocks = Math.round(pct * 10);
    const bar = '█'.repeat(blocks) + '░'.repeat(10 - blocks);
    const crit = p.hp <= p.maxHp * 0.3 ? ' ⚠️' : '';
    const statusLabel = p.status === 'ko' ? '💀 KO' : `[${bar}]`;
    colALines.push(`${i + 1}. ${p.username} (Lv. ${p.level}) ${statusLabel}${crit}`);
  }

  // Column B: indices half to N-1
  for (let i = half; i < N; i++) {
    const p = raid.participants[i];
    const pct = Math.max(0, Math.min(1, p.hp / p.maxHp));
    const blocks = Math.round(pct * 10);
    const bar = '█'.repeat(blocks) + '░'.repeat(10 - blocks);
    const crit = p.hp <= p.maxHp * 0.3 ? ' ⚠️' : '';
    const statusLabel = p.status === 'ko' ? '💀 KO' : `[${bar}]`;
    colBLines.push(`${i + 1}. ${p.username} (Lv. ${p.level}) ${statusLabel}${crit}`);
  }

  // Add Lobby Status if party not full
  if (N < teamSize) {
    if (N === teamSize - 1) {
      colBLines.push(`Lobby Status: [${teamSize} Slot Open]`);
    } else {
      colBLines.push(`Lobby Status: [${N + 1}-${teamSize} Slots Open]`);
    }
  }

  // Merge columns side by side using monospace alignment
  const maxLines = Math.max(colALines.length, colBLines.length);
  const colAWidth = 36;
  const mergedLines = [];

  for (let i = 0; i < maxLines; i++) {
    const lineA = colALines[i] || '';
    const lineB = colBLines[i] || '';
    mergedLines.push(lineA.padEnd(colAWidth, ' ') + lineB);
  }

  return mergedLines.join('\n');
}

/**
 * Compiles the 3-line Action Ticker log.
 */
export function formatActionTicker(raid) {
  const logs = raid.logQueue.slice(-3);
  while (logs.length < 3) {
    logs.unshift(''); // pad top with empty lines to keep height stable
  }
  return logs.map(line => line ? `> ${line}` : '>').join('\n');
}

/**
 * Builds the Embed and Action Components for the current Raid State.
 */
export function renderRaidMessage(raid) {
  const embed = new EmbedBuilder();
  const rows = [];

  if (raid.state === 'lobby') {
    // ── LOBBY VIEW ──
    const energyCost = 60 * raid.multiplier;
    const participantsList = raid.participants.map((p, idx) => `• **${p.username}** (Lv. ${p.level})`).join('\n');
    const invitedList = raid.invitedUserIds.length > 0
      ? raid.invitedUserIds.map(uid => `<@${uid}>`).join(', ')
      : 'None (Open Lobby)';

    embed
      .setColor(0xf39c12) // Amber
      .setTitle(`⚔️ Co-Op Raid Lobby: ${raid.bossName}`)
      .setDescription(
        `Prepare yourself for the encounter! Coordinate your party size and launch the raid instance.\n\n` +
        `• **Boss Bracket**: Lv. ${raid.bossLevel} Bracket\n` +
        `• **Host**: <@${raid.hostId}>\n` +
        `• **Team Limit**: ${raid.teamSize} Players Max\n` +
        `• **Reward Multiplier**: **${raid.multiplier}x** (Loot Claim Cost: **${energyCost} Energy**)\n` +
        `• **Targeted Invites**: ${invitedList}\n\n` +
        `### 👥 Party Members (${raid.participants.length}/${raid.teamSize})\n${participantsList}`
      )
      .setImage(raid.banner)
      .setFooter({ text: `ID: ${raid.id} | Base Boss Level adjusts to lowest party member.` })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`game_raid_join_${raid.id}`)
        .setLabel('⚔️ Join Party')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`game_raid_leave_${raid.id}`)
        .setLabel('🏃 Leave')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`game_raid_start_${raid.id}`)
        .setLabel('🚀 Launch Fight')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`game_raid_cancel_${raid.id}`)
        .setLabel('❌ Dissolve')
        .setStyle(ButtonStyle.Danger)
    );
    rows.push(row);

  } else if (raid.state === 'combat') {
    // ── COMBAT VIEW ──
    const hpPct = Math.round((raid.bossHp / raid.bossMaxHp) * 100);
    const bossBar = getProgressBar(raid.bossHp, raid.bossMaxHp, 15);
    
    // Determine Threat Level based on Boss Stance and HP
    let threat = 'Medium';
    if (raid.bossStance !== 'normal') {
      threat = 'CRITICAL';
    } else if (hpPct <= 30) {
      threat = 'High';
    } else if (hpPct > 70) {
      threat = 'Low';
    }

    const bossStatus = `BOSS: ${raid.bossName} [${bossBar}] ${hpPct}% | Threat: ${threat}`;
    const raidFrame = formatRaidFrame(raid);
    const actionTicker = formatActionTicker(raid);

    embed
      .setColor(0xc0392b) // Crimson Red
      .setTitle(`⚔️ Raid Encounter: ${raid.bossName} (Lv. ${raid.bossLevel})`)
      .setImage(raid.banner)
      .setDescription(
        `**${bossStatus}**\n\n` +
        `\`\`\`\n` +
        `Party Units (Column A):          Party Units (Column B):\n` +
        `----------------------------------------------------------------------\n` +
        `${raidFrame}\n` +
        `\`\`\`\n` +
        `### 📜 Battle Log Ticker\n${actionTicker}`
      )
      .setFooter({ text: `Turn ${raid.turnCount} | Click matching combat mechanics! Only active party members can click.` });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`game_raid_strike_${raid.id}`)
        .setLabel('⚔️ Strike')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`game_raid_shield_${raid.id}`)
        .setLabel('🛡️ Shield')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`game_raid_evade_${raid.id}`)
        .setLabel('🏃 Evade')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`game_raid_parry_${raid.id}`)
        .setLabel('☯️ Parry')
        .setStyle(ButtonStyle.Success)
    );
    rows.push(row);

  } else if (raid.state === 'victory') {
    // ── VICTORY VIEW ──
    const claims = raid.claims || [];
    const claimLogs = raid.claimLogs || [];
    const energyCost = 60 * raid.multiplier;

    let claimsStr = claimLogs.length > 0 
      ? claimLogs.join('\n') 
      : '*No loot claimed yet.*';

    embed
      .setColor(0x2ecc71) // Emerald Green
      .setTitle(`🏆 RAID DEFEATED: ${raid.bossName}`)
      .setImage(raid.banner)
      .setDescription(
        `The threat is neutralized! The boss lies defeated. Grab your share of the legendary spoils.\n\n` +
        `• **Reward Tier**: Lv. ${raid.bossLevel} Bracket\n` +
        `• **Loot Cost**: **${energyCost} Energy** (Loot items scaled by **${raid.multiplier}x**)\n\n` +
        `### 🎁 Loot Claims Ledger:\n${claimsStr}\n\n` +
        `*Click **Claim Loot** below to spend energy and pull gear drops. Click **Leave Raid** when finished.*`
      )
      .setFooter({ text: `Congratulations, cultivators! Raid completed in ${raid.turnCount} turns.` })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`game_raid_claim_${raid.id}`)
        .setLabel(`🎁 Claim Loot (${energyCost} Energy)`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`game_raid_leave_${raid.id}`)
        .setLabel('🏃 Leave Raid')
        .setStyle(ButtonStyle.Danger)
    );
    rows.push(row);

  } else if (raid.state === 'defeat') {
    // ── DEFEAT VIEW ──
    embed
      .setColor(0x7f8c8d) // Grey
      .setTitle(`💀 PARTY WIPED: ${raid.bossName}`)
      .setImage(raid.banner)
      .setDescription(
        `Every member of the party has fallen in combat. ${raid.bossName} stands victorious.\n\n` +
        `Your team level-crunch scaled the boss to Level **${raid.bossLevel}** but the coordination was broken.\n\n` +
        `*No energy was deducted. Train your gear, tune your slots, and challenge again!*`
      )
      .setFooter({ text: `Failed on Turn ${raid.turnCount}.` })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`game_raid_leave_${raid.id}`)
        .setLabel('🏃 Return to Town')
        .setStyle(ButtonStyle.Danger)
    );
    rows.push(row);
  }

  return {
    embeds: [embed],
    components: rows
  };
}
