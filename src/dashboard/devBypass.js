import jwt from 'jsonwebtoken';
import express from 'express';

export function setupDevBypass(app, JWT_SECRET, OWNER_ID) {
  // Expose status endpoint so the frontend knows DEV_MODE is active
  app.get('/api/dev/status', (req, res) => {
    res.json({ devMode: true });
  });

  // Provide an endpoint to log in as different roles
  app.post('/api/dev/login', express.json(), (req, res) => {
    const { role } = req.body;
    
    // Determine user ID based on role requested
    let userId = OWNER_ID;
    if (role === 'member') userId = '1467825601816559691';
    if (role === 'server_admin') userId = '1467825601816559691';

    const mockUser = {
      userId: userId,
      username: 'Dev' + role.charAt(0).toUpperCase() + role.slice(1),
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: role,
      managedGuilds: ['1452280538344722621'] // The mock guild ID requested
    };

    const token = jwt.sign(mockUser, JWT_SECRET, { expiresIn: '12h' });
    res.cookie('jwt_token', token, { httpOnly: true, maxAge: 12 * 60 * 60 * 1000 });
    res.json({ success: true, user: mockUser });
  });
}
