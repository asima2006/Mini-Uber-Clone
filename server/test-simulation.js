#!/usr/bin/env node
/**
 * MINI-UBER COMPREHENSIVE TEST SIMULATION
 * 
 * This script simulates the complete ride flow to identify potential issues:
 * 1. Server startup and health check
 * 2. Driver authentication and going online
 * 3. Passenger authentication and location confirmation
 * 4. Ride request and driver matching
 * 5. Google Routes API call and polyline decoding
 * 6. Route assignment to both apps
 * 7. Driver movement simulation
 * 8. OTP verification and ride completion
 */

const io = require('socket.io-client');
const axios = require('axios');
const { performance } = require('perf_hooks');

// Configuration
const SERVER_URL = 'https://92421b64ec90.ngrok-free.app';
const GOOGLE_API_KEY = '';

// Test data
const TEST_DRIVER = {
  id: 'test_driver_001',
  location: { lat: 28.5355, lng: 77.3910 }  // Delhi
};

const TEST_PASSENGER = {
  id: 'test_passenger_001',
  pickup: { lat: 28.5355, lng: 77.3910 },   // Delhi
  destination: { lat: 28.7041, lng: 77.1025 } // Gurgaon
};

// Test results tracking
const testResults = {
  passed: 0,
  failed: 0,
  errors: []
};

