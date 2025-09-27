# Mini-Uber: Real-Time Ride Tracking System

A complete, production-ready monorepo implementing a Mini-Uber application with real-time ride tracking, built with Node.js, React Native (Expo), Socket.IO, and Redis.

## 🏗️ Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        Mini-Uber System                        │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐ │
│  │   Passenger     │    │     Server      │    │     Driver      │ │
│  │     App         │◄──►│   (Node.js)     │◄──►│      App        │ │
│  │   (Expo RN)     │    │  + Socket.IO    │    │   (Expo RN)     │ │
│  └─────────────────┘    └─────────────────┘    └─────────────────┘ │
│                                │                                   │
│                    ┌─────────────────────────┐                    │
│                    │                         │                    │
│            ┌───────▼─────────┐      ┌────────▼─────────┐           │
│            │     Redis       │      │   PostgreSQL     │           │
│            │ (GEO + Cache)   │      │  (Audit Logs)    │           │
│            └─────────────────┘      └──────────────────┘           │
│                                                                    │
│            ┌─────────────────────────────────────────┐             │
│            │          Google Maps API                │             │
│            │      (Directions & Geocoding)           │             │
│            └─────────────────────────────────────────┘             │
└─────────────────────────────────────────────────────────────────────┘
```

## 🔧 Technology Stack

### Backend (`/server`)
- **Node.js** + **Express** - REST API server
- **Socket.IO** - Real-time bidirectional communication
- **Redis** - Fast GEO-spatial queries and caching
- **PostgreSQL** - Audit logs and persistent data (optional)
- **Google Maps Directions API** - Route calculation and ETA

### Frontend Apps
- **Expo (React Native)** - Cross-platform mobile development
- **React Native Maps** - Interactive mapping
- **Socket.IO Client** - Real-time communication
- **Expo Location** - GPS location services

## 📁 Project Structure

```
Mini-Uber-App/
├── server/                     # Backend Node.js server
│   ├── index.js               # Main server file
│   ├── package.json           # Server dependencies
│   ├── .env.example           # Environment variables template
│   ├── scripts/               # Test and simulation scripts
│   │   ├── simulate_driver.js
│   │   ├── simulate_passenger.js
│   │   └── test_flow.js
│   └── migrations/            # PostgreSQL schema
│       └── 001_init.sql
├── driver-app/                # Driver mobile app
│   ├── App.js                 # Main driver app
│   ├── package.json           # Driver app dependencies
│   ├── app.json              # Expo configuration
│   └── src/components/        # UI components
│       ├── DriverControls.js
│       ├── RideRequestModal.js
│       └── RideStatusBar.js
├── passenger-app/             # Passenger mobile app
│   ├── App.js                 # Main passenger app
│   ├── package.json           # Passenger app dependencies
│   ├── app.json              # Expo configuration
│   └── src/components/        # UI components
│       ├── RideRequestPanel.js
│       ├── RideStatusPanel.js
│       └── LocationPicker.js
├── docker-compose.yml         # Redis + PostgreSQL services
└── README.md                  # This file
```

## 🗄️ Redis Schema

### GEO Spatial Data
```
Key: "drivers"
Type: GEO
Description: Driver locations with longitude, latitude
Commands:
  - GEOADD drivers <lng> <lat> <driverId>
  - GEOSEARCH drivers FROMMEMBER|FROMLONLAT <lng> <lat> BYRADIUS <radius> km
  - GEORADIUS drivers <lng> <lat> <radius> km
```

### Driver Status
```
Key: "driver:<driverId>"
Type: HASH
Fields:
  - status: "available"|"busy"|"offline"
  - lastSeen: <timestamp>
  - socketId: <socket_connection_id>
```

### Ride State
```
Key: "ride:<rideId>"
Type: HASH
Fields:
  - passengerId: <passenger_id>
  - driverId: <driver_id>
  - pickup: <JSON_coordinates>
  - drop: <JSON_coordinates>
  - status: "SEARCHING"|"ASSIGNED"|"EN_ROUTE"|"STARTED"|"COMPLETED"
  - createdAt: <timestamp>
  - meta: <JSON_passenger_metadata>
