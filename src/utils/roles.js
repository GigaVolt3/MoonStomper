import { WEAPONS_LIST, WEAPON_PATHS } from './innerWays.js';

// All manageable role names (weapons + martial paths)
const MANAGED_ROLES = [
  ...WEAPONS_LIST,
  ...new Set(Object.values(WEAPON_PATHS))
];

/**
 * Synchronizes a member's Discord roles to match their active weapons loadout.
 * Creates the roles if they do not exist.
 */
export async function syncMemberRoles(member, primary, secondary, externalRolesCache = null) {
  if (!member || !member.guild) return;

  const guild = member.guild;

  // Verify bot has permission to manage roles
  if (!guild.members.me?.permissions.has('ManageRoles')) {
    console.warn(`⚠️ Role Sync Skipped: Bot lacks 'ManageRoles' permission in server '${guild.name}' (${guild.id}).`);
    return;
  }

  const expectedRoles = [];

  if (primary && primary !== 'None') {
    expectedRoles.push(primary);
    const pPath = WEAPON_PATHS[primary];
    if (pPath && !expectedRoles.includes(pPath)) {
      expectedRoles.push(pPath);
    }
  }

  if (secondary && secondary !== 'None') {
    expectedRoles.push(secondary);
    const sPath = WEAPON_PATHS[secondary];
    if (sPath && !expectedRoles.includes(sPath)) {
      expectedRoles.push(sPath);
    }
  }

  try {
    // Resolve role database using the pre-fetched cache or client's local memory cache
    const rolesCache = externalRolesCache || guild.roles.cache;

    // 1. Ensure all expected roles exist, create if missing
    const roleObjects = {};
    for (const roleName of expectedRoles) {
      let role = rolesCache.find(r => r.name === roleName);
      if (!role) {
        try {
          role = await guild.roles.create({
            name: roleName,
            reason: 'MoonStomper auto-created weapon/path role',
            permissions: [],
            hoist: false,
            mentionable: false
          });
          console.log(`✅ Created role '${roleName}' in guild '${guild.name}'`);
          // Add to rolesCache so subsequent members in sync loop reuse it
          if (rolesCache && typeof rolesCache.set === 'function') {
            rolesCache.set(role.id, role);
          }
        } catch (err) {
          console.error(`❌ Failed to create role '${roleName}':`, err);
          continue;
        }
      }
      roleObjects[roleName] = role;
    }

    // 2. Align member roles
    const rolesToAdd = [];
    const rolesToRemove = [];

    // Find managed roles to add or remove
    for (const roleName of MANAGED_ROLES) {
      const role = rolesCache.find(r => r.name === roleName) || roleObjects[roleName];
      if (!role) continue;

      const hasRole = member.roles.cache.has(role.id);
      const shouldHave = expectedRoles.includes(roleName);

      if (shouldHave && !hasRole) {
        rolesToAdd.push(role);
      } else if (!shouldHave && hasRole) {
        rolesToRemove.push(role);
      }
    }

    // Align roles in a single bulk API call if there are changes
    if (rolesToRemove.length > 0 || rolesToAdd.length > 0) {
      const currentRoleIds = Array.from(member.roles.cache.keys());
      const toRemoveIds = rolesToRemove.map(r => r.id);
      const toAddIds = rolesToAdd.map(r => r.id);

      const newRoleIds = currentRoleIds
        .filter(id => !toRemoveIds.includes(id))
        .concat(toAddIds);

      const uniqueRoleIds = Array.from(new Set(newRoleIds));

      await member.roles.set(uniqueRoleIds, 'Syncing active nameplate loadout').catch(err => {
        console.warn(`⚠️ Could not sync roles for ${member.user.tag}:`, err.message);
      });
      console.log(`✅ Synchronized roles for ${member.user.tag} (Added: ${rolesToAdd.map(r => r.name).join(', ') || 'None'}, Removed: ${rolesToRemove.map(r => r.name).join(', ') || 'None'})`);
    }

  } catch (error) {
    console.error("❌ Error during syncMemberRoles execution:", error);
  }
}
