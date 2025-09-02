// config/mongoClient.js
const mongoose = require('mongoose');

class MongoClient {
  constructor() {
    this.isConnected = false;
  }

  async connect() {
    if (this.isConnected) return;

    try {
      await mongoose.connect(process.env.MONGO_URI, {
        useNewUrlParser: true,
        useUnifiedTopology: true,
      });

      this.isConnected = true;
      console.log('✅ MongoDB connected successfully');
    } catch (error) {
      console.error('❌ MongoDB connection failed:', error);
      throw error;
    }
  }

  async disconnect() {
    if (this.isConnected) {
      await mongoose.disconnect();
      this.isConnected = false;
      console.log('🔌 MongoDB disconnected');
    }
  }

  isReady() {
    return this.isConnected;
  }
}

const mongoClient = new MongoClient();
module.exports = mongoClient;
