import { FlightState } from "./types";

export interface RunwayInfo {
  id: string; // "11" | "29" | "16" | "34"
  label: string; // "RWY 11"
  heading: number; // Inbound magnetic heading
  thresholdLat: number;
  thresholdLon: number;
  lengthM: number;
  lengthFt: number;
  elevationFt: number;
  glidepathDeg: number;
}

export const RUNWAYS: Record<string, RunwayInfo> = {
  "11": {
    id: "11",
    label: "RWY 11",
    heading: 114,
    thresholdLat: 48.1206,
    thresholdLon: 16.5385,
    lengthM: 3500,
    lengthFt: 11483,
    elevationFt: 600,
    glidepathDeg: 3.0,
  },
  "29": {
    id: "29",
    label: "RWY 29",
    heading: 294,
    thresholdLat: 48.1062,
    thresholdLon: 16.5878,
    lengthM: 3500,
    lengthFt: 11483,
    elevationFt: 600,
    glidepathDeg: 3.0,
  },
  "16": {
    id: "16",
    label: "RWY 16",
    heading: 163,
    thresholdLat: 48.1287,
    thresholdLon: 16.5562,
    lengthM: 3600,
    lengthFt: 11811,
    elevationFt: 600,
    glidepathDeg: 3.0,
  },
  "34": {
    id: "34",
    label: "RWY 34",
    heading: 343,
    thresholdLat: 48.0984,
    thresholdLon: 16.5746,
    lengthM: 3600,
    lengthFt: 11811,
    elevationFt: 600,
    glidepathDeg: 3.0,
  },
};

export interface ApproachFlight {
  flight: FlightState;
  runway: RunwayInfo;
  distanceNM: number;
  distanceKm: number;
  alongTrackNM: number;
  crossTrackNM: number;
  headingDelta: number; // Difference between plane heading and runway heading
  estimatedGlideAngle: number; // degrees
  approachPhase: "Short Final" | "Final" | "Established" | "Intercepting";
  timeToThresholdMin: number | null;
}

function deg2rad(deg: number): number {
  return (deg * Math.PI) / 180.0;
}

function rad2deg(rad: number): number {
  return (rad * 180.0) / Math.PI;
}

function normalizeAngle(angle: number): number {
  let normalized = angle % 360;
  if (normalized < 0) normalized += 360;
  return normalized;
}

