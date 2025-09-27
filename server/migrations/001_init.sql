-- Mini-Uber Database Schema
-- This file is automatically executed when PostgreSQL container starts

-- Create rides table for audit logging
CREATE TABLE IF NOT EXISTS rides (
    id UUID PRIMARY KEY,
    passenger_id VARCHAR(100) NOT NULL,
    driver_id VARCHAR(100),
    pickup_lat DECIMAL(10, 8) NOT NULL,
    pickup_lng DECIMAL(11, 8) NOT NULL,
    drop_lat DECIMAL(10, 8) NOT NULL,
    drop_lng DECIMAL(11, 8) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'CREATED',
    distance_meters INTEGER,
    eta_seconds INTEGER,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    assigned_at TIMESTAMP WITH TIME ZONE,
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE,
    cancelled_at TIMESTAMP WITH TIME ZONE,
    passenger_meta JSONB,
    driver_meta JSONB
);

-- Create drivers table for driver information
CREATE TABLE IF NOT EXISTS drivers (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(200),
    vehicle_info VARCHAR(200),
    phone VARCHAR(20),
    status VARCHAR(20) DEFAULT 'offline',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    last_seen_at TIMESTAMP WITH TIME ZONE,
    total_rides INTEGER DEFAULT 0,
    rating DECIMAL(3, 2) DEFAULT 0.0
);

-- Create passengers table for passenger information
CREATE TABLE IF NOT EXISTS passengers (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(200),
    phone VARCHAR(20),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    last_ride_at TIMESTAMP WITH TIME ZONE,
    total_rides INTEGER DEFAULT 0
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_rides_passenger_id ON rides(passenger_id);
CREATE INDEX IF NOT EXISTS idx_rides_driver_id ON rides(driver_id);
CREATE INDEX IF NOT EXISTS idx_rides_status ON rides(status);
CREATE INDEX IF NOT EXISTS idx_rides_created_at ON rides(created_at);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status);

-- Insert sample data for testing
INSERT INTO drivers (id, name, vehicle_info, phone, status) VALUES
    ('driver_001', 'Rajesh Kumar', 'Toyota Innova - DL01AB1234', '9876543210', 'offline'),
    ('driver_002', 'Amit Singh', 'Maruti Swift - DL02CD5678', '9876543211', 'offline'),
    ('driver_003', 'Priya Sharma', 'Honda City - DL03EF9012', '9876543212', 'offline')
ON CONFLICT (id) DO NOTHING;

INSERT INTO passengers (id, name, phone) VALUES
    ('passenger_001', 'Mohit Gupta', '8765432109'),
    ('passenger_002', 'Sneha Patel', '8765432108'),
    ('passenger_003', 'Rahul Verma', '8765432107')
ON CONFLICT (id) DO NOTHING;

-- Function to update ride statistics
CREATE OR REPLACE FUNCTION update_ride_stats()
RETURNS TRIGGER AS $$
BEGIN
    -- Update driver total rides when ride is completed
    IF NEW.status = 'COMPLETED' AND OLD.status != 'COMPLETED' THEN
        UPDATE drivers 
        SET total_rides = total_rides + 1
        WHERE id = NEW.driver_id;
        
        UPDATE passengers
        SET total_rides = total_rides + 1,
            last_ride_at = NOW()
        WHERE id = NEW.passenger_id;
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for ride statistics
DROP TRIGGER IF EXISTS trigger_update_ride_stats ON rides;
CREATE TRIGGER trigger_update_ride_stats
    AFTER UPDATE ON rides
    FOR EACH ROW
    EXECUTE FUNCTION update_ride_stats();