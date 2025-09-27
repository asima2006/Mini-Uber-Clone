#!/usr/bin/env node
/**
 * CONNECTION DIAGNOSTIC TOOL
 * 
 * This script helps diagnose connection issues between passenger app and server
 */

const axios = require('axios');
const io = require('socket.io-client');

const NGROK_URL = 'https://92421b64ec90.ngrok-free.app';

console.log('🔍 MINI-UBER CONNECTION DIAGNOSTICS');
console.log('=' .repeat(50));

async function checkServerHealth() {
  console.log('\n📊 1. Testing Server Health Endpoint...');
  
  try {
    const response = await axios.get(`${NGROK_URL}/health`, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mini-Uber-Diagnostics/1.0'
      }
    });
    
    console.log('✅ Server health endpoint responded');
    console.log('📋 Response:', response.data);
    return true;
  } catch (error) {
    console.log('❌ Server health endpoint failed');
    console.log('📋 Error:', error.message);
    
    if (error.response) {
      console.log('📋 Status:', error.response.status);
      console.log('📋 Headers:', error.response.headers);
    }
    
    return false;
  }
}

async function checkSocketConnection() {
  console.log('\n🔌 2. Testing Socket.IO Connection...');
  
  return new Promise((resolve) => {
    const socket = io(NGROK_URL, {
      timeout: 10000,
      transports: ['websocket', 'polling'],
      forceNew: true
    });
    
    let connected = false;
    
    socket.on('connect', () => {
      console.log('✅ Socket.IO connection successful');
      connected = true;
      socket.disconnect();
      resolve(true);
    });
    
    socket.on('connect_error', (error) => {
      console.log('❌ Socket.IO connection failed');
      console.log('📋 Error:', error.message);
      resolve(false);
    });
    
    // Timeout after 15 seconds
    setTimeout(() => {
      if (!connected) {
        console.log('⏰ Socket.IO connection timed out');
        socket.disconnect();
        resolve(false);
      }
    }, 15000);
  });
}

async function checkAuthentication() {
  console.log('\n🔑 3. Testing Authentication Flow...');
  
  return new Promise((resolve) => {
    const socket = io(NGROK_URL, {
      timeout: 10000,
      transports: ['websocket', 'polling'],
      forceNew: true
    });
    
    let authenticated = false;
    
    socket.on('connect', () => {
      console.log('🔌 Socket connected, sending auth...');
      socket.emit('auth', { 
        type: 'passenger', 
        id: 'diagnostic_passenger_001' 
      });
    });
    
    socket.on('authenticated', (data) => {
      console.log('✅ Authentication successful');
      console.log('📋 Response:', data);
      authenticated = true;
      socket.disconnect();
      resolve(true);
    });
    
    socket.on('error', (error) => {
      console.log('❌ Authentication error');
      console.log('📋 Error:', error);
      socket.disconnect();
      resolve(false);
    });
    
    socket.on('connect_error', (error) => {
      console.log('❌ Connection error during auth test');
      console.log('📋 Error:', error.message);
      resolve(false);
    });
    
    // Timeout after 15 seconds
    setTimeout(() => {
      if (!authenticated) {
        console.log('⏰ Authentication timed out');
        socket.disconnect();
        resolve(false);
      }
    }, 15000);
  });
}

async function runDiagnostics() {
  console.log(`🎯 Target Server: ${NGROK_URL}`);
  
  const healthOk = await checkServerHealth();
  const socketOk = await checkSocketConnection();
  const authOk = await checkAuthentication();
  
  console.log('\n📋 DIAGNOSTIC RESULTS:');
  console.log('=' .repeat(30));
  console.log(`Health Endpoint: ${healthOk ? '✅ PASS' : '❌ FAIL'}`);
  console.log(`Socket.IO: ${socketOk ? '✅ PASS' : '❌ FAIL'}`);  
  console.log(`Authentication: ${authOk ? '✅ PASS' : '❌ FAIL'}`);
  
  console.log('\n🔧 RECOMMENDATIONS:');
  console.log('-' .repeat(20));
  
  if (!healthOk) {
    console.log('❗ Server not responding:');
    console.log('  • Check if server is running: node server.js');
    console.log('  • Verify ngrok tunnel is active');
    console.log('  • Check server port (default: 3000)');
  }
  
  if (!socketOk) {
    console.log('❗ Socket.IO connection failed:');
    console.log('  • Check server Socket.IO configuration');
    console.log('  • Verify CORS settings');
    console.log('  • Check firewall/network restrictions');
  }
  
  if (!authOk) {
    console.log('❗ Authentication failed:');
    console.log('  • Check server auth handler');
    console.log('  • Verify Socket.IO events are properly set up');
  }
  
  if (healthOk && socketOk && authOk) {
    console.log('🎉 All tests passed! Connection should work properly.');
  }
}

// Run diagnostics
runDiagnostics().catch(console.error);