function angleDifference(a: number, b: number): number {
  const diff = Math.abs(normalizeAngle(a) - normalizeAngle(b));
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Calculates vector geometry between an aircraft and a runway approach corridor
 * using stable orthogonal vector projection relative to runway threshold and centerline.
 */
export function evaluateFlightOnApproach(
  flight: FlightState,
  runway: RunwayInfo
): ApproachFlight | null {
  // Grounded planes are not on approach (excludes parked, taxiing, and takeoff rolls)
  if (flight.on_ground) return null;

  if (flight.latitude == null || flight.longitude == null) return null;

  // Climbing aircraft are taking off, departing, or executing a missed approach
  if (flight.vertical_rate != null && flight.vertical_rate > 200) {
    return null;
  }

  // Approach speeds generally range between 40 (light GA / flare) and 280 knots
  const velocity = flight.velocity ?? 140;
  if (velocity < 40 || velocity > 290) return null;

  // Approach altitudes in terminal sector typically under 9,500 ft
  const altitude = flight.altitude ?? 3000;
  if (altitude > 9500 || altitude < (runway.elevationFt - 150)) return null;

  // Compute Cartesian vector from threshold to aircraft in kilometers
  // (where +y is North, +x is East)
  const meanLatRad = deg2rad(runway.thresholdLat);
  const deltaY = (flight.latitude - runway.thresholdLat) * 111.139;
  const deltaX = (flight.longitude - runway.thresholdLon) * 111.139 * Math.cos(meanLatRad);

  const totalDistKm = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
  const totalDistNM = totalDistKm * 0.539957;

  // Max terminal approach monitoring radius: 26 NM (~48 km)
  if (totalDistNM > 26) return null;

  // Runway heading angle in radians
  const rwyRad = deg2rad(runway.heading);
  const sinRwy = Math.sin(rwyRad);
  const cosRwy = Math.cos(rwyRad);

  // Orthogonal vector projection:
  // An aircraft on approach is positioned in front of the threshold (opposite to runway heading vector).
  // alongTrackKm > 0 means the aircraft is inbound before the threshold.
  // alongTrackKm < 0 means the aircraft has crossed the threshold over the runway.
  const alongTrackKm = -(deltaX * sinRwy + deltaY * cosRwy);
  const crossTrackKm = Math.abs(deltaX * cosRwy - deltaY * sinRwy);

  const alongTrackNM = alongTrackKm * 0.539957;
  const crossTrackNM = crossTrackKm * 0.539957;

  // Along-track envelope: allow down to -0.15 NM (threshold crossing) and up to 25.0 NM
  if (alongTrackNM < -0.15 || alongTrackNM > 25.0) return null;

  // Cross-track corridor limits:
  // - Short final (<= 2 NM): up to 0.75 NM (covers crabbing and transponder variation)
  // - Intermediate (2 to 8 NM): expands smoothly up to 2.0 NM
  // - Outer sector (> 8 NM): expands up to 3.5 NM
  let maxCrossTrackNM: number;
  if (alongTrackNM <= 2.0) {
    maxCrossTrackNM = 0.75;
  } else if (alongTrackNM <= 8.0) {
    maxCrossTrackNM = 0.75 + (alongTrackNM - 2.0) * 0.20;
  } else {
    maxCrossTrackNM = Math.min(3.5, 1.95 + (alongTrackNM - 8.0) * 0.10);
  }

  if (crossTrackNM > maxCrossTrackNM) return null;

  // Heading alignment check:
  // Heading of plane should roughly match runway inbound heading.
  // If flight.heading is missing, use default alignment if in tight corridor.
  const planeHeading = flight.heading ?? runway.heading;
  const headingDelta = angleDifference(planeHeading, runway.heading);

  // Relax heading tolerance based on along-track distance:
  // On short final (<= 4 NM), allow up to 35 deg (crosswind crab)
  // Further out (4 to 12 NM), allow up to 55 deg (intercepting ILS localizer)
  // Extended outer (12 to 25 NM), allow up to 75 deg (base leg vectoring)
  let maxHeadingDelta = 35;
  if (alongTrackNM > 12.0) {
    maxHeadingDelta = 75;
  } else if (alongTrackNM > 4.0) {
    maxHeadingDelta = 55;
  }

  if (headingDelta > maxHeadingDelta) return null;

  // Vertical descent envelope check:
  // Ensure aircraft is not cruising abnormally high over the approach fix.
  // Standard 3-degree glideslope is ~318 ft/NM + field elevation.
  const maxAllowableAltitude = Math.min(
    9500,
    runway.elevationFt + Math.max(0.4, alongTrackNM) * 350 + 600
  );
  if (altitude > maxAllowableAltitude) return null;

  // Estimate glideslope angle from current altitude above threshold
  const heightAboveThresholdFt = Math.max(0, altitude - runway.elevationFt);
  const distFt = Math.max(100, alongTrackKm * 3280.84);
  const estimatedGlideAngle =
    distFt > 0 ? rad2deg(Math.atan(heightAboveThresholdFt / distFt)) : 3.0;

  // Reject excessively steep descent angles (> 5.5 deg) near the runway (e.g. climbing planes overhead)
  if (alongTrackNM <= 6.0 && alongTrackNM >= 0.5 && estimatedGlideAngle > 5.5) {
    return null;
  }

  // Determine approach phase
  let approachPhase: "Short Final" | "Final" | "Established" | "Intercepting" = "Intercepting";
  if (alongTrackNM <= 1.5 && crossTrackNM <= 0.4 && headingDelta <= 20) {
    approachPhase = "Short Final";
  } else if (alongTrackNM <= 6.0 && crossTrackNM <= 0.8 && headingDelta <= 25) {
    approachPhase = "Final";
  } else if (crossTrackNM <= 1.5 && headingDelta <= 35) {
    approachPhase = "Established";
  }

  // Estimated time to runway threshold in minutes
  let timeToThresholdMin: number | null = null;
  if (alongTrackNM <= 0) {
    timeToThresholdMin = 0.0;
  } else if (velocity > 0) {
    timeToThresholdMin = (alongTrackNM / velocity) * 60;
  }

  return {
    flight,
    runway,
    distanceNM: Math.round(totalDistNM * 10) / 10,
    distanceKm: Math.round(totalDistKm * 10) / 10,
    alongTrackNM: Math.round(alongTrackNM * 10) / 10,
    crossTrackNM: Math.round(crossTrackNM * 10) / 10,
    headingDelta: Math.round(headingDelta),
    estimatedGlideAngle: Math.round(estimatedGlideAngle * 10) / 10,
    approachPhase,
    timeToThresholdMin:
      timeToThresholdMin != null
        ? Math.round(timeToThresholdMin * 10) / 10
        : null,
  };
}

/**
 * Detects and sorts all aircraft currently on approach across all runways.
 */
export function detectAllApproaches(
  flights: FlightState[]
): Record<string, ApproachFlight[]> {
  const result: Record<string, ApproachFlight[]> = {
    "11": [],
    "29": [],
    "16": [],
    "34": [],
  };

  for (const flight of flights) {
    for (const rwyId of Object.keys(RUNWAYS)) {
      const evaluation = evaluateFlightOnApproach(flight, RUNWAYS[rwyId]);
      if (evaluation) {
        result[rwyId].push(evaluation);
      }
    }
  }

  // Sort each runway's approach sequence by along-track distance (closest to threshold first)
  for (const rwyId of Object.keys(result)) {
    result[rwyId].sort((a, b) => a.alongTrackNM - b.alongTrackNM);
  }

  return result;
}
