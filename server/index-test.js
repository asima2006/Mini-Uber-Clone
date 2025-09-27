const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const { log } = require('console');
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

  // Coordinates have variable length when encoded, so just keep
  // track of whether we've hit the end of the string. In each
  // loop iteration, a single coordinate is decoded.
  while (index < str.length) {

    // Reset shift, result, and byte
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

// Middleware
app.use(cors());
app.use(express.json());

// In-memory storage for testing (production would use Redis)
const connectedDrivers = new Map(); // driverId -> socketId
const connectedPassengers = new Map(); // passengerId -> socketId
const socketToUser = new Map(); // socketId -> { type, id }
const driverLocations = new Map(); // driverId -> { lat, lng, timestamp }
const driverStatus = new Map(); // driverId -> { status, lastSeen, socketId }
const activeRides = new Map(); // rideId -> ride data

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    mode: 'in-memory',
    drivers: driverLocations.size,
    rides: activeRides.size
  });
});

// Test endpoint to seed drivers
app.post('/test/seedDriver', (req, res) => {
  const { driverId, lat, lng } = req.body;
  try {
    driverLocations.set(driverId, { lat, lng, timestamp: Date.now() });
    driverStatus.set(driverId, { status: 'available', lastSeen: Date.now(), socketId: 'test' });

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

    // Get directions using the Google Routes API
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

// Find nearest available drivers
function findNearestDrivers(pickup, maxDrivers = 5) {
  const availableDrivers = [];

  console.log(`🔍 DEBUG: Searching drivers near pickup: ${pickup.lat}, ${pickup.lng}`);
  console.log(`🔍 DEBUG: Total driver locations:`, Array.from(driverLocations.entries()));
  console.log(`🔍 DEBUG: Driver statuses:`, Array.from(driverStatus.entries()));

  for (const [driverId, location] of driverLocations) {
    const driver = driverStatus.get(driverId);
    console.log(`🔍 DEBUG: Checking driver ${driverId}, status:`, driver?.status, 'location:', location);

    if (driver && driver.status === 'available') {
      const distance = calculateDistance(pickup, { lat: location.lat, lng: location.lng });
      console.log(`🔍 DEBUG: Distance to driver ${driverId}: ${distance.toFixed(2)}km`);

      if (distance <= 20) { // 20km max radius
        availableDrivers.push({ driverId, distance });
        console.log(`🔍 DEBUG: Driver ${driverId} added to available list`);
      } else {
        console.log(`🔍 DEBUG: Driver ${driverId} too far (${distance.toFixed(2)}km > 20km)`);
      }
    }
  }

  console.log(`🔍 DEBUG: Found ${availableDrivers.length} available drivers`);
  return availableDrivers
    .sort((a, b) => a.distance - b.distance)
    .slice(0, maxDrivers);
}

// Real Google Routes API implementation
async function getDirections(origin, destination) {
  try {
    console.log(`🌐 GOOGLE API: Requesting route from (${origin.lat}, ${origin.lng}) to (${destination.lat}, ${destination.lng})`);
    const url = `${GOOGLE_ROUTES_URL}?key=${GOOGLE_API_KEY}`;
    log(url);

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


// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  // Authentication
  socket.on('auth', (data) => {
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
  socket.on('driver:online', (data) => {
    const { driverId, lat, lng } = data;

    driverLocations.set(driverId, { lat, lng, timestamp: Date.now() });
    driverStatus.set(driverId, { status: 'available', lastSeen: Date.now(), socketId: socket.id });

    console.log(`Driver ${driverId} is now online at ${lat}, ${lng}`);
    socket.emit('driver:status', { status: 'online' });
  });

  // Driver goes offline
  socket.on('driver:offline', (data) => {
    const { driverId } = data;

    driverLocations.delete(driverId);
    const driver = driverStatus.get(driverId);
    if (driver) {
      driver.status = 'offline';
      driver.lastSeen = Date.now();
    }

    console.log(`Driver ${driverId} is now offline`);
    socket.emit('driver:status', { status: 'offline' });
  });

  // Passenger requests a ride
  socket.on('rideRequest', (data) => {
    const { passengerId, pickup, drop, distance, meta } = data;
    const rideId = uuidv4();

    console.log(`🚗 SERVER: Ride request from passenger ${passengerId}`);
    console.log(`📍 SERVER: PICKUP COORDINATES: Lat: ${pickup.lat}, Lng: ${pickup.lng}`);
    console.log(`🎯 SERVER: DESTINATION COORDINATES: Lat: ${drop.lat}, Lng: ${drop.lng}`);
    console.log(`� SERVER: Distance from passenger: ${distance?.toFixed(2)}km`);
    console.log(`🔍 SERVER: Full ride request data:`, { passengerId, pickup, drop, distance, meta });

    // Find nearest drivers
    const nearestDrivers = findNearestDrivers(pickup, 3);

    if (nearestDrivers.length === 0) {
      socket.emit('error', {
        code: 'NO_DRIVERS_AVAILABLE',
        message: 'No drivers available in your area'
      });
      return;
    }

    // Store ride request
    activeRides.set(rideId, {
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
    const driverData = driverStatus.get(selectedDriver.driverId);
    const driverSocketId = driverData?.socketId;

    console.log(`🔍 DEBUG: Selected driver: ${selectedDriver.driverId}`);
    console.log(`🔍 DEBUG: Driver socket ID from status: ${driverSocketId}`);
    console.log(`🔍 DEBUG: Driver status:`, driverData);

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
      const ride = activeRides.get(rideId);
      ride.status = 'PENDING';

      socket.emit('rideStatusUpdate', { rideId, status: 'PENDING' });
    } else {
      socket.emit('error', {
        code: 'DRIVER_UNAVAILABLE',
        message: 'Selected driver is no longer available'
      });
    }
  });

  // Driver accepts ride
  socket.on('acceptRide', async (data) => {
    const { rideId, driverId } = data;

    const ride = activeRides.get(rideId);

    if (!ride) {
      socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
      return;
    }

    try {
      // Generate 4-digit OTP for pickup verification
      const otp = Math.floor(1000 + Math.random() * 9000).toString();

      // Update ride with driver info and OTP
      ride.driverId = driverId;
      ride.status = 'ASSIGNED';
      ride.otp = otp;

      // Update driver status to busy
      const driver = driverStatus.get(driverId);
      if (driver) {
        driver.status = 'busy';
      }

      // Create ride room
      socket.join(`ride:${rideId}`);

      // Add passenger to room
      const passengerSocketId = connectedPassengers.get(ride.passengerId);
      if (passengerSocketId && io.sockets.sockets.get(passengerSocketId)) {
        io.sockets.sockets.get(passengerSocketId).join(`ride:${rideId}`);
      }

      // Get driver's current location
      const driverLocation = driverLocations.get(driverId);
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
  socket.on('declineRide', (data) => {
    const { rideId, driverId } = data;
    console.log(`Driver ${driverId} declined ride ${rideId}`);

    const ride = activeRides.get(rideId);
    if (ride) {
      const passengerSocketId = connectedPassengers.get(ride.passengerId);

      if (passengerSocketId && io.sockets.sockets.get(passengerSocketId)) {
        const passengerSocket = io.sockets.sockets.get(passengerSocketId);
        passengerSocket.emit('error', {
          code: 'DRIVER_DECLINED',
          message: 'Driver declined your request. Finding another driver...'
        });
      }
    }
  });

  // Driver location update
  socket.on('locationUpdate', (data) => {
    const { rideId, driverId, lat, lng, heading, speed } = data;
    const timestamp = Date.now();

    // Update driver location
    driverLocations.set(driverId, { lat, lng, timestamp });

    // Update driver last seen
    const driver = driverStatus.get(driverId);
    if (driver) {
      driver.lastSeen = timestamp;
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
  });

  // Verify OTP for pickup confirmation
  socket.on('verifyOTP', (data) => {
    const { rideId, driverId, otp } = data;

    const ride = activeRides.get(rideId);
    if (!ride) {
      socket.emit('error', { code: 'RIDE_NOT_FOUND', message: 'Ride not found' });
      return;
    }

    if (ride.otp !== otp) {
      socket.emit('error', { code: 'INVALID_OTP', message: 'Invalid OTP. Please check the code with passenger.' });
      return;
    }

    // OTP verified - start the trip
    ride.status = 'STARTED';

    console.log(`OTP verified for ride ${rideId}. Trip started.`);

    // Notify both driver and passenger that trip has started
    io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'STARTED' });
    socket.emit('otpVerified', { rideId, status: 'STARTED' });
  });

  // Complete ride
  socket.on('completeRide', (data) => {
    const { rideId, driverId } = data;

    const ride = activeRides.get(rideId);
    if (ride) {
      ride.status = 'COMPLETED';
      ride.completedAt = Date.now();
    }

    // Set driver back to available
    const driver = driverStatus.get(driverId);
    if (driver) {
      driver.status = 'available';
    }

    // Notify ride room
    io.to(`ride:${rideId}`).emit('rideStatusUpdate', { rideId, status: 'COMPLETED' });

    console.log(`Ride ${rideId} completed by driver ${driverId}`);

    // Clean up ride data after a delay
    setTimeout(() => {
      activeRides.delete(rideId);
      console.log(`Cleaned up ride ${rideId}`);
    }, 60000); // Clean up after 1 minute
  });

  // Handle disconnection
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);

    const user = socketToUser.get(socket.id);
    if (user) {
      if (user.type === 'driver') {
        connectedDrivers.delete(user.id);

        // Set driver offline
        const driver = driverStatus.get(user.id);
        if (driver) {
          driver.status = 'offline';
        }
        driverLocations.delete(user.id);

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
  console.log(`Mini-Uber server running on port ${PORT} (IN-MEMORY MODE)`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log('Note: Using in-memory storage for testing. Start Redis for production mode.');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});