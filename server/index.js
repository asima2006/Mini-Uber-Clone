const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const redis = require('redis');
const cors = require('cors');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Redis client setup with fallback
let redisClient = null;
let redisAvailable = false;

// In-memory fallback storage
const memoryDrivers = new Map(); // driverId -> { lat, lng, timestamp }
const memoryDriverStatus = new Map(); // driverId -> { status, lastSeen, socketId }
const memoryRides = new Map(); // rideId -> ride data

try {
  redisClient = redis.createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379'
  });

  redisClient.on('error', (err) => {
    console.error('Redis Client Error:', err);
    redisAvailable = false;
  });

  redisClient.connect().then(() => {
    console.log('Connected to Redis');
    redisAvailable = true;
  }).catch((err) => {
    console.error('Redis connection failed, using in-memory storage:', err.message);
    redisAvailable = false;
  });
} catch (error) {
  console.error('Redis initialization failed, using in-memory storage:', error.message);
  redisAvailable = false;
}

// Middleware
app.use(cors());
app.use(express.json());

// In-memory storage for socket connections (in production, use Redis adapter)
const connectedDrivers = new Map(); // driverId -> socketId
const connectedPassengers = new Map(); // passengerId -> socketId
const socketToUser = new Map(); // socketId -> { type, id }

// Helper functions for storage abstraction
async function setDriverLocation(driverId, lat, lng) {
  if (redisAvailable && redisClient) {
    await redisClient.geoAdd('drivers', { longitude: lng, latitude: lat, member: driverId });
  } else {
    memoryDrivers.set(driverId, { lat, lng, timestamp: Date.now() });
  }
}

async function setDriverStatus(driverId, status, socketId = null) {
  const data = { status, lastSeen: Date.now() };
  if (socketId) data.socketId = socketId;
  
  if (redisAvailable && redisClient) {
    await redisClient.hSet(`driver:${driverId}`, data);
  } else {
    memoryDriverStatus.set(driverId, { ...memoryDriverStatus.get(driverId), ...data });
  }
}

async function getDriverStatus(driverId) {
  if (redisAvailable && redisClient) {
    return await redisClient.hGet(`driver:${driverId}`, 'status');
  } else {
    const driver = memoryDriverStatus.get(driverId);
    return driver ? driver.status : null;
  }
}

async function removeDriverLocation(driverId) {
  if (redisAvailable && redisClient) {
    await redisClient.zRem('drivers', driverId);
  } else {
    memoryDrivers.delete(driverId);
  }
}

async function setRideData(rideId, data) {
  if (redisAvailable && redisClient) {
    const stringData = {};
    Object.keys(data).forEach(key => {
      stringData[key] = typeof data[key] === 'object' ? JSON.stringify(data[key]) : data[key];
    });
    await redisClient.hSet(`ride:${rideId}`, stringData);
  } else {
    memoryRides.set(rideId, { ...memoryRides.get(rideId), ...data });
  }
}

async function getRideData(rideId) {
  if (redisAvailable && redisClient) {
    return await redisClient.hGetAll(`ride:${rideId}`);
  } else {
    return memoryRides.get(rideId) || {};
  }
}

// Constants
const SEARCH_RADIUS_KM = 5; // Initial search radius
const MAX_SEARCH_RADIUS_KM = 20; // Maximum search radius
const LOCATION_UPDATE_DEBOUNCE_MS = 1000; // Minimum time between location updates
const LOCATION_UPDATE_MIN_DISTANCE_M = 10; // Minimum distance for location updates

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Test endpoint to seed drivers
app.post('/test/seedDriver', async (req, res) => {
  const { driverId, lat, lng } = req.body;
  try {
    // Add driver location
    await setDriverLocation(driverId, lat, lng);
    
    // Set driver status
    await setDriverStatus(driverId, 'available', 'test');

    res.json({ success: true, message: `Driver ${driverId} seeded at ${lat}, ${lng}` });
  } catch (error) {
    console.error('Error seeding driver:', error);
    res.status(500).json({ error: 'Failed to seed driver' });
  }
});

