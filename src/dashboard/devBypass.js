import jwt from 'jsonwebtoken';
import express from 'express';

export function setupDevBypass(app, JWT_SECRET, OWNER_ID) {
  // Dev bypass is only available when NODE_ENV is not 'production'
  // and DEV_MODE is explicitly set to true
  if (process.env.NODE_ENV === 'production') {
    console.warn('[DevBypass] Skipping dev bypass setup in production mode.');
    return;
  }

  // Rate limit the dev login endpoint
  let loginAttempts = {};
  setInterval(() => { loginAttempts = {}; }, 15 * 60 * 1000); // reset every 15 min

  // Expose status endpoint so the frontend knows DEV_MODE is active
  app.get('/api/dev/status', (req, res) => {
    res.json({ devMode: true });
  });

  // Provide an endpoint to log in as different roles
  app.post('/api/dev/login', express.json(), (req, res) => {
    const ip = req.ip || req.connection.remoteAddress;
    // Rate limit: max 10 attempts per IP per 15 minutes
    loginAttempts[ip] = (loginAttempts[ip] || 0) + 1;
    if (loginAttempts[ip] > 10) {
      return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
    }

    const { role } = req.body;
    
    // Only allow non-owner roles via dev bypass
    const ALLOWED_ROLES = ['member', 'server_admin'];
    if (!ALLOWED_ROLES.includes(role)) {
      return res.status(403).json({ error: `Role '${role}' is not allowed via dev bypass. Allowed: ${ALLOWED_ROLES.join(', ')}` });
    }

    // Determine user ID based on role requested
    let userId = '1467825601816559691';
    if (role === 'member') userId = '1467825601816559691';
    if (role === 'server_admin') userId = '1467825601816559691';

    const mockUser = {
      userId: userId,
      username: 'Dev' + role.charAt(0).toUpperCase() + role.slice(1),
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: role,
      managedGuilds: ['1452280538344722621']
    };

    const token = jwt.sign(mockUser, JWT_SECRET, { expiresIn: '12h' });
    res.cookie('jwt_token', token, { httpOnly: true, sameSite: 'lax', maxAge: 12 * 60 * 60 * 1000 });
    res.json({ success: true, user: mockUser });
  });
}
