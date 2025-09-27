/**
 * MINI-UBER DEBUG LOGGER
 * 
 * Add this to both passenger and driver apps to get detailed logging
 * of every function call, event, and state change
 */

class DebugLogger {
  constructor(appType) {
    this.appType = appType.toUpperCase();
    this.enabled = true;
    this.logLevel = 'ALL'; // ALL, ERROR, WARN, INFO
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

  error(message, data = null) {
    this.log(`❌ ${message}`, 'ERROR', data);
  }

  warn(message, data = null) {
    this.log(`⚠️ ${message}`, 'WARN', data);
  }

  info(message, data = null) {
    this.log(`ℹ️ ${message}`, 'INFO', data);
  }

  success(message, data = null) {
    this.log(`✅ ${message}`, 'SUCCESS', data);
  }

  // Socket event logging
  logSocketEvent(event, direction, data = null) {
    const arrow = direction === 'emit' ? '📤' : '📥';
    this.log(`${arrow} Socket ${direction.toUpperCase()}: ${event}`, 'SOCKET', data);
  }

  // Function entry/exit logging
  logFunctionCall(funcName, params = null) {
    this.log(`🔧 CALL: ${funcName}()`, 'FUNCTION', params);
  }

  logFunctionResult(funcName, result = null) {
    this.log(`🔧 RESULT: ${funcName}()`, 'FUNCTION', result);
  }

  // State change logging
  logStateChange(stateName, oldValue, newValue) {
    this.log(`🔄 STATE CHANGE: ${stateName}`, 'STATE', {
      from: oldValue,
      to: newValue
    });
  }

  // Location logging
  logLocation(type, location) {
    this.log(`📍 LOCATION ${type.toUpperCase()}:`, 'LOCATION', {
      latitude: location.lat || location.latitude,
      longitude: location.lng || location.longitude,
      accuracy: location.accuracy
    });
  }

  // Route logging
  logRoute(routeData) {
    this.log(`🗺️ ROUTE PROCESSED:`, 'ROUTE', {
      coordinates: routeData.coordinates ? routeData.coordinates.length : 0,
      distance: routeData.distance,
      duration: routeData.duration
    });
  }
}

// Export for use in apps
if (typeof module !== 'undefined' && module.exports) {
  module.exports = DebugLogger;
}

// Usage examples:
/*
// In passenger app
const debugLogger = new DebugLogger('PASSENGER');

// Log socket events
socket.on('connect', () => {
  debugLogger.logSocketEvent('connect', 'receive');
});

socket.emit('rideRequest', data);
debugLogger.logSocketEvent('rideRequest', 'emit', data);

// Log function calls
const requestRide = () => {
  debugLogger.logFunctionCall('requestRide', { pickup, destination });
  // ... function logic
  debugLogger.logFunctionResult('requestRide', 'success');
};

// Log state changes
setActiveRide(newRide);
debugLogger.logStateChange('activeRide', activeRide, newRide);

// In driver app
const debugLogger = new DebugLogger('DRIVER');

// Log route processing
const processRoute = (routeData) => {
  debugLogger.logFunctionCall('processRoute');
  debugLogger.logRoute(routeData);
  // ... processing logic
  debugLogger.logFunctionResult('processRoute', 'completed');
};
*/