// Google Maps Directions API helper
async function getDirections(origin, destination) {
  if (!process.env.GOOGLE_MAPS_API_KEY) {
    // Return mock data for testing
    return {
      polyline: 'mock_polyline_string',
      etaSeconds: 600,
      distanceMeters: 5000
    };
  }

  try {
    const response = await axios.get('https://maps.googleapis.com/maps/api/directions/json', {
      params: {
        origin: `${origin.lat},${origin.lng}`,
        destination: `${destination.lat},${destination.lng}`,
        key: process.env.GOOGLE_MAPS_API_KEY,
        mode: 'driving'
      }
    });

    if (response.data.routes.length > 0) {
      const route = response.data.routes[0];
      const leg = route.legs[0];
      
      return {
        polyline: route.overview_polyline.points,
        etaSeconds: leg.duration.value,
        distanceMeters: leg.distance.value
      };
    }
    
    throw new Error('No routes found');
  } catch (error) {
    console.error('Google Directions API error:', error.message);
    // Return mock data as fallback
    return {
      polyline: 'mock_polyline_string',
      etaSeconds: 600,
      distanceMeters: 5000
    };
  }
}

// Find nearest available drivers
async function findNearestDrivers(pickup, maxDrivers = 5) {
  console.log(`Finding nearest drivers. Redis available: ${redisAvailable}`);
  if (redisAvailable && redisClient) {
    console.log('Using Redis for driver search');
    return await findNearestDriversRedis(pickup, maxDrivers);
  } else {
    console.log('Using memory for driver search');
    return await findNearestDriversMemory(pickup, maxDrivers);
  }
}

async function findNearestDriversRedis(pickup, maxDrivers = 5) {
  let radius = SEARCH_RADIUS_KM;
  
  while (radius <= MAX_SEARCH_RADIUS_KM) {
    try {
      console.log(`Searching for drivers within ${radius}km of ${pickup.lat}, ${pickup.lng}`);
      
      // Use sendCommand for more direct Redis command execution
      const nearbyDrivers = await redisClient.sendCommand([
        'GEORADIUS',
        'drivers',
        pickup.lng.toString(),
        pickup.lat.toString(),
        radius.toString(),
        'km',
        'WITHDIST',
        'COUNT',
        maxDrivers.toString()
      ]);

      console.log(`Found ${nearbyDrivers.length} drivers in ${radius}km radius:`, nearbyDrivers);

      if (nearbyDrivers.length === 0) {
        radius += 2;
        continue;
      }

      const availableDrivers = [];
      for (const driver of nearbyDrivers) {
        // Handle different response formats from geoRadius
        let driverId, distance;
        
        if (typeof driver === 'string') {
          // Simple array of driver IDs (no distance info)
          driverId = driver;
          distance = 0; // We'll calculate it manually if needed
        } else if (Array.isArray(driver)) {
          // Array format: [driverId, distance]
          driverId = driver[0];
          distance = parseFloat(driver[1]) || 0;
        } else if (driver.member) {
          // Object format: {member: driverId, distance: distance}
          driverId = driver.member;
          distance = parseFloat(driver.distance) || 0;
        } else {
          console.log('Unknown driver format:', driver);
          continue;
        }
        
        const driverStatus = await redisClient.hGet(`driver:${driverId}`, 'status');
        console.log(`Driver ${driverId} status: ${driverStatus}, distance: ${distance}km`);
        
        if (driverStatus === 'available') {
          availableDrivers.push({ driverId, distance });
        }
      }

      console.log(`Available drivers: ${availableDrivers.length}`);

      if (availableDrivers.length > 0) {
        return availableDrivers.sort((a, b) => a.distance - b.distance);
      }

      radius += 2;
    } catch (error) {
      console.error('Error finding nearest drivers:', error);
      return [];
    }
  }
  return [];
}

