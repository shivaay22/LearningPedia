// services/CacheService.js
const mongoose = require('mongoose');
const mongoClient = require('../config/mongoClient');

// Define schema for cache entries
const cacheSchema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
  expiry: { type: Date, required: true },
}, { timestamps: true });

const Cache = mongoose.models.Cache || mongoose.model('Cache', cacheSchema);

class CacheService {
  constructor() {
    this.defaultTTL = 3600; // 1 hour
    this.cachePrefixes = {
      NOTES: 'notes:',
      USERS: 'users:',
      AUTH: 'auth:',
      CHAT: 'chat:',
      OCR: 'ocr:',
      SUBJECTS: 'subjects:',
      STATS: 'stats:'
    };
  }

  async set(key, value, ttl = this.defaultTTL) {
    try {
      if (!mongoClient.isReady()) {
        console.warn('MongoDB not ready, skipping cache set');
        return false;
      }

      const expiry = new Date(Date.now() + ttl * 1000);
      await Cache.findOneAndUpdate(
        { key },
        { value, expiry },
        { upsert: true, new: true }
      );
      return true;
    } catch (error) {
      console.error('Cache set error:', error);
      return false;
    }
  }

  async get(key) {
    try {
      if (!mongoClient.isReady()) return null;

      const entry = await Cache.findOne({ key });
      if (!entry) return null;

      if (entry.expiry < new Date()) {
        await Cache.deleteOne({ key }); // expired
        return null;
      }

      return entry.value;
    } catch (error) {
      console.error('Cache get error:', error);
      return null;
    }
  }

  async delete(key) {
    try {
      if (!mongoClient.isReady()) return false;
      await Cache.deleteOne({ key });
      return true;
    } catch (error) {
      console.error('Cache delete error:', error);
      return false;
    }
  }

  async deletePattern(pattern) {
    try {
      if (!mongoClient.isReady()) return false;
      const regex = new RegExp('^' + pattern.replace('*', '.*'));
      await Cache.deleteMany({ key: { $regex: regex } });
      return true;
    } catch (error) {
      console.error('Cache delete pattern error:', error);
      return false;
    }
  }

  async exists(key) {
    try {
      if (!mongoClient.isReady()) return false;
      return await Cache.exists({ key });
    } catch (error) {
      console.error('Cache exists error:', error);
      return false;
    }
  }

  // ⚡ The rest of your note/user/auth/chat-specific methods stay the same
  async cacheNote(noteId, noteData, ttl = 1800) {
    const key = `${this.cachePrefixes.NOTES}${noteId}`;
    return await this.set(key, noteData, ttl);
  }

  async getCachedNote(noteId) {
    const key = `${this.cachePrefixes.NOTES}${noteId}`;
    return await this.get(key);
  }

  async cacheNotesList(subject, notes, ttl = 900) {
    const key = subject 
      ? `${this.cachePrefixes.NOTES}list:${subject}`
      : `${this.cachePrefixes.NOTES}list:all`;
    return await this.set(key, notes, ttl);
  }

  async getCachedNotesList(subject) {
    const key = subject 
      ? `${this.cachePrefixes.NOTES}list:${subject}`
      : `${this.cachePrefixes.NOTES}list:all`;
    return await this.get(key);
  }

  async invalidateNoteCache(noteId) {
    const noteKey = `${this.cachePrefixes.NOTES}${noteId}`;
    const listPattern = `${this.cachePrefixes.NOTES}list:*`;
    await this.delete(noteKey);
    await this.deletePattern(listPattern);
  }

  // 🟢 Other methods (cacheUser, cacheAuthToken, cacheChatMessages, etc.)
  // can stay the same, since they all use this.set/get/delete internally.

  async healthCheck() {
    try {
      if (!mongoClient.isReady()) {
        return { status: 'disconnected', message: 'MongoDB client not ready' };
      }

      const testKey = 'health:test';
      const testValue = { timestamp: Date.now() };

      await this.set(testKey, testValue, 10);
      const retrieved = await this.get(testKey);
      await this.delete(testKey);

      if (JSON.stringify(retrieved) === JSON.stringify(testValue)) {
        return { status: 'healthy', message: 'Cache working correctly' };
      } else {
        return { status: 'unhealthy', message: 'Cache data mismatch' };
      }
    } catch (error) {
      return { status: 'error', message: error.message };
    }
  }
}

const cacheService = new CacheService();
module.exports = cacheService;
