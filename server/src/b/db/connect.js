// Owned by B.
import mongoose from 'mongoose';

export async function connectDb(uri) {
  await mongoose.connect(uri);
  console.log('MongoDB connected');
  return mongoose.connection;
}
