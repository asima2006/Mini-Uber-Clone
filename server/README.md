# Mini-Uber Server

Backend Node.js server for the Mini-Uber ride-sharing application with real-time Socket.IO communication and Redis-based driver matching.

## Features

- **Real-time Communication**: Socket.IO for bidirectional driver-passenger communication
- **Spatial Queries**: Redis GEO commands for efficient nearest-driver lookups
- **Google Maps Integration**: Directions API for route calculation and ETA
- **Ride Management**: Complete ride lifecycle from request to completion
- **PostgreSQL Logging**: Audit trail of all ride transactions

## Quick Start

```bash
# Install dependencies
npm install

# Setup environment
cp .env.example .env
# Edit .env with your configuration

# Start Redis and PostgreSQL (optional)
docker-compose up -d

# Start the server
npm start
```

## API Endpoints

### REST Endpoints
- `GET /health` - Health check
- `POST /test/seedDriver` - Add test driver (development only)

### Socket.IO Events

#### Authentication
```javascript
socket.emit('auth', { type: 'driver'|'passenger', id: 'user_id' });
```

#### Driver Events
```javascript
// Go online
socket.emit('driver:online', { driverId, lat, lng });

// Accept ride
socket.emit('acceptRide', { rideId, driverId });

// Location update
socket.emit('locationUpdate', { rideId, driverId, lat, lng, speed, heading });

// Complete ride
socket.emit('completeRide', { rideId, driverId });
```

#### Passenger Events
```javascript
// Request ride
socket.emit('rideRequest', {
  passengerId,
  pickup: { lat, lng },
  drop: { lat, lng },
  meta: { name, phone }
});
```

## Testing

```bash
# Run end-to-end test
npm test

# Run individual simulations
node scripts/simulate_driver.js driver_001
node scripts/simulate_passenger.js passenger_001
```

## Environment Variables

See `.env.example` for all configuration options:

- `PORT` - Server port (default: 3000)
- `REDIS_URL` - Redis connection string
- `GOOGLE_MAPS_API_KEY` - Google Maps API key for directions
- `PG_*` - PostgreSQL connection parameters (optional)

## Redis Schema

### Driver Locations
```
GEOADD drivers <lng> <lat> <driverId>
GEORADIUS drivers <lng> <lat> <radius> km
```

### Driver Status
```
HSET driver:<driverId> status available|busy|offline
HSET driver:<driverId> lastSeen <timestamp>
HSET driver:<driverId> socketId <socket_id>
```

### Ride State
```
HSET ride:<rideId> passengerId <passenger_id>
HSET ride:<rideId> driverId <driver_id>
HSET ride:<rideId> status SEARCHING|ASSIGNED|EN_ROUTE|COMPLETED
HSET ride:<rideId> pickup <json_coordinates>
HSET ride:<rideId> drop <json_coordinates>
```

## Development

```bash
# Development mode with auto-reload
npm run dev

# Add test data
curl -X POST http://localhost:3000/test/seedDriver \
  -H "Content-Type: application/json" \
  -d '{"driverId":"test_001","lat":28.5355,"lng":77.3910}'
```