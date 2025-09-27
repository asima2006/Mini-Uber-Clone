# Mini-Uber Passenger App

React Native passenger application built with Expo for the Mini-Uber ride-sharing platform.

## Features

- **Interactive Map**: Tap to select pickup and drop-off locations
- **Ride Requests**: Request rides with real-time driver matching
- **Live Driver Tracking**: Real-time driver location updates on map
- **ETA Updates**: Dynamic estimated time of arrival
- **Ride Status**: Complete ride lifecycle tracking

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

1. **Location Setup**: Grant location permissions and set current location
2. **Select Locations**: Tap map to choose pickup and drop-off points
3. **Request Ride**: Submit ride request to server
4. **Driver Assignment**: Wait for driver acceptance and assignment
5. **Track Driver**: Real-time driver location and ETA updates
6. **Ride Completion**: Receive completion notification

## Socket Events

### Outgoing (Passenger → Server)
- `auth` - Authenticate as passenger
- `rideRequest` - Request a new ride

### Incoming (Server → Passenger)
- `authenticated` - Authentication confirmation
- `rideAssigned` - Driver assigned to ride
- `driverLocationUpdate` - Real-time driver location
- `rideStatusUpdate` - Ride status changes
- `error` - Error notifications

## Components

- **RideRequestPanel**: Location selection and ride request UI
- **RideStatusPanel**: Ride status and driver information
- **LocationPicker**: Map interaction overlay for location selection

## Map Markers

- **Green Pin**: Pickup location
- **Red Pin**: Drop-off location
- **Blue Pin**: Driver location (animated)
- **User Location**: Your current position (native marker)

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
- **No drivers available**: Ensure drivers are online and nearby
- **Build issues**: Clear cache with `expo r -c`