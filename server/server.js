const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const redis = require('redis');
const cors = require('cors');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

// Google Routes API Configuration
const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY || 'YOUR_GOOGLE_API_KEY'; // Add to .env file
const GOOGLE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

// Polyline decoding function
function decodePolyline(str, precision = 5) {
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
    console.log('✅ Connected to Redis');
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

// In-memory storage for socket connections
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

async function getDriverLocation(driverId) {
  if (redisAvailable && redisClient) {
    const positions = await redisClient.geoPos('drivers', driverId);
    if (positions && positions[0] && positions[0].longitude !== null) {
      return {
        lat: positions[0].latitude,
        lng: positions[0].longitude
      };
    }
  } else {
    const location = memoryDrivers.get(driverId);
    if (location) {
      return { lat: location.lat, lng: location.lng };
    }
  }
  return null;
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
    const status = await redisClient.hGet(`driver:${driverId}`, 'status');
    const socketId = await redisClient.hGet(`driver:${driverId}`, 'socketId');
    return { status, socketId };
  } else {
    const driver = memoryDriverStatus.get(driverId);
    return driver ? { status: driver.status, socketId: driver.socketId } : { status: null, socketId: null };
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
    const data = await redisClient.hGetAll(`ride:${rideId}`);
    // Parse JSON strings back to objects
    const parsed = {};
    Object.keys(data).forEach(key => {
      try {
        parsed[key] = JSON.parse(data[key]);
      } catch {
        parsed[key] = data[key];
      }
    });
    return parsed;
  } else {
    return memoryRides.get(rideId) || {};
  }
}

// Constants
const SEARCH_RADIUS_KM = 5; // Initial search radius
const MAX_SEARCH_RADIUS_KM = 20; // Maximum search radius

// Helper function to calculate distance between two points
function calculateDistance(point1, point2) {
  const R = 6371; // Radius of Earth in kilometers
  const dLat = (point2.lat - point1.lat) * Math.PI / 180;
  const dLon = (point2.lng - point1.lng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(point1.lat * Math.PI / 180) * Math.cos(point2.lat * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    redis: redisAvailable ? 'connected' : 'in-memory fallback',
    drivers: redisAvailable ? 'redis' : memoryDrivers.size,
    rides: redisAvailable ? 'redis' : memoryRides.size
  });
});

// Test endpoint to seed drivers
app.post('/test/seedDriver', async (req, res) => {
  const { driverId, lat, lng } = req.body;
  try {
    await setDriverLocation(driverId, lat, lng);
    await setDriverStatus(driverId, 'available', 'test');

    console.log(`Test driver ${driverId} seeded at ${lat}, ${lng}`);
    res.json({ success: true, message: `Driver ${driverId} seeded at ${lat}, ${lng}` });
  } catch (error) {
    console.error('Error seeding driver:', error);
    res.status(500).json({ error: 'Failed to seed driver' });
  }
});

// Route API endpoint to get directions
app.post('/api/route', async (req, res) => {
  const { origin, destination } = req.body;

  if (!origin || !destination || !origin.lat || !origin.lng || !destination.lat || !destination.lng) {
    return res.status(400).json({ error: 'Invalid origin or destination coordinates' });
  }

  try {
    console.log(`🛣️ API ENDPOINT: Fetching route from ${origin.lat},${origin.lng} to ${destination.lat},${destination.lng}`);

    const directions = await getDirections(origin, destination);

    res.json({
      success: true,
      route: {
        polyline: directions.polyline,
        coordinates: directions.coordinates,
        duration: {
          text: `${Math.ceil(directions.etaSeconds / 60)} min`,
          value: directions.etaSeconds
        },
        distance: {
          text: `${(directions.distanceMeters / 1000).toFixed(1)} km`,
          value: directions.distanceMeters
        },
        overview_polyline: {
          points: directions.polyline
        }
      }
    });
  } catch (error) {
    console.error('❌ API ENDPOINT ERROR:', error);
    res.status(500).json({ error: 'Failed to fetch route' });
  }
});

