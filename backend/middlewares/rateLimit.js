const redisClient = require('../config/redis');

class RateLimiter {
  constructor() {
    this.defaultLimits = {
      general: { windowMs: 15 * 60 * 1000, max: 100 },
      auth: { windowMs: 15 * 60 * 1000, max: 5 },
      notes: { windowMs: 60 * 1000, max: 30 },
      notesUpload: { windowMs: 60 * 1000, max: 3 },
      chat: { windowMs: 60 * 1000, max: 25 },
      ocr: { windowMs: 60 * 1000, max: 5 },
      admin: { windowMs: 60 * 1000, max: 100 },
      public: { windowMs: 60 * 1000, max: 60 },
    };
  }

  generateKey(identifier, type) {
    const now = Math.floor(Date.now() / 1000);
    const window = Math.floor(now / (this.defaultLimits[type]?.windowMs / 1000));
    return `ratelimit:${type}:${identifier}:${window}`;
  }

  async checkLimit(identifier, type = 'general') {
    try {
      if (redisClient.status !== 'ready') {
        console.warn('Redis not ready, skipping rate limit check');
        return { allowed: true, remaining: 999, resetTime: Date.now() + 60000 };
      }

      const limit = this.defaultLimits[type] || this.defaultLimits.general;
      const key = this.generateKey(identifier, type);
      const client = redisClient;

      const current = await client.get(key);
      const count = current ? parseInt(current) : 0;

      if (count >= limit.max) {
        const now = Math.floor(Date.now() / 1000);
        const window = Math.floor(now / (limit.windowMs / 1000));
        const resetTime = (window + 1) * (limit.windowMs / 1000) * 1000;

        return {
          allowed: false,
          remaining: 0,
          resetTime,
          retryAfter: Math.ceil((resetTime - Date.now()) / 1000),
        };
      }

      await client.incr(key);
      await client.expire(key, Math.ceil(limit.windowMs / 1000));

      return {
        allowed: true,
        remaining: limit.max - count - 1,
        resetTime: Date.now() + limit.windowMs,
      };
    } catch (error) {
      console.error('Rate limit check error:', error);
      return { allowed: true, remaining: 999, resetTime: Date.now() + 60000 };
    }
  }

  async getLimitInfo(identifier, type = 'general') {
    try {
      if (redisClient.status !== 'ready') {
        return { remaining: 999, resetTime: Date.now() + 60000 };
      }

      const limit = this.defaultLimits[type] || this.defaultLimits.general;
      const key = this.generateKey(identifier, type);

      const client = redisClient;
      const current = await client.get(key);
      const count = current ? parseInt(current) : 0;

      const now = Math.floor(Date.now() / 1000);
      const window = Math.floor(now / (limit.windowMs / 1000));
      const resetTime = (window + 1) * (limit.windowMs / 1000) * 1000;

      return {
        remaining: Math.max(0, limit.max - count),
        resetTime,
        limit: limit.max,
        windowMs: limit.windowMs,
      };
    } catch (error) {
      console.error('Get rate limit info error:', error);
      return { remaining: 999, resetTime: Date.now() + 60000 };
    }
  }

  async resetLimit(identifier, type = 'general') {
    try {
      if (redisClient.status !== 'ready') return false;

      const key = this.generateKey(identifier, type);
      const client = redisClient;
      await client.del(key);
      return true;
    } catch (error) {
      console.error('Reset rate limit error:', error);
      return false;
    }
  }
}

const rateLimiter = new RateLimiter();

const createRateLimit = (type = 'general', getIdentifier = null) => {
  return async (req, res, next) => {
    try {
      let identifier;
      if (getIdentifier) {
        identifier = getIdentifier(req);
      } else if (req.user && req.user._id) {
        identifier = `user:${req.user._id}`;
      } else {
        identifier = `ip:${req.ip || req.connection.remoteAddress}`;
      }

      const result = await rateLimiter.checkLimit(identifier, type);

      res.set({
        'X-RateLimit-Limit': rateLimiter.defaultLimits[type]?.max || 100,
        'X-RateLimit-Remaining': result.remaining,
        'X-RateLimit-Reset': Math.floor(result.resetTime / 1000),
      });

      if (!result.allowed) {
        res.set('Retry-After', result.retryAfter);
        return res.status(429).json({
          error: 'Too many requests',
          message: `Rate limit exceeded. Try again in ${result.retryAfter} seconds.`,
          retryAfter: result.retryAfter,
        });
      }

      next();
    } catch (error) {
      console.error('Rate limit middleware error:', error);
      next(); // allow if error
    }
  };
};

const rateLimits = {
  general: createRateLimit('general'),
  auth: createRateLimit('auth', (req) => `ip:${req.ip || req.connection.remoteAddress}`),
  notes: createRateLimit('notes'),
  notesUpload: createRateLimit('notesUpload'),
  chat: createRateLimit('chat'),
  ocr: createRateLimit('ocr'),
  admin: createRateLimit('admin'),
  public: createRateLimit('public', (req) => `ip:${req.ip || req.connection.remoteAddress}`),
  custom: (type, getIdentifier) => createRateLimit(type, getIdentifier),
};

const rateLimitInfo = (type = 'general') => {
  return async (req, res, next) => {
    try {
      const identifier = req.user && req.user._id
        ? `user:${req.user._id}`
        : `ip:${req.ip || req.connection.remoteAddress}`;

      const info = await rateLimiter.getLimitInfo(identifier, type);

      res.set({
        'X-RateLimit-Limit': info.limit,
        'X-RateLimit-Remaining': info.remaining,
        'X-RateLimit-Reset': Math.floor(info.resetTime / 1000),
      });

      next();
    } catch (error) {
      console.error('Rate limit info middleware error:', error);
      next();
    }
  };
};

const rateLimitReset = (type = 'general') => {
  return async (req, res, next) => {
    try {
      const identifier = req.params.identifier || req.body.identifier;
      if (!identifier) {
        return res.status(400).json({ error: 'Identifier required' });
      }

      const success = await rateLimiter.resetLimit(identifier, type);

      if (success) {
        res.json({ message: 'Rate limit reset successfully' });
      } else {
        res.status(500).json({ error: 'Failed to reset rate limit' });
      }
    } catch (error) {
      console.error('Rate limit reset middleware error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
};

module.exports = {
  rateLimiter,
  rateLimits,
  rateLimitInfo,
  rateLimitReset,
  createRateLimit,
};
