import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Alert, TouchableOpacity, Switch } from 'react-native';
import MapView, { Marker, AnimatedRegion, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import io from 'socket.io-client';

// Debug Logger for comprehensive debugging
class DebugLogger {
  constructor(appType) {
    this.appType = appType.toUpperCase();
    this.enabled = true;
  }

  log(message, level = 'INFO', data = null) {
    if (!this.enabled) return;
    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${this.appType}] [${level}]`;
    console.log(`${prefix} ${message}`);
    if (data) {
      console.log(`${prefix} DATA:`, JSON.stringify(data, null, 2));
    }
  }

  error(message, data = null) { this.log(`❌ ${message}`, 'ERROR', data); }
  success(message, data = null) { this.log(`✅ ${message}`, 'SUCCESS', data); }
  info(message, data = null) { this.log(`ℹ️ ${message}`, 'INFO', data); }
  logSocketEvent(event, direction, data = null) {
    const arrow = direction === 'emit' ? '📤' : '📥';
    this.log(`${arrow} Socket ${direction.toUpperCase()}: ${event}`, 'SOCKET', data);
  }
  logStateChange(stateName, oldValue, newValue) {
    this.log(`🔄 STATE: ${stateName}`, 'STATE', { from: oldValue, to: newValue });
  }
}

const debug = new DebugLogger('PASSENGER');

const DELHI_REGION = {
  latitude: 28.5355,
  longitude: 77.3910,
  latitudeDelta: 0.0922,
  longitudeDelta: 0.0421,
};

const BACKEND_URI = 'https://92421b64ec90.ngrok-free.app';

export default function App() {
  const [currentLocation, setCurrentLocation] = useState(null);
  const [socket, setSocket] = useState(null);
  const [pickupLocation, setPickupLocation] = useState(null);
  const [dropLocation, setDropLocation] = useState(null);
  const [isPickupConfirmed, setIsPickupConfirmed] = useState(false);
  const [isDestinationConfirmed, setIsDestinationConfirmed] = useState(false);
  const [rideDistance, setRideDistance] = useState(null);
  const [activeRide, setActiveRide] = useState(null);
  const [rideStatus, setRideStatus] = useState('IDLE');
  const [driverLocation, setDriverLocation] = useState(null);
  const [routeCoordinates, setRouteCoordinates] = useState([]);
  const [eta, setEta] = useState(null);
  const [otp, setOtp] = useState(null);
  
  const mapRef = useRef(null);
  const passengerId = useRef('passenger_' + Math.random().toString(36).substr(2, 9)).current;
  const driverAnimatedRegion = useRef(new AnimatedRegion({
    latitude: DELHI_REGION.latitude,
    longitude: DELHI_REGION.longitude,
    latitudeDelta: 0,
    longitudeDelta: 0,
  })).current;

  useEffect(() => {
    initializeLocation();
    initializeSocket();
    
    return () => {
      if (socket) {
        socket.disconnect();
      }
    };
  }, []);

  const initializeLocation = async () => {
    try {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Location Permission Required', 
          'This app requires location access to show your current position and request rides. Please grant location permission in your device settings.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Retry', onPress: initializeLocation() }
          ]
        );
        return;
      }

      let location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        timeout: 10000,
        maximumAge: 60000
      });
      
      const newLocation = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };
      
      console.log(`📍 PASSENGER GPS: ${newLocation.latitude}, ${newLocation.longitude}`);
      setCurrentLocation(newLocation);
      setPickupLocation(newLocation);
    } catch (error) {
      console.error('Error getting location:', error);
      
      let errorMessage = 'Unable to get your current location.';
      if (error.code === 'E_LOCATION_TIMEOUT') {
        errorMessage = 'Location request timed out. Please make sure GPS is enabled and try again.';
      } else if (error.code === 'E_LOCATION_UNAVAILABLE') {
        errorMessage = 'Location services are not available. Please enable GPS and try again.';
      } else if (error.code === 'E_LOCATION_DENIED') {
        errorMessage = 'Location permission was denied. Please enable location access in settings.';
      }
      
      Alert.alert(
        'Location Error', 
        errorMessage,
        [
          { text: 'Use Default Location', onPress: () => {
            setCurrentLocation(DELHI_REGION);
            setPickupLocation(DELHI_REGION);
          }},
          { text: 'Retry', onPress: initializeLocation }
        ]
      );
    }
  };

  const initializeSocket = () => {
    console.log(`🔌 PASSENGER: Initializing connection to ${BACKEND_URI}`);
    console.log('🔌 PASSENGER: Starting socket connection...');
    
    const newSocket = io(BACKEND_URI, {
      timeout: 15000,
      transports: ['websocket', 'polling'],
      forceNew: true,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 2000
    });

    newSocket.on('connect', () => {
      console.log('✅ PASSENGER: Successfully connected to server');
      console.log(`🔗 PASSENGER: Connected to ${BACKEND_URI}`);
      debug.success('Connected to server');
      
      const authData = { type: 'passenger', id: passengerId };
      console.log(`🔑 PASSENGER: Sending auth data:`, authData);
      newSocket.emit('auth', authData);
    });

    newSocket.on('connect_error', (error) => {
      console.error('❌ PASSENGER: Connection error:', error);
      console.error(`❌ PASSENGER: Failed to connect to: ${BACKEND_URI}`);
      console.error('❌ PASSENGER: Error details:', error.message);
      
      Alert.alert(
        'Connection Failed',
        `Cannot connect to Mini-Uber server!\n\nServer: ${BACKEND_URI}\nError: ${error.message || 'Unknown error'}\n\nPlease check:\n• Internet connection\n• Server is running\n• Correct server URL`,
        [
          { text: 'Retry Connection', onPress: () => {
            console.log('🔄 PASSENGER: Retrying connection...');
            newSocket.connect();
          }},
          { text: 'OK' }
        ]
      );
    });

    newSocket.on('disconnect', (reason) => {
      console.log('Socket disconnected:', reason);
      if (reason === 'io server disconnect') {
        // Server disconnected us, try to reconnect
        newSocket.connect();
      }
    });

    newSocket.on('authenticated', (data) => {
      console.log('✅ PASSENGER: Successfully authenticated:', data);
      debug.success('Authentication successful');
      
      Alert.alert('Connected!', 'Successfully connected to Mini-Uber server. You can now request rides.', [
        { text: 'OK' }
      ]);
    });

    newSocket.on('rideAssigned', (data) => {
      debug.logSocketEvent('rideAssigned', 'receive', data);
      try {
        debug.logStateChange('activeRide', activeRide, data);
        setActiveRide(data);
        debug.logStateChange('rideStatus', rideStatus, 'ASSIGNED');
        setRideStatus('ASSIGNED');
        setEta(data.etaSeconds);
        setOtp(data.otp);
        
        // Set route coordinates for map display
        if (data.routeCoordinates && data.routeCoordinates.length > 0) {
          setRouteCoordinates(data.routeCoordinates);
          debug.success(`🗺️ Route received with ${data.routeCoordinates.length} points`);
        } else {
          debug.error('No route coordinates in rideAssigned data');
        }
        
        // Show OTP and ETA to passenger
        let etaText = '';
        if (typeof data.etaSeconds === 'number') {
          const etaMin = Math.ceil(data.etaSeconds / 60);
          etaText = `\n\nEstimated time to pickup: ${etaMin} min`;
        }
        Alert.alert('Driver Assigned!', `Your pickup OTP is: ${data.otp}\n\nRoute loaded with ${data.routeCoordinates?.length || 0} waypoints.${etaText}\n\nShare the OTP with your driver for verification.`, [
          { text: 'OK' }
        ]);
        
        // Driver location will be set when real location updates arrive
      } catch (error) {
        console.error('Error processing ride assignment:', error);
        Alert.alert('Error', 'There was an error processing your ride assignment. Please try again.');
      }
    });

    newSocket.on('driverLocationUpdate', (data) => {
      console.log('Driver location update:', data);
      try {
        if (data.lat && data.lng) {
          const newDriverLocation = {
            latitude: parseFloat(data.lat),
            longitude: parseFloat(data.lng),
          };
          
          setDriverLocation(newDriverLocation);
          
          // Animate driver marker to new position
          driverAnimatedRegion.timing({
            latitude: parseFloat(data.lat),
            longitude: parseFloat(data.lng),
            duration: 2000,
          }).start();
        }
      } catch (error) {
        console.error('Error processing driver location update:', error);
      }
    });

    newSocket.on('rideStatusUpdate', (data) => {
      console.log('Ride status update:', data);
      try {
          setRideStatus(data.status);

          // Show ETA to drop after pickup
          if (data.status === 'STARTED' && activeRide && activeRide.tripRoute && typeof activeRide.tripRoute.etaSeconds === 'number') {
            const etaMin = Math.ceil(activeRide.tripRoute.etaSeconds / 60);
            Alert.alert('Trip Started', `Estimated time to destination: ${etaMin} min`);
          }

          if (data.status === 'COMPLETED') {
            console.log('✅ PASSENGER: Ride completed');
            setActiveRide(null);
            setRouteCoordinates([]);
            setEta(null);
            setOtp(null);
            setDriverLocation(null);
            setRideDistance(null);
            Alert.alert('Ride Completed', 'Thank you for riding with Mini-Uber!');
        }
      } catch (error) {
        console.error('Error processing ride status update:', error);
      }
    });

    newSocket.on('error', (error) => {
      console.error('Socket error:', error);
      
      let errorMessage = error.message || 'An unexpected error occurred.';
      let alertTitle = 'Error';
      
      if (error.code === 'NO_DRIVERS_AVAILABLE') {
        alertTitle = 'No Drivers Available';
        errorMessage = 'No drivers are currently available in your area. Please try again in a few minutes.';
        setRideStatus('IDLE');
      } else if (error.code === 'DRIVER_DECLINED') {
        alertTitle = 'Driver Declined';
        errorMessage = 'The driver declined your request. We are finding another driver for you.';
      } else if (error.code === 'INVALID_AUTH') {
        alertTitle = 'Authentication Error';
        errorMessage = 'There was an authentication error. Please restart the app.';
      }
      
      Alert.alert(alertTitle, errorMessage);
    });

    setSocket(newSocket);
  };

  const handleMapPress = (event) => {
    const coordinate = event.nativeEvent.coordinate;
    
    if (!pickupLocation) {
      console.log('📍 PASSENGER: PICKUP LOCATION SET:', coordinate);
      console.log(`📍 PICKUP COORDINATES: Lat: ${coordinate.latitude}, Lng: ${coordinate.longitude}`);
      setPickupLocation(coordinate);
    } else if (!isPickupConfirmed) {
      // Only allow changing pickup location if not confirmed
      console.log('🔄 PASSENGER: PICKUP LOCATION UPDATED:', coordinate);
      console.log(`🔄 NEW PICKUP COORDINATES: Lat: ${coordinate.latitude}, Lng: ${coordinate.longitude}`);
      setPickupLocation(coordinate);
    } else if (!dropLocation) {
      console.log('🎯 PASSENGER: DESTINATION LOCATION SET:', coordinate);
      console.log(`🎯 DESTINATION COORDINATES: Lat: ${coordinate.latitude}, Lng: ${coordinate.longitude}`);
      setDropLocation(coordinate);
    } else if (!isDestinationConfirmed) {
      // Only allow changing drop location if not confirmed
      console.log('🔄 PASSENGER: DESTINATION LOCATION UPDATED:', coordinate);
      console.log(`🔄 NEW DESTINATION COORDINATES: Lat: ${coordinate.latitude}, Lng: ${coordinate.longitude}`);
      setDropLocation(coordinate);
    } else {
      // Show message that both locations are locked
      Alert.alert(
        'Locations Confirmed', 
        'Both pickup and destination have been confirmed and cannot be changed. Please reset your selections if you need to make changes.',
        [{ text: 'OK' }]
      );
    }
  };

  const requestRide = () => {
    try {
      // Validation checks
      if (!socket) {
        Alert.alert('Connection Error', 'Not connected to server. Please check your internet connection and try again.');
        return;
      }

      if (!socket.connected) {
        Alert.alert('Connection Error', 'Lost connection to server. Please wait for reconnection and try again.');
        return;
      }

      if (!pickupLocation || !dropLocation) {
        Alert.alert('Location Required', 'Please select both pickup and drop locations on the map before requesting a ride.');
        return;
      }

      // Validate coordinates
      if (!pickupLocation.latitude || !pickupLocation.longitude || 
          !dropLocation.latitude || !dropLocation.longitude) {
        Alert.alert('Invalid Location', 'Selected locations are invalid. Please try selecting them again.');
        return;
      }

      // Validate distance using the stored value
      if (!rideDistance) {
        Alert.alert('Distance Error', 'Unable to calculate trip distance. Please confirm your destination again.');
        return;
      }

      if (rideDistance < 0.1) {
        Alert.alert('Invalid Trip', 'Pickup and drop locations are too close. Please select locations that are at least 100 meters apart.');
        return;
      }

      if (rideDistance > 100) {
        Alert.alert('Trip Too Long', 'The selected trip distance is very long. Please select a closer destination.');
        return;
      }

      const rideRequest = {
        passengerId,
        pickup: { lat: pickupLocation.latitude, lng: pickupLocation.longitude },
        drop: { lat: dropLocation.latitude, lng: dropLocation.longitude },
        distance: rideDistance, // Send the pre-calculated distance
        meta: {
          name: `Passenger ${passengerId.slice(-3)}`,
          phone: '9876543210',
        }
      };

      console.log('🚗 PASSENGER: Requesting ride with coordinates:');
      console.log(`📍 PICKUP: Lat: ${pickupLocation.latitude}, Lng: ${pickupLocation.longitude}`);
      console.log(`🎯 DESTINATION: Lat: ${dropLocation.latitude}, Lng: ${dropLocation.longitude}`);
      console.log(`📏 DISTANCE: ${rideDistance?.toFixed(2)}km`);
      console.log('🚗 Full ride request:', rideRequest);

      socket.emit('rideRequest', rideRequest);
      setRideStatus('SEARCHING');
      
      // Set a timeout for the search
      setTimeout(() => {
        if (rideStatus === 'SEARCHING') {
          Alert.alert(
            'Still Searching...', 
            'We are still looking for a driver in your area. This may take a few more minutes.',
            [
              { text: 'Cancel', onPress: () => setRideStatus('IDLE') },
              { text: 'Keep Waiting' }
            ]
          );
        }
      }, 30000); // 30 second timeout
      
    } catch (error) {
      console.error('Error requesting ride:', error);
      Alert.alert('Request Error', 'There was an error processing your ride request. Please try again.');
      setRideStatus('IDLE');
    }
  };

  // Helper function to calculate distance between two points
  const calculateDistance = (point1, point2) => {
    const R = 6371; // Radius of Earth in kilometers
    const dLat = (point2.latitude - point1.latitude) * Math.PI / 180;
    const dLon = (point2.longitude - point1.longitude) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(point1.latitude * Math.PI / 180) * Math.cos(point2.latitude * Math.PI / 180) *
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  };

  const confirmPickup = () => {
    if (!pickupLocation) {
      Alert.alert('No Pickup Location', 'Please select a pickup location first.');
      return;
    }
    
    setIsPickupConfirmed(true);
    
    Alert.alert(
      'Pickup Confirmed!', 
      'Your pickup location has been confirmed.\n\nNow tap on the map to select your destination.',
      [{ text: 'OK' }]
    );
  };

  const confirmDestination = () => {
    if (!dropLocation) {
      Alert.alert('No Destination', 'Please select a destination first.');
      return;
    }
    
    const distance = calculateDistance(pickupLocation, dropLocation);
    setRideDistance(distance);
    setIsDestinationConfirmed(true);
    
    Alert.alert(
      'Destination Confirmed!', 
      `Your destination has been confirmed.\n\nDistance: ${distance.toFixed(2)} km\n\nYou can now request a ride. Tap "Reset Locations" if you need to change any location.`,
      [{ text: 'OK' }]
    );
  };

  const resetLocations = () => {
    setPickupLocation(currentLocation);
    setDropLocation(null);
    setIsPickupConfirmed(false);
    setIsDestinationConfirmed(false);
    setRideDistance(null);
    setRouteCoordinates([]);
    Alert.alert('Locations Reset', 'You can now select new pickup and destination locations.');
  };

  const resetRide = () => {
    setActiveRide(null);
    setRideStatus('IDLE');
    setDriverLocation(null);
    setRouteCoordinates([]);
    setEta(null);
    setOtp(null);
    setIsPickupConfirmed(false);
    setIsDestinationConfirmed(false);
    setRideDistance(null);
  };

  const getStatusText = () => {
    switch (rideStatus) {
      case 'IDLE': 
        if (!pickupLocation) {
          return 'Tap on map to select pickup location';
        } else if (!isPickupConfirmed) {
          return 'Confirm your pickup location';
        } else if (!dropLocation) {
          return 'Tap on map to select destination';
        } else if (!isDestinationConfirmed) {
          return 'Confirm your destination to proceed';
        } else {
          return 'Ready to request ride';
        }
      case 'SEARCHING': return 'Searching for driver...';
      case 'ASSIGNED': return 'Driver assigned - arriving soon';
      case 'PICKUP': return 'Driver en route to pickup';
      case 'STARTED': return 'Ride in progress';
      case 'COMPLETED': return 'Ride completed';
      default: return rideStatus;
    }
  };

  if (!currentLocation) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Loading...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={{
          ...currentLocation,
          latitudeDelta: 0.0922,
          longitudeDelta: 0.0421,
        }}
        showsUserLocation={true}
        onPress={handleMapPress}
      >
        {pickupLocation && (
          <Marker
            coordinate={pickupLocation}
            title={isPickupConfirmed ? "Pickup (Confirmed)" : "Pickup Location"}
            pinColor={isPickupConfirmed ? "blue" : "green"}
          />
        )}
        
        {dropLocation && (
          <Marker
            coordinate={dropLocation}
            title={isDestinationConfirmed ? "Destination (Confirmed)" : "Drop Location"}
            pinColor={isDestinationConfirmed ? "orange" : "red"}
          />
        )}
        
        {driverLocation && (
          <Marker.Animated
            coordinate={driverAnimatedRegion}
            title="Your Driver"
          >
            <View style={styles.driverMarker}>
              <Text style={styles.driverIcon}>🚗</Text>
            </View>
          </Marker.Animated>
        )}
        
        {/* Route Polyline */}
        {routeCoordinates.length > 0 && (
          <Polyline
            coordinates={routeCoordinates}
            strokeColor="#007AFF"
            strokeWidth={4}
            lineDashPattern={[0]}
          />
        )}
      </MapView>

      {/* Status Bar */}
      <View style={styles.statusBar}>
        <Text style={styles.statusText}>{getStatusText()}</Text>
        {eta && (
          <Text style={styles.etaText}>ETA: {Math.ceil(eta / 60)} min</Text>
        )}
        {otp && (
          <View style={styles.otpContainer}>
            <Text style={styles.otpLabel}>Pickup OTP:</Text>
            <Text style={styles.otpText}>{otp}</Text>
          </View>
        )}
        

      </View>

      {/* Action Buttons */}
      <View style={styles.actionContainer}>
        {rideStatus === 'IDLE' && (
          <>
            {/* Confirm Pickup Button */}
            {pickupLocation && !isPickupConfirmed && (
              <TouchableOpacity
                style={[styles.actionButton, styles.confirmPickupButton]}
                onPress={confirmPickup}
              >
                <Text style={styles.actionButtonText}>Confirm Pickup</Text>
              </TouchableOpacity>
            )}
            
            {/* Confirm Destination Button */}
            {isPickupConfirmed && dropLocation && !isDestinationConfirmed && (
              <TouchableOpacity
                style={[styles.actionButton, styles.confirmButton]}
                onPress={confirmDestination}
              >
                <Text style={styles.actionButtonText}>Confirm Destination</Text>
              </TouchableOpacity>
            )}
            
            {/* Request Ride Button */}
            {isPickupConfirmed && isDestinationConfirmed && (
              <TouchableOpacity
                style={styles.actionButton}
                onPress={requestRide}
              >
                <Text style={styles.actionButtonText}>Request Ride</Text>
              </TouchableOpacity>
            )}
            
            {/* Reset Locations Button */}
            {(pickupLocation || dropLocation) && (
              <TouchableOpacity
                style={[styles.actionButton, styles.resetButton]}
                onPress={resetLocations}
              >
                <Text style={styles.actionButtonText}>Reset Locations</Text>
              </TouchableOpacity>
            )}
          </>
        )}
        
        {rideStatus !== 'IDLE' && rideStatus !== 'COMPLETED' && (
          <TouchableOpacity
            style={[styles.actionButton, styles.cancelButton]}
            onPress={resetRide}
          >
            <Text style={styles.actionButtonText}>Cancel Ride</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  map: {
    flex: 1,
  },
  loadingText: {
    flex: 1,
    textAlign: 'center',
    textAlignVertical: 'center',
    fontSize: 18,
    color: '#666',
  },
  statusBar: {
    position: 'absolute',
    top: 60,
    left: 20,
    right: 20,
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 16,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  statusText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    textAlign: 'center',
  },
  etaText: {
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
    marginTop: 4,
  },
  otpContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: '#E3F2FD',
    padding: 8,
    borderRadius: 8,
  },
  otpLabel: {
    fontSize: 14,
    color: '#1976D2',
    fontWeight: 'bold',
    marginRight: 8,
  },
  otpText: {
    fontSize: 18,
    color: '#1976D2',
    fontWeight: 'bold',
    letterSpacing: 2,
  },

  actionContainer: {
    position: 'absolute',
    bottom: 40,
    left: 20,
    right: 20,
  },
  actionButton: {
    backgroundColor: '#000',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 8,
  },
  disabledButton: {
    backgroundColor: '#ccc',
  },
  confirmPickupButton: {
    backgroundColor: '#00C851',
  },
  confirmButton: {
    backgroundColor: '#007AFF',
  },
  resetButton: {
    backgroundColor: '#9C27B0',
  },
  cancelButton: {
    backgroundColor: '#FF4444',
  },
  actionButtonText: {
    color: 'white',
    fontSize: 18,
    fontWeight: 'bold',
  },
  driverMarker: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'white',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },
  driverIcon: {
    fontSize: 24,
  },
});