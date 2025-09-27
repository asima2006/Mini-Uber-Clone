import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Alert, TouchableOpacity, Modal, TextInput, Switch } from 'react-native';
import MapView, { Marker, Polyline, AnimatedRegion } from 'react-native-maps';
import * as Location from 'expo-location';
import io from 'socket.io-client';

const DELHI_REGION = {
  latitude: 28.5355,
  longitude: 77.3910,
  latitudeDelta: 0.0922,
  longitudeDelta: 0.0421,
};

const BACKEND_URI = 'https://92421b64ec90.ngrok-free.app';

export default function App() {
  // Enhanced driver app with dynamic routing
  const [isOnline, setIsOnline] = useState(false);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [socket, setSocket] = useState(null);
  const [pendingRideRequest, setPendingRideRequest] = useState(null);
  const [activeRide, setActiveRide] = useState(null);
  const [rideStatus, setRideStatus] = useState('OFFLINE');
  const [routeCoordinates, setRouteCoordinates] = useState([]);
  const [isTrackingEnabled, setIsTrackingEnabled] = useState(false);
  const [locationWatcher, setLocationWatcher] = useState(null);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  
  const mapRef = useRef(null);
  const driverId = useRef('driver_' + Math.random().toString(36).substr(2, 9)).current;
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
        Alert.alert('Permission denied', 'Location permission is required for this app');
        return;
      }

      let location = await Location.getCurrentPositionAsync({});
      const newLocation = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };
      
      console.log(`📍 GPS: Using current location: ${newLocation.latitude}, ${newLocation.longitude}`);
      setCurrentLocation(newLocation);
      driverAnimatedRegion.setValue(newLocation);
    } catch (error) {
      console.error('Error getting location:', error);
      Alert.alert('Location Error', 'Unable to get current location');
    }
  };

  const initializeSocket = () => {
    const newSocket = io(BACKEND_URI);

    newSocket.on('connect', () => {
      console.log('Driver connected to server');
      newSocket.emit('auth', { type: 'driver', id: driverId });
    });

    newSocket.on('authenticated', (data) => {
      console.log('Driver authenticated:', data);
    });

    newSocket.on('rideRequest', (data) => {
      console.log('🚗 DRIVER: Ride request received from passenger:', data.passengerId);
      console.log('📍 DRIVER: PICKUP COORDINATES:', `Lat: ${data.pickup.lat}, Lng: ${data.pickup.lng}`);
      console.log('🎯 DRIVER: DESTINATION COORDINATES:', `Lat: ${data.drop.lat}, Lng: ${data.drop.lng}`);
      console.log('📊 DRIVER: Full ride request data:', data);
      Alert.alert('Debug', 'Ride request received! Check logs for coordinates.');
      setPendingRideRequest(data);
    });

    newSocket.on('rideStatusUpdate', (data) => {
      console.log('Ride status update:', data);
      setRideStatus(data.status);
      
      if (data.status === 'COMPLETED') {
        console.log('✅ DRIVER: Ride completed - stopping GPS tracking');
        stopRealTimeTracking();
        Alert.alert('Ride Completed', 'Thank you for completing the ride! GPS tracking has been stopped.', [
          { text: 'OK', onPress: resetRide }
        ]);
      }
    });

    newSocket.on('routeAssigned', (data) => {
      console.log('Route assigned:', data);
      
      // Use pickup/drop data from server (which is now included in the route assignment)
      const rideData = {
        ...data,
        // Server now provides pickup and drop coordinates, use those first
        pickup: data.pickup || pendingRideRequest?.pickup || null,
        drop: data.drop || pendingRideRequest?.drop || null
      };
      
      console.log('🏁 DRIVER: Ride data with locations:', {
        pickup: rideData.pickup,
        drop: rideData.drop,
        routeType: rideData.routeType
      });
      
      setActiveRide(rideData);
      
      if (data.routeCoordinates && data.routeCoordinates.length > 0) {
        setRouteCoordinates(data.routeCoordinates);
        setCurrentRouteIndex(0);
        console.log(`🗺️ ROUTE: Received ${data.routeCoordinates.length} coordinate points`);
        
        // Automatically start GPS tracking when route is assigned
        console.log('🚀 DRIVER: Auto-starting GPS tracking for ride');
        startRealTimeTracking();
        
          // Show ETA to pickup
          let etaText = '';
          if (typeof data.etaSeconds === 'number') {
            const etaMin = Math.ceil(data.etaSeconds / 60);
            etaText = `\n\nEstimated time to pickup: ${etaMin} min`;
          }
          Alert.alert('Route Ready & GPS Active', `Route loaded with ${data.routeCoordinates.length} points.${etaText}\n\n📍 GPS tracking started automatically - your location is now being shared with the passenger.`);
      }
    });

    // Listen for automatic arrival detection
    newSocket.on('driverArrivedAtPickup', (data) => {
      console.log('🎯 DRIVER: Arrived at pickup location automatically:', data);
      setRideStatus('PICKUP');
      
      Alert.alert(
        'Arrived at Pickup! 🎯',
        'You have arrived at the pickup location. Please verify the OTP with the passenger to confirm pickup.',
        [
          {
            text: 'Verify OTP',
            onPress: () => setShowOtpModal(true),
            style: 'default'
          },
          {
            text: 'Later',
            style: 'cancel'
          }
        ]
      );
    });

    // Listen for ride status updates
    newSocket.on('rideStatusUpdate', (data) => {
      console.log('🔄 RIDE STATUS UPDATE:', data);
      if (data.status === 'PICKUP') {
        setRideStatus('PICKUP');
      }
    });

    newSocket.on('otpVerified', (data) => {
      console.log('OTP verified:', data);
      setShowOtpModal(false);
      setOtpInput('');
      setRideStatus('STARTED');

      // Show ETA to drop (destination)
      let etaText = '';
      if (activeRide && activeRide.tripRoute && typeof activeRide.tripRoute.etaSeconds === 'number') {
        const etaMin = Math.ceil(activeRide.tripRoute.etaSeconds / 60);
        etaText = `\n\nEstimated time to destination: ${etaMin} min`;
      }

      // Generate route to destination
      generateRouteToDestination(activeRide).then(() => {
        Alert.alert('Passenger Verified!', `Route to destination ready. Trip started.${etaText}`);
      }).catch(() => {
        Alert.alert('Passenger Verified!', `Trip started to destination.${etaText}`);
      });
    });

    newSocket.on('error', (error) => {
      console.error('Socket error:', error);
      Alert.alert('Error', error.message);
    });

    setSocket(newSocket);
  };

  const toggleOnlineStatus = () => {
    if (!socket || !currentLocation) return;

    if (isOnline) {
      // Go offline
      socket.emit('driver:offline', { driverId });
      setIsOnline(false);
      setRideStatus('OFFLINE');
      
      // Reset any active states
      setActiveRide(null);
      setPendingRideRequest(null);
      setRouteCoordinates([]);
    } else {
      // Go online
      socket.emit('driver:online', {
        driverId,
        lat: currentLocation.latitude,
        lng: currentLocation.longitude,
      });
      setIsOnline(true);
      setRideStatus('ONLINE');
    }
  };

  const acceptRide = () => {
    if (!pendingRideRequest || !socket) return;

    console.log('✅ DRIVER: Accepting ride with coordinates:');
    console.log('📍 DRIVER: PICKUP:', `Lat: ${pendingRideRequest.pickup.lat}, Lng: ${pendingRideRequest.pickup.lng}`);
    console.log('🎯 DRIVER: DESTINATION:', `Lat: ${pendingRideRequest.drop.lat}, Lng: ${pendingRideRequest.drop.lng}`);

    socket.emit('acceptRide', {
      rideId: pendingRideRequest.rideId,
      driverId,
    });

    setActiveRide(pendingRideRequest);
    setPendingRideRequest(null);
    setRideStatus('ASSIGNED');
    
    // Generate route from current location to pickup
    generateRouteToPickup(pendingRideRequest).then(() => {
      Alert.alert('Ride Accepted', 'Route generated! Navigate to pickup location.');
    }).catch(() => {
      Alert.alert('Ride Accepted', 'Navigate to pickup location.');
    });
  };

  const declineRide = () => {
    if (!pendingRideRequest || !socket) return;

    socket.emit('declineRide', {
      rideId: pendingRideRequest.rideId,
      driverId,
    });

    setPendingRideRequest(null);
  };

  const generateRouteToPickup = async (ride) => {
    const pickup = { lat: ride.pickup.lat, lng: ride.pickup.lng };
    const startLocation = {
      lat: currentLocation.latitude,
      lng: currentLocation.longitude
    };
    
    console.log(`📍 ROUTE: From current location (${startLocation.lat}, ${startLocation.lng}) to pickup (${pickup.lat}, ${pickup.lng})`);
    
    try {
      // Call Google Routes API via server
      const response = await fetch(`${BACKEND_URI}/api/route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin: startLocation,
          destination: pickup
        })
      });
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      const routeData = await response.json();
      console.log(routeData);
      if (routeData.success && routeData.route && routeData.route.coordinates) {
        setRouteCoordinates(routeData.route.coordinates);
        console.log(`🗺️ GOOGLE ROUTES: Generated ${routeData.route.coordinates.length} points to pickup`);
        console.log(`📊 ROUTE INFO: ${routeData.route.duration.text}, ${routeData.route.distance.text}`);
      } else {
        throw new Error(routeData.error || 'Invalid route data received from server');
      }
    } catch (error) {
      console.error('Error fetching route to pickup:', error);
      Alert.alert(
        'Route Error', 
        `Unable to generate route to pickup location.\n\nError: ${error.message}\n\nPlease check your internet connection and try again.`,
        [{ text: 'OK' }]
      );
      
      // Set a simple straight line route as fallback
      const fallbackRoute = [
        { latitude: startLocation.lat, longitude: startLocation.lng },
        { latitude: pickup.lat, longitude: pickup.lng }
      ];
      setRouteCoordinates(fallbackRoute);
    }
  };
  


  const generateRouteToDestination = async (ride) => {
    // Generate route from pickup to destination using Google Routes API
    const pickup = { lat: ride.pickup.lat, lng: ride.pickup.lng };
    const drop = { lat: ride.drop.lat, lng: ride.drop.lng };
    
    console.log(`🚗 DRIVER: Generating route from pickup to destination`);
    console.log(`📍 PICKUP: ${pickup.lat}, ${pickup.lng}`);
    console.log(`📍 DROP: ${drop.lat}, ${drop.lng}`);
    
    try {
      // Call Google Routes API via server for pickup to drop route
      const response = await fetch(`${BACKEND_URI}/api/route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin: pickup,
          destination: drop
        })
      });
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      const routeData = await response.json();
      
      if (routeData.success && routeData.route && routeData.route.coordinates) {
        setRouteCoordinates(routeData.route.coordinates);
        console.log(`🗺️ GOOGLE ROUTES: Generated ${routeData.route.coordinates.length} points to destination`);
        console.log(`📊 TRIP INFO: ${routeData.route.duration.text}, ${routeData.route.distance.text}`);
        
        // Show route info to driver
        Alert.alert('Route Generated', 
          `Trip Distance: ${routeData.route.distance.text}\nEstimated Time: ${routeData.route.duration.text}`, 
          [{ text: 'OK' }]
        );
      } else {
        throw new Error(routeData.error || 'Invalid route data received from server');
      }
    } catch (error) {
      console.error('Error fetching destination route:', error);
      Alert.alert(
        'Route Error', 
        `Unable to generate route to destination.\n\nError: ${error.message}\n\nYou can still proceed with the trip, but navigation may be limited.`,
        [{ text: 'OK' }]
      );
      
      // Set a simple straight line route as fallback
      const fallbackRoute = [
        { latitude: pickup.lat, longitude: pickup.lng },
        { latitude: drop.lat, longitude: drop.lng }
      ];
      setRouteCoordinates(fallbackRoute);
    }
  };



  const startRealTimeTracking = async () => {
    try {
      console.log('🚗 DRIVER: Starting real-time GPS tracking');
      
      // Request location permissions if not already granted
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Denied', 'Location permission is required for real-time tracking.');
        return;
      }

      // Start watching location with high accuracy
      const watcher = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 3000, // Update every 3 seconds
          distanceInterval: 10, // Update every 10 meters
        },
        (location) => {
          const { latitude, longitude } = location.coords;
          
          console.log(`📍 DRIVER: Real GPS - ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);
          
          // Update current location state
          const newLocation = { latitude, longitude };
          setCurrentLocation(newLocation);
          
          // Update animated region for smooth movement
          driverAnimatedRegion.timing({
            latitude,
            longitude,
            duration: 1500,
          }).start();

          // Send real location to server
          if (socket && activeRide) {
            const locationUpdate = {
              rideId: activeRide.rideId,
              driverId: driverId,
              lat: latitude,
              lng: longitude,
              heading: location.coords.heading || 0,
              speed: (location.coords.speed || 0) * 3.6, // Convert m/s to km/h
              accuracy: location.coords.accuracy,
              timestamp: Date.now()
            };
            
            socket.emit('locationUpdate', locationUpdate);
            console.log(`📡 DRIVER: Location sent to server - ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);
          }
        }
      );

      setLocationWatcher(watcher);
      setIsTrackingEnabled(true);
      
      console.log('✅ DRIVER: Real-time GPS tracking started automatically');
      // No alert needed since it starts automatically
      
    } catch (error) {
      console.error('❌ DRIVER: Error starting GPS tracking:', error);
      Alert.alert('GPS Error', 'Failed to start GPS tracking. Please ensure location services are enabled.');
    }
  };

  const stopRealTimeTracking = () => {
    if (locationWatcher) {
      locationWatcher.remove();
      setLocationWatcher(null);
      console.log('🛑 DRIVER: Location watcher removed');
    }
    
    setIsTrackingEnabled(false);
    console.log('🛑 DRIVER: Real-time GPS tracking stopped');
    // Only show alert if manually called, not during automatic cleanup
  };



  // Cleanup location watcher on component unmount
  useEffect(() => {
    return () => {
      if (locationWatcher) {
        console.log('🧹 DRIVER: Cleaning up location watcher');
        locationWatcher.remove();
      }
    };
  }, [locationWatcher]);

  const verifyOTP = () => {
    if (!activeRide || !socket || !otpInput.trim()) {
      Alert.alert('Error', 'Please enter the OTP provided by passenger');
      return;
    }

    socket.emit('verifyOTP', {
      rideId: activeRide.rideId,
      driverId,
      otp: otpInput.trim()
    });
  };



  const completeRide = () => {
    if (!activeRide || !socket) return;

    socket.emit('completeRide', {
      rideId: activeRide.rideId,
      driverId,
    });

    // Reset state
    setActiveRide(null);
    setRouteCoordinates([]);
    setCurrentRouteIndex(0);
    setIsMoving(false);
    setRideStatus('ONLINE');
    
    Alert.alert('Ride Completed', 'The ride has been completed successfully!');
  };

  const getStatusText = () => {
    switch (rideStatus) {
      case 'OFFLINE': return 'You are offline';
      case 'ONLINE': return 'Available for rides';
      case 'ASSIGNED': return 'Ride Assigned - Going for Pickup';
      case 'EN_ROUTE': return 'En route to pickup location';
      case 'PICKUP': return 'Arrived at pickup';
      case 'STARTED': return 'Trip in progress';
      default: return rideStatus;
    }
  };

  const getStatusColor = () => {
    switch (rideStatus) {
      case 'OFFLINE': return '#999';
      case 'ONLINE': return '#00C851';
      case 'ASSIGNED': 
      case 'EN_ROUTE': return '#FF8800';
      case 'PICKUP':
      case 'STARTED': return '#007CFF';
      default: return '#333';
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
        showsUserLocation={false}
      >
        {/* Driver marker */}
        <Marker.Animated
          coordinate={driverAnimatedRegion}
          title="You (Driver)"
          description={getStatusText()}
        >
          <View style={styles.driverMarker}>
            <Text style={styles.driverIcon}>🚗</Text>
          </View>
        </Marker.Animated>
        
        {/* Pickup and drop markers when ride is active */}
        {activeRide && (
          <>
            <Marker
              coordinate={{
                latitude: activeRide.pickup.lat,
                longitude: activeRide.pickup.lng,
              }}
              title="Pickup Location"
              pinColor="green"
            />
            <Marker
              coordinate={{
                latitude: activeRide.drop.lat,
                longitude: activeRide.drop.lng,
              }}
              title="Drop Location"
              pinColor="red"
            />
          </>
        )}
        
        {/* Route polyline */}
        {routeCoordinates.length > 0 && (
          <Polyline
            coordinates={routeCoordinates}
            strokeColor="#007AFF"
            strokeWidth={4}
          />
        )}
      </MapView>

      {/* Status Bar */}
      <View style={styles.statusBar}>
        <Text style={[styles.statusText, { color: getStatusColor() }]}>
          {getStatusText()}
        </Text>
      </View>

      {/* Controls */}
      <View style={styles.controlsContainer}>
        {/* Online/Offline Toggle */}
        <TouchableOpacity
          style={[
            styles.toggleButton,
            isOnline ? styles.onlineButton : styles.offlineButton
          ]}
          onPress={toggleOnlineStatus}
        >
          <Text style={styles.toggleButtonText}>
            {isOnline ? 'GO OFFLINE' : 'GO ONLINE'}
          </Text>
        </TouchableOpacity>



        {/* GPS Tracking Status Display */}
        {activeRide && (
          <View style={styles.gpsStatusContainer}>
            <Text style={styles.gpsStatusTitle}>📍 GPS Tracking Status</Text>
            <Text style={styles.gpsStatus}>
              {isTrackingEnabled ? '🟢 GPS Active - Location being shared automatically' : '🔄 Starting GPS tracking...'}
            </Text>
            {routeCoordinates.length > 0 && (
              <Text style={styles.routeInfo}>
                📊 Route: {routeCoordinates.length} waypoints loaded
              </Text>
            )}
          </View>
        )}

        {/* Test Controls */}


        {/* Verify OTP Button */}
        {activeRide && rideStatus === 'PICKUP' && (
          <TouchableOpacity
            style={styles.otpButton}
            onPress={() => setShowOtpModal(true)}
          >
            <Text style={styles.otpButtonText}>Verify Passenger OTP</Text>
          </TouchableOpacity>
        )}

        {/* Complete Ride Button */}
        {activeRide && rideStatus === 'STARTED' && (
          <TouchableOpacity
            style={styles.completeButton}
            onPress={completeRide}
          >
            <Text style={styles.completeButtonText}>Complete Ride</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Ride Request Modal */}
      {pendingRideRequest && (
        <Modal
          visible={true}
          transparent={true}
          animationType="slide"
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>New Ride Request</Text>
              <Text style={styles.modalText}>
                Passenger: {pendingRideRequest.meta?.name || 'Unknown'}
              </Text>
              <Text style={styles.modalText}>
                From: Pickup Location
              </Text>
              <Text style={styles.modalText}>
                To: Drop Location
              </Text>
              <Text style={styles.modalText}>
                Distance: {pendingRideRequest.distance ? `${pendingRideRequest.distance.toFixed(2)} km` : 'Calculating...'}
              </Text>
              
              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={styles.declineButton}
                  onPress={declineRide}
                >
                  <Text style={styles.declineButtonText}>Decline</Text>
                </TouchableOpacity>
                
                <TouchableOpacity
                  style={styles.acceptButton}
                  onPress={acceptRide}
                >
                  <Text style={styles.acceptButtonText}>Accept</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* OTP Verification Modal */}
      {showOtpModal && (
        <Modal
          visible={true}
          transparent={true}
          animationType="slide"
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Verify Passenger OTP</Text>
              <Text style={styles.modalText}>
                Please ask the passenger for their 4-digit OTP code
              </Text>
              
              <TextInput
                style={styles.otpInputField}
                value={otpInput}
                onChangeText={setOtpInput}
                placeholder="Enter 4-digit OTP"
                keyboardType="numeric"
                maxLength={4}
                autoFocus={true}
              />
              
              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={styles.declineButton}
                  onPress={() => {
                    setShowOtpModal(false);
                    setOtpInput('');
                  }}
                >
                  <Text style={styles.declineButtonText}>Cancel</Text>
                </TouchableOpacity>
                
                <TouchableOpacity
                  style={styles.acceptButton}
                  onPress={verifyOTP}
                >
                  <Text style={styles.acceptButtonText}>Verify</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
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
    textAlign: 'center',
  },

  toggleContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E0E0E0',
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#333',
  },
  controlsContainer: {
    position: 'absolute',
    bottom: 40,
    left: 20,
    right: 20,
  },
  toggleButton: {
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  onlineButton: {
    backgroundColor: '#FF4444',
  },
  offlineButton: {
    backgroundColor: '#00C851',
  },
  toggleButtonText: {
    color: 'white',
    fontSize: 18,
    fontWeight: 'bold',
  },
  startButton: {
    backgroundColor: '#007AFF',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  startButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  locationButton: {
    backgroundColor: '#9C27B0',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  locationButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  completeButton: {
    backgroundColor: '#00C851',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  completeButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  gpsStatusContainer: {
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 16,
    margin: 10,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  gpsStatusTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    textAlign: 'center',
    marginBottom: 8,
  },
  gpsStatus: {
    fontSize: 14,
    color: '#4CAF50',
    textAlign: 'center',
    fontWeight: '600',
    marginBottom: 4,
  },
  routeInfo: {
    fontSize: 13,
    color: '#666',
    textAlign: 'center',
    marginTop: 4,
  },

  navigationButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  otpButton: {
    backgroundColor: '#FF9800',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  otpButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  otpInputField: {
    borderWidth: 2,
    borderColor: '#1976D2',
    borderRadius: 12,
    padding: 16,
    fontSize: 24,
    textAlign: 'center',
    marginVertical: 16,
    letterSpacing: 8,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: 'white',
    borderRadius: 16,
    padding: 24,
    margin: 20,
    width: '90%',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 16,
    color: '#333',
  },
  modalText: {
    fontSize: 16,
    marginBottom: 8,
    color: '#666',
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 20,
  },
  declineButton: {
    backgroundColor: '#FF4444',
    borderRadius: 12,
    padding: 16,
    flex: 0.45,
    alignItems: 'center',
  },
  declineButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
  acceptButton: {
    backgroundColor: '#00C851',
    borderRadius: 12,
    padding: 16,
    flex: 0.45,
    alignItems: 'center',
  },
  acceptButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
  },
});