import { WEAPONS_LIST, WEAPON_PATHS } from './innerWays.js';


const MANAGED_ROLES = [
  ...WEAPONS_LIST,
  ...new Set(Object.values(WEAPON_PATHS))
];





export async function syncMemberRoles(member, primary, secondary, externalRolesCache = null) {
  if (!member || !member.guild) return;

  const guild = member.guild;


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

    const rolesCache = externalRolesCache || guild.roles.cache;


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


    const rolesToAdd = [];
    const rolesToRemove = [];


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


    if (rolesToRemove.length > 0 || rolesToAdd.length > 0) {
      // One request per role. Sending the whole list would also remove any role
      // that was added in Discord but has not reached this cache yet.
      const failures = [];
      const reason = 'Syncing active nameplate loadout';
      for (const role of rolesToRemove) await member.roles.remove(role.id, reason).catch(err => failures.push(err.message));
      for (const role of rolesToAdd) await member.roles.add(role.id, reason).catch(err => failures.push(err.message));
      if (failures.length > 0) {
        console.warn(`⚠️ Could not sync all roles for ${member.user.tag}:`, failures[0]);
        return;
      }
      console.log(`✅ Synchronized roles for ${member.user.tag} (Added: ${rolesToAdd.map(r => r.name).join(', ') || 'None'}, Removed: ${rolesToRemove.map(r => r.name).join(', ') || 'None'})`);
    }

  } catch (error) {
    console.error("❌ Error during syncMemberRoles execution:", error);
  }
}