// Real Google Routes API implementation
async function getDirections(origin, destination) {
  try {
    console.log(`🌐 GOOGLE API: Requesting route from (${origin.lat}, ${origin.lng}) to (${destination.lat}, ${destination.lng})`);
    
    const requestBody = {
      origin: {
        location: {
          latLng: {
            latitude: origin.lat,
            longitude: origin.lng
          }
        }
      },
      destination: {
        location: {
          latLng: {
            latitude: destination.lat,
            longitude: destination.lng
          }
        }
      },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      computeAlternativeRoutes: false,
      routeModifiers: {
        avoidTolls: false,
        avoidHighways: false,
        avoidFerries: false
      },
      languageCode: "en-US",
      units: "METRIC"
    };

    const response = await axios.post(GOOGLE_ROUTES_URL, requestBody, {
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_API_KEY,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'
      }
    });

    if (response.data && response.data.routes && response.data.routes.length > 0) {
      const route = response.data.routes[0];
      console.log(`✅ GOOGLE API: Route received - ${route.distanceMeters}m, ${route.duration}`);

      // Decode the polyline to get route coordinates
      const coordinates = decodePolyline(route.polyline.encodedPolyline);
      console.log(`🗺️ DECODED ROUTE: ${coordinates.length} coordinate points`);

      return {
        polyline: route.polyline.encodedPolyline,
        etaSeconds: parseInt(route.duration.replace('s', '')),
        distanceMeters: route.distanceMeters,
        coordinates: coordinates
      };
    } else {
      throw new Error('No routes found in response');
    }
  } catch (error) {
    console.error('❌ GOOGLE API ERROR:', error.message);
    if (error.response) {
      console.error('❌ API Response Status:', error.response.status);
      console.error('❌ API Response Data:', error.response.data);
    }
    throw new Error('Unable to generate route - Google API error');
  }
}

// Find nearest available drivers using Redis or memory
async function findNearestDrivers(pickup, maxDrivers = 5) {
  console.log(`🔍 DEBUG: Searching drivers near pickup: ${pickup.lat}, ${pickup.lng}`);
  
  if (redisAvailable && redisClient) {
    return await findNearestDriversRedis(pickup, maxDrivers);
  } else {
    return await findNearestDriversMemory(pickup, maxDrivers);
  }
}

async function findNearestDriversRedis(pickup, maxDrivers = 5) {
  let radius = SEARCH_RADIUS_KM;
  
  while (radius <= MAX_SEARCH_RADIUS_KM) {
    try {
      console.log(`🔍 Redis: Searching within ${radius}km`);
      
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

      console.log(`🔍 Redis: Found ${nearbyDrivers.length} drivers in ${radius}km radius`);

      if (nearbyDrivers.length === 0) {
        radius += 2;
        continue;
      }

      const availableDrivers = [];
      for (const driver of nearbyDrivers) {
        let driverId, distance;
        
        if (Array.isArray(driver)) {
          driverId = driver[0];
          distance = parseFloat(driver[1]) || 0;
        } else {
          driverId = driver;
          distance = 0;
        }
        
        const driverData = await getDriverStatus(driverId);
        console.log(`🔍 DEBUG: Checking driver ${driverId}, status: ${driverData.status}, distance: ${distance}km`);
        
        if (driverData.status === 'available') {
          availableDrivers.push({ driverId, distance });
          console.log(`🔍 DEBUG: Driver ${driverId} added to available list`);
        }
      }

      if (availableDrivers.length > 0) {
        return availableDrivers.sort((a, b) => a.distance - b.distance);
      }

      radius += 2;
    } catch (error) {
      console.error('Error in Redis driver search:', error);
      return [];
    }
  }
  return [];
}