```

## 🚀 Quick Start

### Prerequisites
- Node.js (v16+)
- Docker & Docker Compose
- Expo CLI (`npm install -g @expo/cli`)
- Android Studio / Xcode (for mobile development)

### 1. Start Infrastructure Services
```bash
# Start Redis and PostgreSQL
docker-compose up -d

# Verify services are running
docker-compose ps
```

### 2. Setup Backend Server
```bash
cd server

# Install dependencies
npm install

# Create environment file
cp .env.example .env
# Edit .env file with your Google Maps API key

# Start the server
npm start
# Server will run on http://localhost:3000
```

### 3. Setup Driver App
```bash
cd driver-app

# Install dependencies
npm install

# Start Expo development server
npm start

# Scan QR code with Expo Go app or run on emulator
# For Android emulator: npm run android
# For iOS simulator: npm run ios
```

### 4. Setup Passenger App
```bash
cd passenger-app

# Install dependencies
npm install

# Start Expo development server
npm start

# Scan QR code with Expo Go app or run on emulator
# For Android emulator: npm run android
# For iOS simulator: npm run ios
```

## 🔧 Environment Configuration

### Server Environment Variables (`.env`)
```bash
# Server Configuration
PORT=3000

# Redis Configuration
REDIS_URL=redis://localhost:6379

# Google Maps API Key (Required for directions)
GOOGLE_MAPS_API_KEY=your_actual_api_key_here

# Optional: PostgreSQL Database
PG_HOST=localhost
PG_PORT=5432
PG_DATABASE=mini_uber
PG_USER=postgres
PG_PASSWORD=password
```

### Mobile Apps Configuration
Edit `app.json` in both driver-app and passenger-app:
```json
{
  "expo": {
    "android": {
      "config": {
        "googleMaps": {
          "apiKey": "YOUR_GOOGLE_MAPS_API_KEY_HERE"
        }
      }
    },
    "ios": {
      "config": {
        "googleMapsApiKey": "YOUR_GOOGLE_MAPS_API_KEY_HERE"
      }
    }
  }
}
```

## 🧪 Testing & Validation

### Automated End-to-End Test
```bash
cd server

# Run complete flow simulation
npm test

# This will:
# 1. Connect a simulated driver
# 2. Connect a simulated passenger
# 3. Request a ride
# 4. Accept the ride
# 5. Simulate location updates
# 6. Complete the ride
```

### Manual Testing Steps

#### Step 1: Start Services
```bash
# Terminal 1: Start infrastructure
docker-compose up -d

# Terminal 2: Start server
cd server && npm start

# Terminal 3: Start driver app
cd driver-app && npm start

# Terminal 4: Start passenger app  
cd passenger-app && npm start
```

#### Step 2: Driver App Flow
1. Open driver app on device/emulator
2. Tap **"GO ONLINE"** button
3. ✅ **Expected**: Status changes to "Online - Waiting for rides"
4. Wait for ride request notification

#### Step 3: Passenger App Flow
1. Open passenger app on another device/emulator
2. Tap on map to select **pickup location** (green pin)
3. Tap on map to select **drop location** (red pin)
4. Tap **"REQUEST RIDE"** button
5. ✅ **Expected**: Status changes to "Searching for driver..."

#### Step 4: Ride Assignment
1. Driver receives ride request modal
2. Tap **"ACCEPT"** on driver app
3. ✅ **Expected Events**:
   - Passenger receives "Driver assigned!" notification
   - Driver app shows route polyline
   - Passenger app shows driver marker

#### Step 5: Location Simulation
1. On driver app, tap **"START SIMULATION"**
2. ✅ **Expected Events**:
   - Driver marker moves along route every 2 seconds
   - Passenger receives real-time location updates
   - ETA updates dynamically

#### Step 6: Ride Completion
1. On driver app, tap **"COMPLETE RIDE"**
2. ✅ **Expected Events**:
   - Both apps show "Ride completed" status
   - Ride data is logged to PostgreSQL
   - Driver returns to "Online" status

## 📡 Socket.IO API Reference

### Client → Server Events

#### Authentication
```javascript
socket.emit('auth', {
  type: 'driver'|'passenger', 
  id: 'unique_user_id'
});
```

#### Driver Events
```javascript
// Go online
socket.emit('driver:online', {
  driverId: 'driver_123',
  lat: 28.5355,
  lng: 77.3910
});