async function findNearestDriversMemory(pickup, maxDrivers = 5) {
  const availableDrivers = [];
  
  // Calculate distance for all available drivers
  for (const [driverId, location] of memoryDrivers) {
    const driverStatus = memoryDriverStatus.get(driverId);
    if (driverStatus && driverStatus.status === 'available') {
      const distance = calculateDistance(pickup, { lat: location.lat, lng: location.lng });
      if (distance <= MAX_SEARCH_RADIUS_KM) {
        availableDrivers.push({ driverId, distance });
      }
    }
  }
  
  return availableDrivers
    .sort((a, b) => a.distance - b.distance)
    .slice(0, maxDrivers);
}

// Helper function to calculate distance between two points
function calculateDistance(point1, point2) {
  const R = 6371; // Radius of Earth in kilometers
  const dLat = (point2.lat - point1.lat) * Math.PI / 180;
  const dLon = (point2.lng - point1.lng) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(point1.lat * Math.PI / 180) * Math.cos(point2.lat * Math.PI / 180) *
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  // Authentication
  socket.on('auth', async (data) => {
    const { type, id } = data;
    
    if (!type || !id || !['driver', 'passenger'].includes(type)) {
      socket.emit('error', { code: 'INVALID_AUTH', message: 'Invalid authentication data' });
      return;
    }

    socketToUser.set(socket.id, { type, id });
    
    if (type === 'driver') {
      connectedDrivers.set(id, socket.id);
      console.log(`Driver ${id} authenticated`);
    } else {
      connectedPassengers.set(id, socket.id);
      console.log(`Passenger ${id} authenticated`);
    }

    socket.emit('authenticated', { type, id });
  });

  // Driver goes online
  socket.on('driver:online', async (data) => {
    const { driverId, lat, lng } = data;
    
    try {
      // Add driver to GEO index and status using helper functions
      await setDriverLocation(driverId, lat, lng);
      await setDriverStatus(driverId, 'available', socket.id);

      console.log(`Driver ${driverId} is now online at ${lat}, ${lng}`);
      console.log(`Driver ${driverId} status set to: available`);
      
      // Verify the status was set correctly
      const verifyStatus = await redisClient.hGet(`driver:${driverId}`, 'status');
      console.log(`Verified driver ${driverId} status: ${verifyStatus}`);
      
      socket.emit('driver:status', { status: 'online' });
    } catch (error) {
      console.error('Error setting driver online:', error);
      socket.emit('error', { code: 'REDIS_ERROR', message: 'Failed to go online' });
    }
  });

  // Driver goes offline
  socket.on('driver:offline', async (data) => {
    const { driverId } = data;
    
    try {
      // Remove from GEO index and update status using helper functions
      await removeDriverLocation(driverId);
      await setDriverStatus(driverId, 'offline');

      console.log(`Driver ${driverId} is now offline`);
      socket.emit('driver:status', { status: 'offline' });
    } catch (error) {
      console.error('Error setting driver offline:', error);
      socket.emit('error', { code: 'REDIS_ERROR', message: 'Failed to go offline' });
    }
  });

  // Passenger requests a ride
  socket.on('rideRequest', async (data) => {
    const { passengerId, pickup, drop, meta } = data;
    const rideId = uuidv4();

    console.log(`Ride request from passenger ${passengerId}:`, { pickup, drop });

    try {
      // Find nearest drivers
      const nearestDrivers = await findNearestDrivers(pickup, 3);
      console.log(`Found ${nearestDrivers.length} nearest drivers:`, nearestDrivers);
      
      if (nearestDrivers.length === 0) {
        socket.emit('error', { 
          code: 'NO_DRIVERS_AVAILABLE', 
          message: 'No drivers available in your area' 
        });
        return;
      }

      // Store ride request
      await setRideData(rideId, {
        passengerId,
        pickup: JSON.stringify(pickup),
        drop: JSON.stringify(drop),
        status: 'SEARCHING',
        createdAt: Date.now(),
        meta: JSON.stringify(meta || {})
      });

      // Emit ride request to the nearest driver
      const selectedDriver = nearestDrivers[0];
      
      // Get driver socket ID
      let driverSocketId;
      if (redisAvailable && redisClient) {
        driverSocketId = await redisClient.hGet(`driver:${selectedDriver.driverId}`, 'socketId');
      } else {
        const driverStatus = memoryDriverStatus.get(selectedDriver.driverId);
        driverSocketId = driverStatus ? driverStatus.socketId : null;
      }
      
      if (driverSocketId && io.sockets.sockets.get(driverSocketId)) {
        const driverSocket = io.sockets.sockets.get(driverSocketId);
        
        driverSocket.emit('rideRequest', {
          rideId,
          passengerId,
          pickup,
          drop,
          passengerMeta: meta || {}
        });

        console.log(`Ride request sent to driver ${selectedDriver.driverId}`);
        
        // Update ride status
        await setRideData(rideId, { status: 'PENDING' });
        
        socket.emit('rideStatusUpdate', { rideId, status: 'PENDING' });
      } else {
        socket.emit('error', { 
          code: 'DRIVER_UNAVAILABLE', 
          message: 'Selected driver is no longer available' 
        });
      }
    } catch (error) {
      console.error('Error processing ride request:', error);
      socket.emit('error', { code: 'REQUEST_ERROR', message: 'Failed to process ride request' });
    }
  });

  // Driver accepts ride
  socket.on('acceptRide', async (data) => {
    const { rideId, driverId } = data;

    try {
      const ride = await getRideData(rideId);
      
      if (!ride.passengerId) {
        socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
        return;
      }

      // Update ride with driver info
      await setRideData(rideId, {
        driverId,
        status: 'ASSIGNED'
      });

      // Update driver status to busy
      await setDriverStatus(driverId, 'busy', socket.id);

      // Create ride room
      socket.join(`ride:${rideId}`);
      
      // Add passenger to room
      const passengerSocketId = connectedPassengers.get(ride.passengerId);
      if (passengerSocketId && io.sockets.sockets.get(passengerSocketId)) {
        io.sockets.sockets.get(passengerSocketId).join(`ride:${rideId}`);
      }

      // Get driver location for route calculation
      const driverPos = await redisClient.geoPos('drivers', driverId);
      let driverLocation = { lat: 28.5, lng: 77.2 }; // Default fallback
      
      if (driverPos && driverPos[0] && driverPos[0].longitude !== null) {
        driverLocation = {
          lat: driverPos[0].latitude,
          lng: driverPos[0].longitude
        };
      }

      // Get directions from driver to pickup to drop
      const pickup = JSON.parse(ride.pickup);
      const drop = JSON.parse(ride.drop);
      
      const driverToPickup = await getDirections(driverLocation, pickup);
      const pickupToDrop = await getDirections(pickup, drop);

      // Notify passenger
      const passengerSocket = io.sockets.sockets.get(passengerSocketId);
      if (passengerSocket) {
        passengerSocket.emit('rideAssigned', {
          rideId,
          driverId,
          driverMeta: { 
            name: `Driver ${driverId}`, 
            vehicle: "Toyota - ABC123" 
          },
          polyline: driverToPickup.polyline,
          etaSeconds: driverToPickup.etaSeconds,
          distanceMeters: driverToPickup.distanceMeters
        });
      }

      console.log(`Driver ${driverId} accepted ride ${rideId}`);
      
      // Broadcast status update
      io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'ASSIGNED' });

    } catch (error) {
      console.error('Error accepting ride:', error);
      socket.emit('error', { code: 'ACCEPT_ERROR', message: 'Failed to accept ride' });
    }
  });

  // Driver declines ride
  socket.on('declineRide', async (data) => {
    const { rideId, driverId } = data;
    console.log(`Driver ${driverId} declined ride ${rideId}`);
    
    // TODO: Reassign to next nearest driver
    // For now, just notify passenger
    try {
      const ride = await getRideData(rideId);
      const passengerSocketId = connectedPassengers.get(ride.passengerId);
      
      if (passengerSocketId && io.sockets.sockets.get(passengerSocketId)) {
        const passengerSocket = io.sockets.sockets.get(passengerSocketId);
        passengerSocket.emit('error', { 
          code: 'DRIVER_DECLINED', 
          message: 'Driver declined your request. Finding another driver...' 
        });
      }
    } catch (error) {
      console.error('Error handling ride decline:', error);
    }
  });

  // Driver location update
  socket.on('locationUpdate', async (data) => {
    const { rideId, driverId, lat, lng, heading, speed } = data;
    const timestamp = Date.now();

    try {
      // Update driver location using helper function
      await setDriverLocation(driverId, lat, lng);

      // Update last seen without changing status
      if (redisAvailable && redisClient) {
        await redisClient.hSet(`driver:${driverId}`, 'lastSeen', timestamp);
      } else {
        const currentStatus = memoryDriverStatus.get(driverId) || {};
        memoryDriverStatus.set(driverId, { ...currentStatus, lastSeen: timestamp });
      }

      // Broadcast to ride room
      if (rideId) {
        io.to(`ride:${rideId}`).emit('driverLocationUpdate', {
          rideId,
          driverId,
          lat,
          lng,
          heading: heading || 0,
          speed: speed || 0,
          timestamp
        });
      }

      console.log(`Location update from driver ${driverId}: ${lat}, ${lng}`);
    } catch (error) {
      console.error('Error updating driver location:', error);
    }
  });

  // Verify OTP
  socket.on('verifyOTP', async (data) => {
    const { rideId, driverId, otp } = data;

    try {
      const ride = await getRideData(rideId);
      
      if (!ride.passengerId) {
        socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
        return;
      }

      // Generate expected OTP (simple: last 4 digits of rideId)
      const expectedOTP = rideId.slice(-4).toUpperCase();
      
      if (otp.toUpperCase() === expectedOTP) {
        // OTP is correct
        await setRideData(rideId, { status: 'STARTED', startedAt: Date.now() });
        
        // Notify both driver and passenger
        io.to(`ride:${rideId}`).emit('otpVerified', { rideId, status: 'STARTED' });
        io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'STARTED' });
        
        console.log(`OTP verified for ride ${rideId}`);
      } else {
        socket.emit('error', { 
          code: 'INVALID_OTP', 
          message: 'Invalid OTP. Please try again.' 
        });
      }
    } catch (error) {
      console.error('Error verifying OTP:', error);
      socket.emit('error', { code: 'OTP_ERROR', message: 'Failed to verify OTP' });
    }
  });

  // Complete ride
  socket.on('completeRide', async (data) => {
    const { rideId, driverId } = data;

    try {
      // Update ride status
      await setRideData(rideId, {
        status: 'COMPLETED',
        completedAt: Date.now()
      });

      // Set driver back to available
      await setDriverStatus(driverId, 'available', socket.id);

      // Notify ride room
      io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'COMPLETED' });

      console.log(`Ride ${rideId} completed by driver ${driverId}`);

      // TODO: Log to Postgres or file
      const rideData = await getRideData(rideId);
      console.log('Ride completed:', rideData);

      // Clean up ride data after a delay
      setTimeout(async () => {
        if (redisAvailable && redisClient) {
          await redisClient.del(`ride:${rideId}`);
        } else {
          memoryRides.delete(rideId);
        }
      }, 60000); // Clean up after 1 minute

    } catch (error) {
      console.error('Error completing ride:', error);
      socket.emit('error', { code: 'COMPLETE_ERROR', message: 'Failed to complete ride' });
    }
  });

  // Handle disconnection
  socket.on('disconnect', async () => {
    console.log('Client disconnected:', socket.id);
    
    const user = socketToUser.get(socket.id);
    if (user) {
      if (user.type === 'driver') {
        connectedDrivers.delete(user.id);
        
        try {
          // Set driver offline using helper functions
          await setDriverStatus(user.id, 'offline');
          await removeDriverLocation(user.id);
        } catch (error) {
          console.error('Error handling driver disconnect:', error);
        }
      } else {
        connectedPassengers.delete(user.id);
      }
      
      socketToUser.delete(socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Mini-Uber server running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully');
  await redisClient.quit();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});