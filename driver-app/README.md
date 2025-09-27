# Mini-Uber Driver App

React Native driver application built with Expo for the Mini-Uber ride-sharing platform.

## Features

- **Online/Offline Toggle**: Control availability for ride requests
- **Real-time Ride Requests**: Receive and respond to passenger requests
- **Route Simulation**: Simulate movement along polyline for demo purposes
- **Live Location Updates**: Send periodic location updates during rides
- **Interactive Maps**: React Native Maps integration with driver tracking

## Quick Start

```bash
# Install dependencies
npm install

# Start development server
npm start

# Run on Android emulator
npm run android

# Run on iOS simulator
npm run ios
```

## Configuration

### Google Maps API Key
Edit `app.json` and add your Google Maps API key:

```json
{
  "expo": {
    "android": {
      "config": {
        "googleMaps": {
          "apiKey": "YOUR_API_KEY_HERE"
        }
      }
    },
    "ios": {
      "config": {
        "googleMapsApiKey": "YOUR_API_KEY_HERE"
      }
    }
  }
}
```

### Server URL
For development, the app connects to:
- Android Emulator: `http://10.0.2.2:3000`
- iOS Simulator: `http://localhost:3000`
- Physical Device: Update to your computer's IP address

## App Flow

1. **Authentication**: App authenticates as driver on connection
2. **Go Online**: Driver toggles online status and shares location
3. **Receive Requests**: Real-time ride request notifications
4. **Accept/Decline**: Respond to ride requests
5. **Route Simulation**: Simulate movement to pickup/drop locations
6. **Complete Ride**: Mark ride as completed and return to online status

## Socket Events

### Outgoing (Driver → Server)
- `auth` - Authenticate as driver
- `driver:online` - Go online with location
- `driver:offline` - Go offline
- `acceptRide` - Accept ride request
- `declineRide` - Decline ride request
- `locationUpdate` - Send location during ride
- `completeRide` - Mark ride as completed

### Incoming (Server → Driver)
- `authenticated` - Authentication confirmation
- `rideRequest` - New ride request notification
- `rideStatusUpdate` - Ride status changes
- `driver:status` - Driver status confirmation

## Components

- **DriverControls**: Online/offline toggle and ride controls
- **RideRequestModal**: Incoming ride request UI
- **RideStatusBar**: Current status indicator

## Development

```bash
# Install Expo CLI globally
npm install -g @expo/cli

# Clear cache if needed
expo r -c

# View logs
expo logs
```

## Permissions

The app requires location permissions:
- **Android**: `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`
- **iOS**: Location permission when in use

## Troubleshooting

- **Maps not loading**: Check Google Maps API key
- **Can't connect to server**: Verify server URL and port
- **Location not working**: Grant location permissions
- **Build issues**: Clear cache with `expo r -c`