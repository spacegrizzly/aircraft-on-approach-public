export interface FlightState {
  icao24: string;
  callsign: string;
  origin_country: string;
  longitude: number;
  latitude: number;
  altitude: number | null;
  on_ground: boolean;
  velocity: number | null;
  heading: number | null;
  vertical_rate?: number | null;
  aircraft_type?: string | null;
  origin_iata?: string | null;
  origin_icao?: string | null;
  origin_name?: string | null;
  origin_city?: string | null;
  destination_iata?: string | null;
  destination_icao?: string | null;
  destination_name?: string | null;
  destination_city?: string | null;
}