// Go offline
socket.emit('driver:offline', {
  driverId: 'driver_123'
});

// Accept ride
socket.emit('acceptRide', {
  rideId: 'ride_uuid',
  driverId: 'driver_123'
});

// Location update during ride
socket.emit('locationUpdate', {
  rideId: 'ride_uuid',
  driverId: 'driver_123',
  lat: 28.5400,
  lng: 77.3920,
  speed: 25,
  heading: 45
});

// Complete ride
socket.emit('completeRide', {
  rideId: 'ride_uuid',
  driverId: 'driver_123'
});
```

#### Passenger Events
```javascript
// Request ride
socket.emit('rideRequest', {
  passengerId: 'passenger_456',
  pickup: { lat: 28.5355, lng: 77.3910 },
  drop: { lat: 28.6139, lng: 77.2090 },
  meta: { name: 'John Doe', phone: '9876543210' }
});
```

### Server → Client Events

#### To Driver
```javascript
// Ride request notification
{
  event: 'rideRequest',
  payload: {
    rideId: 'ride_uuid',
    passengerId: 'passenger_456',
    pickup: { lat: 28.5355, lng: 77.3910 },
    drop: { lat: 28.6139, lng: 77.2090 },
    passengerMeta: { name: 'John Doe' }
  }
}
```

#### To Passenger
```javascript
// Ride assigned notification
{
  event: 'rideAssigned',
  payload: {
    rideId: 'ride_uuid',
    driverId: 'driver_123',
    driverMeta: { 
      name: 'Driver Name', 
      vehicle: 'Toyota Innova - DL01AB1234' 
    },
    polyline: 'encoded_polyline_string',
    etaSeconds: 420,
    distanceMeters: 3200
  }
}

// Driver location update
{
  event: 'driverLocationUpdate',
  payload: {
    rideId: 'ride_uuid',
    driverId: 'driver_123',
    lat: 28.5400,
    lng: 77.3920,
    heading: 45,
    speed: 25,
    timestamp: 1695712345000
  }
}
```

#### Ride Status Updates (Both)
```javascript
{
  event: 'rideStatusUpdate',
  payload: {
    rideId: 'ride_uuid',
    status: 'SEARCHING'|'ASSIGNED'|'EN_ROUTE'|'STARTED'|'COMPLETED'
  }
}
```

## 🛠️ Development Notes

### Network Configuration
- **Development**: Apps connect to `http://10.0.2.2:3000` (Android) or `http://localhost:3000` (iOS)
- **Production**: Update server URL in app configurations

### Google Maps API Setup
1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select existing
3. Enable **Maps SDK for Android/iOS** and **Directions API**
4. Create API credentials
5. Add keys to `.env` and `app.json` files

### Performance Optimizations
- **Location Updates**: Debounced to every 2 seconds and 10 meters minimum distance
- **Redis GEO Queries**: Efficient spatial indexing for driver lookup
- **Socket.IO Rooms**: Isolated communication per ride

### Production Considerations
- Use Redis Cluster for horizontal scaling
- Implement Socket.IO Redis Adapter for multi-server deployment
- Add authentication middleware (JWT/OAuth)
- Implement rate limiting and request validation
- Add monitoring and logging (Winston, PM2)
- Use environment-specific configurations

## 🚨 Troubleshooting

### Common Issues

#### Redis Connection Error
```bash
# Check if Redis is running
docker-compose ps redis

# Restart Redis service
docker-compose restart redis
```

#### Mobile App Not Connecting
1. Ensure server is running on correct port
2. Check firewall settings
3. For Android emulator, use `http://10.0.2.2:3000`
4. For physical device, use your computer's IP address

#### Google Maps Not Loading
1. Verify API key is correctly set in `app.json`
2. Ensure Maps SDK is enabled in Google Cloud Console
3. Check API key restrictions and quotas

#### Location Permissions
1. Grant location permissions when prompted
2. For iOS: Check Privacy settings
3. For Android: Check App permissions in Settings

## 📜 License

MIT License - see LICENSE file for details.

## 🤝 Contributing

1. Fork the repository
2. Create feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open Pull Request

## 📞 Support

For issues and questions:
- Create an issue on GitHub
- Review the troubleshooting section
- Check the Socket.IO API reference

---

**Built with ❤️ for real-time ride sharing experiences**