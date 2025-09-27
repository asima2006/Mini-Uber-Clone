/**
 * PASSENGER APP CONNECTION TESTER
 * 
 * Run this to test if the passenger app can connect properly
 * This simulates the exact connection pattern used in the app
 */

const io = require('socket.io-client');

const BACKEND_URI = 'https://92421b64ec90.ngrok-free.app';
const passengerId = 'test_passenger_' + Math.random().toString(36).substr(2, 9);

console.log('🧪 TESTING PASSENGER APP CONNECTION PATTERN');
console.log('=' .repeat(50));
console.log(`📱 Simulating passenger app connection...`);
console.log(`🔗 Target: ${BACKEND_URI}`);
console.log(`👤 Passenger ID: ${passengerId}`);

const socket = io(BACKEND_URI, {
  timeout: 15000,
  transports: ['websocket', 'polling'],
  forceNew: true,
  reconnection: true,
  reconnectionAttempts: 5,
  reconnectionDelay: 2000
});

socket.on('connect', () => {
  console.log('✅ STEP 1: Successfully connected to server');
  console.log(`🔗 Connected to ${BACKEND_URI}`);
  
  const authData = { type: 'passenger', id: passengerId };
  console.log(`🔑 STEP 2: Sending auth data:`, authData);
  socket.emit('auth', authData);
});

socket.on('authenticated', (data) => {
  console.log('✅ STEP 3: Successfully authenticated:', data);
  console.log('🎉 CONNECTION TEST SUCCESSFUL!');
  
  // Test ride request
  console.log('\n🚗 TESTING RIDE REQUEST...');
  setTimeout(() => {
    socket.emit('rideRequest', {
      passengerId: passengerId,
      pickup: { lat: 28.5355, lng: 77.3910 },
      drop: { lat: 28.7041, lng: 77.1025 },
      distance: 33.8,
      meta: { test: true }
    });
    
    console.log('📍 Ride request sent');
  }, 1000);
  
  // Cleanup after 5 seconds
  setTimeout(() => {
    socket.disconnect();
    console.log('✅ Test completed successfully!');
    process.exit(0);
  }, 5000);
});

socket.on('connect_error', (error) => {
  console.error('❌ STEP 1 FAILED: Connection error:', error);
  console.error(`❌ Failed to connect to: ${BACKEND_URI}`);
  console.error('❌ Error details:', error.message);
  process.exit(1);
});

socket.on('error', (error) => {
  console.error('❌ Server error:', error);
});

socket.on('rideStatusUpdate', (data) => {
  console.log('📋 Ride status update:', data);
});

socket.on('disconnect', (reason) => {
  console.log(`⚠️ Disconnected: ${reason}`);
});

// Timeout after 30 seconds
setTimeout(() => {
  console.log('⏰ Test timed out');
  socket.disconnect();
  process.exit(1);
}, 30000);