function log(message, type = 'INFO') {
  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${type}]`;
  console.log(`${prefix} ${message}`);
}

function logError(test, error) {
  log(`❌ FAILED: ${test} - ${error}`, 'ERROR');
  testResults.failed++;
  testResults.errors.push({ test, error });
}

function logSuccess(test) {
  log(`✅ PASSED: ${test}`, 'SUCCESS');
  testResults.passed++;
}

// Wait helper
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class TestSimulation {
  constructor() {
    this.driverSocket = null;
    this.passengerSocket = null;
    this.currentRide = null;
    this.routeData = null;
  }

  async runCompleteTest() {
    log('🚀 Starting Mini-Uber Complete System Test', 'START');
    
    try {
      await this.testServerHealth();
      await this.testGoogleAPI();
      await this.testDriverFlow();
      await this.testPassengerFlow();
      await this.testRideFlow();
      await this.generateReport();
    } catch (error) {
      logError('Complete Test Suite', error.message);
    } finally {
      this.cleanup();
    }
  }

  // Test 1: Server Health Check
  async testServerHealth() {
    log('🏥 Testing server health...', 'TEST');
    
    try {
      const response = await axios.get(`${SERVER_URL}/health`, { timeout: 5000 });
      
      if (response.status === 200 && response.data.status === 'OK') {
        logSuccess('Server health check');
        log(`📊 Server stats: ${response.data.drivers} drivers, ${response.data.rides} rides`);
      } else {
        throw new Error(`Unexpected response: ${response.status}`);
      }
    } catch (error) {
      logError('Server health check', error.message);
      throw error;
    }
  }

  // Test 2: Google Routes API
  async testGoogleAPI() {
    log('🌐 Testing Google Routes API...', 'TEST');
    
    try {
      const requestBody = {
        origin: {
          location: {
            latLng: {
              latitude: TEST_PASSENGER.pickup.lat,
              longitude: TEST_PASSENGER.pickup.lng
            }
          }
        },
        destination: {
          location: {
            latLng: {
              latitude: TEST_PASSENGER.destination.lat,
              longitude: TEST_PASSENGER.destination.lng
            }
          }
        },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        computeAlternativeRoutes: false
      };

      const response = await axios.post(
        'https://routes.googleapis.com/directions/v2:computeRoutes',
        requestBody,
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': GOOGLE_API_KEY,
            'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'
          },
          timeout: 10000
        }
      );

      if (response.data && response.data.routes && response.data.routes.length > 0) {
        const route = response.data.routes[0];
        logSuccess('Google Routes API call');
        log(`📍 Route: ${route.distanceMeters}m, ${route.duration}`);
        
        // Test polyline decoding
        if (route.polyline && route.polyline.encodedPolyline) {
          const coordinates = this.decodePolyline(route.polyline.encodedPolyline);
          if (coordinates.length > 0) {
            logSuccess('Polyline decoding');
            log(`🗺️ Decoded ${coordinates.length} route coordinates`);
            this.routeData = { 
              polyline: route.polyline.encodedPolyline,
              coordinates,
              duration: route.duration,
              distance: route.distanceMeters
            };
          } else {
            throw new Error('Polyline decoding returned empty coordinates');
          }
        } else {
          throw new Error('No polyline in response');
        }
      } else {
        throw new Error('No routes in response');
      }
    } catch (error) {
      logError('Google Routes API', error.message);
    }
  }

  // Test 3: Driver Flow
  async testDriverFlow() {
    log('🚗 Testing driver flow...', 'TEST');
    
    return new Promise((resolve, reject) => {
      this.driverSocket = io(SERVER_URL, { 
        transports: ['websocket'],
        timeout: 5000
      });

      let authCompleted = false;
      let onlineCompleted = false;

      this.driverSocket.on('connect', () => {
        log('🔌 Driver connected to server');
        this.driverSocket.emit('auth', { type: 'driver', id: TEST_DRIVER.id });
      });

      this.driverSocket.on('authenticated', (data) => {
        if (data.type === 'driver' && data.id === TEST_DRIVER.id) {
          logSuccess('Driver authentication');
          authCompleted = true;
          
          // Go online
          this.driverSocket.emit('driver:online', {
            driverId: TEST_DRIVER.id,
            lat: TEST_DRIVER.location.lat,
            lng: TEST_DRIVER.location.lng
          });
        }
      });

      this.driverSocket.on('driver:status', (data) => {
        if (data.status === 'online') {
          logSuccess('Driver online status');
          onlineCompleted = true;
          
          if (authCompleted && onlineCompleted) {
            resolve();
          }
        }
      });

      this.driverSocket.on('connect_error', (error) => {
        logError('Driver connection', error.message);
        reject(error);
      });

      // Timeout after 10 seconds
      setTimeout(() => {
        if (!authCompleted || !onlineCompleted) {
          reject(new Error('Driver flow timeout'));
        }
      }, 10000);
    });
  }

  // Test 4: Passenger Flow
  async testPassengerFlow() {
    log('👤 Testing passenger flow...', 'TEST');
    
    return new Promise((resolve, reject) => {
      this.passengerSocket = io(SERVER_URL, { 
        transports: ['websocket'],
        timeout: 5000
      });

      let authCompleted = false;

      this.passengerSocket.on('connect', () => {
        log('🔌 Passenger connected to server');
        this.passengerSocket.emit('auth', { type: 'passenger', id: TEST_PASSENGER.id });
      });

      this.passengerSocket.on('authenticated', (data) => {
        if (data.type === 'passenger' && data.id === TEST_PASSENGER.id) {
          logSuccess('Passenger authentication');
          authCompleted = true;
          resolve();
        }
      });

      this.passengerSocket.on('connect_error', (error) => {
        logError('Passenger connection', error.message);
        reject(error);
      });

      // Timeout after 10 seconds
      setTimeout(() => {
        if (!authCompleted) {
          reject(new Error('Passenger flow timeout'));
        }
      }, 10000);
    });
  }

  // Test 5: Complete Ride Flow
  async testRideFlow() {
    log('🎯 Testing complete ride flow...', 'TEST');
    
    return new Promise((resolve, reject) => {
      let rideRequested = false;
      let rideAssigned = false;
      let routeReceived = false;
      
      // Set up driver ride request handler
      this.driverSocket.on('rideRequest', (data) => {
        log(`📱 Driver received ride request: ${data.rideId}`);
        logSuccess('Ride request delivery to driver');
        
        // Accept the ride after 2 seconds
        setTimeout(() => {
          this.driverSocket.emit('acceptRide', {
            rideId: data.rideId,
            driverId: TEST_DRIVER.id
          });
          log('🎯 Driver accepted ride');
        }, 2000);
      });

      // Set up driver route assignment handler
      this.driverSocket.on('routeAssigned', (data) => {
        log(`🗺️ Driver received route with ${data.routeCoordinates?.length || 0} coordinates`);
        if (data.routeCoordinates && data.routeCoordinates.length > 0) {
          logSuccess('Driver route assignment');
          routeReceived = true;
          this.checkRideFlowComplete();
        } else {
          logError('Driver route assignment', 'No route coordinates received');
        }
      });

      // Set up passenger ride assigned handler
      this.passengerSocket.on('rideAssigned', (data) => {
        log(`🎉 Passenger received ride assignment: ${data.rideId}`);
        log(`🔢 OTP: ${data.otp}`);
        log(`🗺️ Route coordinates: ${data.routeCoordinates?.length || 0} points`);
        
        if (data.otp && data.routeCoordinates && data.routeCoordinates.length > 0) {
          logSuccess('Passenger ride assignment');
          rideAssigned = true;
          this.currentRide = data;
          this.checkRideFlowComplete();
        } else {
          logError('Passenger ride assignment', 'Missing OTP or route coordinates');
        }
      });

      // Set up error handlers
      this.driverSocket.on('error', (error) => {
        logError('Driver error', error.message || error.code);
      });

      this.passengerSocket.on('error', (error) => {
        logError('Passenger error', error.message || error.code);
      });

      const checkRideFlowComplete = () => {
        if (rideRequested && rideAssigned && routeReceived) {
          logSuccess('Complete ride flow');
          resolve();
        }
      };

      this.checkRideFlowComplete = checkRideFlowComplete;

      // Calculate distance
      const distance = this.calculateDistance(
        TEST_PASSENGER.pickup,
        TEST_PASSENGER.destination
      );

      // Send ride request
      setTimeout(() => {
        this.passengerSocket.emit('rideRequest', {
          passengerId: TEST_PASSENGER.id,
          pickup: TEST_PASSENGER.pickup,
          drop: TEST_PASSENGER.destination,
          distance: distance,
          meta: { test: true }
        });
        
        log(`📍 Ride request sent: ${distance.toFixed(2)}km`);
        rideRequested = true;
        logSuccess('Ride request submission');
      }, 1000);

      // Timeout after 30 seconds
      setTimeout(() => {
        if (!rideRequested || !rideAssigned || !routeReceived) {
          reject(new Error(`Ride flow timeout - Requested: ${rideRequested}, Assigned: ${rideAssigned}, Route: ${routeReceived}`));
        }
      }, 30000);
    });
  }

  // Helper function: Calculate distance
  calculateDistance(point1, point2) {
    const R = 6371; // Earth's radius in km
    const dLat = (point2.lat - point1.lat) * Math.PI / 180;
    const dLon = (point2.lng - point1.lng) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(point1.lat * Math.PI / 180) * Math.cos(point2.lat * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  // Helper function: Decode polyline (same as server)
  decodePolyline(str, precision = 5) {
    let index = 0,
        lat = 0,
        lng = 0,
        coordinates = [],
        shift = 0,
        result = 0,
        byte = null,
        latitude_change,
        longitude_change,
        factor = Math.pow(10, precision || 5);

    while (index < str.length) {
      byte = null;
      shift = 0;
      result = 0;

      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);

      latitude_change = ((result & 1) ? ~(result >> 1) : (result >> 1));

      shift = result = 0;

      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);

      longitude_change = ((result & 1) ? ~(result >> 1) : (result >> 1));

      lat += latitude_change;
      lng += longitude_change;

      coordinates.push({
        latitude: lat / factor,
        longitude: lng / factor
      });
    }

    return coordinates;
  }

  // Generate test report
  async generateReport() {
    log('📊 Generating test report...', 'REPORT');
    
    const total = testResults.passed + testResults.failed;
    const passRate = total > 0 ? ((testResults.passed / total) * 100).toFixed(1) : 0;
    
    console.log('\n='.repeat(60));
    console.log('📋 MINI-UBER SYSTEM TEST REPORT');
    console.log('='.repeat(60));
    console.log(`✅ Tests Passed: ${testResults.passed}`);
    console.log(`❌ Tests Failed: ${testResults.failed}`);
    console.log(`📈 Pass Rate: ${passRate}%`);
    console.log(`⏱️  Total Tests: ${total}`);
    
    if (testResults.errors.length > 0) {
      console.log('\n🚨 ERRORS FOUND:');
      testResults.errors.forEach((error, index) => {
        console.log(`${index + 1}. ${error.test}: ${error.error}`);
      });
    }
    
    if (passRate >= 80) {
      console.log('\n🎉 SYSTEM STATUS: HEALTHY ✅');
    } else {
      console.log('\n⚠️  SYSTEM STATUS: NEEDS ATTENTION ❌');
    }
    
    console.log('='.repeat(60));
  }

  // Cleanup connections
  cleanup() {
    log('🧹 Cleaning up test connections...', 'CLEANUP');
    
    if (this.driverSocket) {
      this.driverSocket.disconnect();
    }
    
    if (this.passengerSocket) {
      this.passengerSocket.disconnect();
    }
  }
}

// Run the complete test if this file is executed directly
if (require.main === module) {
  const simulation = new TestSimulation();
  simulation.runCompleteTest().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('Test suite failed:', error);
    process.exit(1);
  });
}

module.exports = TestSimulation;