const jwt = require('jsonwebtoken');
const { config } = require('./config');

function signToken(staff) {
  return jwt.sign(
    { sub: String(staff.id), username: staff.username, role: staff.role },
    config.jwtSecret,
    { expiresIn: '12h' }
  );
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const [type, token] = header.split(' ');
  if (type !== 'Bearer' || !token) return res.status(401).json({ error: 'unauthorized' });
  try {
    req.auth = jwt.verify(token, config.jwtSecret);
    return next();
  } catch {
    return res.status(401).json({ error: 'unauthorized' });
  }
}

function requireRole(roles) {
  const set = new Set(Array.isArray(roles) ? roles : [roles]);
  return (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'unauthorized' });
    if (!set.has(req.auth.role)) return res.status(403).json({ error: 'forbidden' });
    return next();
  };
}

module.exports = { signToken, authRequired, requireRole };