async function findNearestDriversMemory(pickup, maxDrivers = 5) {
  const availableDrivers = [];

  console.log(`🔍 Memory: Total driver locations:`, Array.from(memoryDrivers.entries()));
  console.log(`🔍 Memory: Driver statuses:`, Array.from(memoryDriverStatus.entries()));

  for (const [driverId, location] of memoryDrivers) {
    const driver = memoryDriverStatus.get(driverId);
    console.log(`🔍 DEBUG: Checking driver ${driverId}, status:`, driver?.status, 'location:', location);

    if (driver && driver.status === 'available') {
      const distance = calculateDistance(pickup, { lat: location.lat, lng: location.lng });
      console.log(`🔍 DEBUG: Distance to driver ${driverId}: ${distance.toFixed(2)}km`);

      if (distance <= MAX_SEARCH_RADIUS_KM) {
        availableDrivers.push({ driverId, distance });
        console.log(`🔍 DEBUG: Driver ${driverId} added to available list`);
      } else {
        console.log(`🔍 DEBUG: Driver ${driverId} too far (${distance.toFixed(2)}km > ${MAX_SEARCH_RADIUS_KM}km)`);
      }
    }
  }

  console.log(`🔍 DEBUG: Found ${availableDrivers.length} available drivers`);
  return availableDrivers
    .sort((a, b) => a.distance - b.distance)
    .slice(0, maxDrivers);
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
      await setDriverLocation(driverId, lat, lng);
      await setDriverStatus(driverId, 'available', socket.id);

      console.log(`Driver ${driverId} is now online at ${lat}, ${lng}`);
      socket.emit('driver:status', { status: 'online' });
    } catch (error) {
      console.error('Error setting driver online:', error);
      socket.emit('error', { code: 'SERVER_ERROR', message: 'Failed to go online' });
    }
  });

  // Driver goes offline
  socket.on('driver:offline', async (data) => {
    const { driverId } = data;

    try {
      await removeDriverLocation(driverId);
      await setDriverStatus(driverId, 'offline');

      console.log(`Driver ${driverId} is now offline`);
      socket.emit('driver:status', { status: 'offline' });
    } catch (error) {
      console.error('Error setting driver offline:', error);
      socket.emit('error', { code: 'SERVER_ERROR', message: 'Failed to go offline' });
    }
  });

  // Passenger requests a ride
  socket.on('rideRequest', async (data) => {
    const { passengerId, pickup, drop, distance, meta } = data;
    const rideId = uuidv4();

    console.log(`🚗 SERVER: Ride request from passenger ${passengerId}`);
    console.log(`📍 SERVER: PICKUP: ${pickup.lat}, ${pickup.lng}`);
    console.log(`🎯 SERVER: DESTINATION: ${drop.lat}, ${drop.lng}`);
    console.log(`📏 SERVER: Distance: ${distance?.toFixed(2)}km`);

    try {
      // Find nearest drivers
      const nearestDrivers = await findNearestDrivers(pickup, 3);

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
        pickup,
        drop,
        distance,
        status: 'SEARCHING',
        createdAt: Date.now(),
        meta: meta || {}
      });

      // Emit ride request to the nearest driver
      const selectedDriver = nearestDrivers[0];
      const driverData = await getDriverStatus(selectedDriver.driverId);
      const driverSocketId = driverData.socketId;

      console.log(`🔍 DEBUG: Selected driver: ${selectedDriver.driverId}`);
      console.log(`🔍 DEBUG: Driver socket ID: ${driverSocketId}`);

      if (driverSocketId && io.sockets.sockets.get(driverSocketId)) {
        const driverSocket = io.sockets.sockets.get(driverSocketId);

        driverSocket.emit('rideRequest', {
          rideId,
          passengerId,
          pickup,
          drop,
          distance,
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

      if (!ride || !ride.passengerId) {
        socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
        return;
      }

      // Generate 4-digit OTP for pickup verification
      const otp = Math.floor(1000 + Math.random() * 9000).toString();

      // Update ride with driver info and OTP
      await setRideData(rideId, {
        driverId,
        status: 'ASSIGNED',
        otp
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

      // Get driver's current location
      const driverLocation = await getDriverLocation(driverId);
      if (!driverLocation) {
        throw new Error('Driver location not available');
      }

      // Generate TWO routes:
      // 1. Driver to Pickup location
      console.log(`🚗 GETTING DRIVER ROUTE: From driver (${driverLocation.lat}, ${driverLocation.lng}) to pickup (${ride.pickup.lat}, ${ride.pickup.lng})`);
      const driverToPickupRoute = await getDirections(
        { lat: driverLocation.lat, lng: driverLocation.lng },
        { lat: ride.pickup.lat, lng: ride.pickup.lng }
      );

      // 2. Pickup to Destination (for passenger to see full trip route)
      console.log(`🛣️ GETTING TRIP ROUTE: From pickup (${ride.pickup.lat}, ${ride.pickup.lng}) to drop (${ride.drop.lat}, ${ride.drop.lng})`);
      const pickupToDestinationRoute = await getDirections(ride.pickup, ride.drop);

      // Notify passenger with trip route (pickup to destination)
      const passengerSocket = io.sockets.sockets.get(passengerSocketId);
      if (passengerSocket) {
        passengerSocket.emit('rideAssigned', {
          rideId,
          driverId,
          driverMeta: {
            name: `Driver ${driverId}`,
            vehicle: "Toyota Innova - ABC123"
          },
          otp: otp,
          // Send pickup-to-destination route to passenger
          polyline: pickupToDestinationRoute.polyline,
          routeCoordinates: pickupToDestinationRoute.coordinates,
          etaSeconds: pickupToDestinationRoute.etaSeconds,
          distanceMeters: pickupToDestinationRoute.distanceMeters,
          // Also send driver's ETA to pickup
          driverEtaToPickup: driverToPickupRoute.etaSeconds
        });
        console.log(`📱 PASSENGER: Sent trip route (${pickupToDestinationRoute.coordinates.length} points)`);
      }

      // Send driver route (driver to pickup) to driver
      socket.emit('routeAssigned', {
        rideId,
        // Send driver-to-pickup route to driver
        routeCoordinates: driverToPickupRoute.coordinates,
        polyline: driverToPickupRoute.polyline,
        etaSeconds: driverToPickupRoute.etaSeconds,
        distanceMeters: driverToPickupRoute.distanceMeters,
        routeType: 'TO_PICKUP',
        // Include pickup and drop locations that driver app expects
        pickup: {
          lat: ride.pickup.lat,
          lng: ride.pickup.lng
        },
        drop: {
          lat: ride.drop.lat,
          lng: ride.drop.lng
        },
        // Also include trip route for later use
        tripRoute: {
          coordinates: pickupToDestinationRoute.coordinates,
          polyline: pickupToDestinationRoute.polyline,
          etaSeconds: pickupToDestinationRoute.etaSeconds,
          distanceMeters: pickupToDestinationRoute.distanceMeters
        }
      });
      console.log(`🚗 DRIVER: Sent route to pickup (${driverToPickupRoute.coordinates.length} points)`);

      console.log(`✅ Driver ${driverId} accepted ride ${rideId} - Two routes generated: Driver→Pickup & Pickup→Destination`);

      // Broadcast status update
      io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'ASSIGNED' });
    } catch (error) {
      console.error('❌ ERROR in acceptRide:', error);
      socket.emit('error', { code: 'ROUTE_ERROR', message: 'Failed to generate route' });
    }
  });

  // Driver declines ride
  socket.on('declineRide', async (data) => {
    const { rideId, driverId } = data;
    console.log(`Driver ${driverId} declined ride ${rideId}`);

    try {
      const ride = await getRideData(rideId);
      if (ride && ride.passengerId) {
        const passengerSocketId = connectedPassengers.get(ride.passengerId);

        if (passengerSocketId && io.sockets.sockets.get(passengerSocketId)) {
          const passengerSocket = io.sockets.sockets.get(passengerSocketId);
          passengerSocket.emit('error', {
            code: 'DRIVER_DECLINED',
            message: 'Driver declined your request. Finding another driver...'
          });
        }
      }
    } catch (error) {
      console.error('Error handling ride decline:', error);
    }
  });

  // Driver location update (Real GPS tracking)
  socket.on('locationUpdate', async (data) => {
    const { rideId, driverId, lat, lng, heading, speed, accuracy, timestamp } = data;

    try {
      // Update driver location
      await setDriverLocation(driverId, lat, lng);

      // Update driver last seen
      if (redisAvailable && redisClient) {
        await redisClient.hSet(`driver:${driverId}`, 'lastSeen', timestamp || Date.now());
      } else {
        const currentStatus = memoryDriverStatus.get(driverId) || {};
        memoryDriverStatus.set(driverId, { ...currentStatus, lastSeen: timestamp || Date.now() });
      }

      // Check proximity to pickup location for ride status updates
      if (rideId) {
        const ride = await getRideData(rideId);
        if (ride && ride.pickup && ride.status === 'ACCEPTED') {
          // Calculate distance to pickup location
          const driverLocation = { lat, lng };
          const pickupLocation = { lat: ride.pickup.lat, lng: ride.pickup.lng };
          const distanceToPickup = calculateDistance(driverLocation, pickupLocation);
          
          console.log(`🎯 PROXIMITY CHECK: Driver ${driverId} is ${distanceToPickup.toFixed(0)}m from pickup`);
          
          // If driver is within 50 meters of pickup, trigger pickup status
          if (distanceToPickup <= 50) {
            console.log(`🎯 ARRIVAL DETECTED: Driver ${driverId} arrived at pickup location!`);
            
            // Update ride status to PICKUP
            const updatedRide = { ...ride, status: 'PICKUP' };
            await setRideData(rideId, updatedRide);
            
            // Notify both driver and passenger about arrival
            io.to(`ride:${rideId}`).emit('rideStatusUpdate', {
              rideId,
              status: 'PICKUP',
              message: 'Driver has arrived at pickup location. Please verify OTP.',
              timestamp: Date.now()
            });
            
            // Specifically notify the driver to show OTP verification
            socket.emit('driverArrivedAtPickup', {
              rideId,
              message: 'You have arrived at the pickup location. Please verify OTP with passenger.',
              otp: ride.otp
            });
            
            console.log(`✅ PICKUP STATUS: Ride ${rideId} status updated to PICKUP, OTP: ${ride.otp}`);
          }
        }
      }

      // Broadcast to ride room (real-time tracking)
      if (rideId) {
        io.to(`ride:${rideId}`).emit('driverLocationUpdate', {
          rideId,
          driverId,
          lat,
          lng,
          heading: heading || 0,
          speed: speed || 0,
          accuracy: accuracy || 0,
          timestamp: timestamp || Date.now()
        });
      }

      console.log(`📡 Location update from driver ${driverId}: ${lat.toFixed(6)}, ${lng.toFixed(6)}`);
    } catch (error) {
      console.error('Error updating driver location:', error);
    }
  });

  // Verify OTP for pickup confirmation
  socket.on('verifyOTP', async (data) => {
    const { rideId, driverId, otp } = data;

    try {
      const ride = await getRideData(rideId);
      if (!ride || !ride.passengerId) {
        socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
        return;
      }

      if (ride.otp !== otp) {
        socket.emit('error', { code: 'INVALID_OTP', message: 'Invalid OTP. Please check the code with passenger.' });
        return;
      }

      // OTP verified - start the trip
      await setRideData(rideId, { status: 'STARTED', startedAt: Date.now() });

      console.log(`OTP verified for ride ${rideId}. Trip started.`);

      // Notify both driver and passenger that trip has started
      io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'STARTED' });
      socket.emit('otpVerified', { rideId, status: 'STARTED' });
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

      // Clean up ride data after a delay
      setTimeout(async () => {
        try {
          if (redisAvailable && redisClient) {
            await redisClient.del(`ride:${rideId}`);
          } else {
            memoryRides.delete(rideId);
          }
          console.log(`Cleaned up ride ${rideId}`);
        } catch (error) {
          console.error('Error cleaning up ride:', error);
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
          // Set driver offline
          await setDriverStatus(user.id, 'offline');
          await removeDriverLocation(user.id);
        } catch (error) {
          console.error('Error handling driver disconnect:', error);
        }

        console.log(`Driver ${user.id} disconnected and set offline`);
      } else {
        connectedPassengers.delete(user.id);
        console.log(`Passenger ${user.id} disconnected`);
      }

      socketToUser.delete(socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Mini-Uber server running on port ${PORT}`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
  console.log(`💾 Storage: ${redisAvailable ? 'Redis + Memory' : 'Memory only'}`);
  console.log(`🗺️ Google Routes API: ${GOOGLE_API_KEY !== 'YOUR_GOOGLE_API_KEY' ? 'Configured' : 'Not configured'}`);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully');
  if (redisClient && redisAvailable) {
    try {
      await redisClient.quit();
    } catch (error) {
      console.error('Error closing Redis connection:', error);
    }
  }
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});