import { FlightState } from "./types";

export type FlightObservation = {
  position: [number, number];
  timestamp: number;
  heading: number | null;
  velocity: number | null;
  color: string;
};

const KNOTS_TO_KM_PER_SECOND = 0.000514444;
const EARTH_KM_PER_DEGREE = 111.32;
const PREDICTION_STEP_SECONDS = 5;
const PREDICTION_HORIZON_SECONDS = 60;

function normalizeHeading(heading: number): number {
  return ((heading % 360) + 360) % 360;
}

function signedHeadingDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

function bearingBetween(from: [number, number], to: [number, number]): number | null {
  const latitude1 = from[0] * Math.PI / 180;
  const latitude2 = to[0] * Math.PI / 180;
  const longitudeDelta = (to[1] - from[1]) * Math.PI / 180;
  const y = Math.sin(longitudeDelta) * Math.cos(latitude2);
  const x = Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta);
  if (Math.abs(x) < 1e-10 && Math.abs(y) < 1e-10) return null;
  return normalizeHeading(Math.atan2(y, x) * 180 / Math.PI);
}

function averageHeadingTurnRate(observations: FlightObservation[]): number {
  let weightedRate = 0;
  let totalWeight = 0;

  for (let index = 1; index < observations.length; index += 1) {
    const previous = observations[index - 1];
    const current = observations[index];
    const elapsedSeconds = (current.timestamp - previous.timestamp) / 1000;
    if (elapsedSeconds <= 0 || elapsedSeconds > 90 || previous.heading == null || current.heading == null) continue;

    const rate = signedHeadingDelta(previous.heading, current.heading) / elapsedSeconds;
    const weight = elapsedSeconds;
    weightedRate += rate * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;
  return Math.max(-1.2, Math.min(1.2, weightedRate / totalWeight));
}

function averageTrackTurnRate(observations: FlightObservation[]): number {
  let previousTrack: { heading: number; timestamp: number } | null = null;
  let weightedRate = 0;
  let totalWeight = 0;

  for (let index = 1; index < observations.length; index += 1) {
    const previous = observations[index - 1];
    const current = observations[index];
    const elapsedSeconds = (current.timestamp - previous.timestamp) / 1000;
    if (elapsedSeconds <= 0 || elapsedSeconds > 90) continue;
    const track = bearingBetween(previous.position, current.position);
    if (track == null) continue;
    if (previousTrack) {
      const trackInterval = (current.timestamp - previousTrack.timestamp) / 1000;
      if (trackInterval > 0 && trackInterval <= 120) {
        const rate = signedHeadingDelta(previousTrack.heading, track) / trackInterval;
        weightedRate += rate * trackInterval;
        totalWeight += trackInterval;
      }
    }
    previousTrack = { heading: track, timestamp: current.timestamp };
  }

  if (totalWeight === 0) return 0;
  return Math.max(-1.2, Math.min(1.2, weightedRate / totalWeight));
}

function averageSpeedChange(observations: FlightObservation[]): number {
  let weightedRate = 0;
  let totalWeight = 0;

  for (let index = 1; index < observations.length; index += 1) {
    const previous = observations[index - 1];
    const current = observations[index];
    const elapsedSeconds = (current.timestamp - previous.timestamp) / 1000;
    if (elapsedSeconds <= 0 || elapsedSeconds > 90 || previous.velocity == null || current.velocity == null) continue;

    const rate = (current.velocity - previous.velocity) / elapsedSeconds;
    const weight = elapsedSeconds;
    weightedRate += rate * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;
  return Math.max(-0.3, Math.min(0.3, weightedRate / totalWeight));
}

function positionAfter(
  position: [number, number],
  heading: number,
  distanceKm: number
): [number, number] {
  const radians = heading * Math.PI / 180;
  const latitude = position[0] + distanceKm * Math.cos(radians) / EARTH_KM_PER_DEGREE;
  const longitudeScale = EARTH_KM_PER_DEGREE * Math.cos(position[0] * Math.PI / 180);
  const longitude = Math.abs(longitudeScale) < 1e-8
    ? position[1]
    : position[1] + distanceKm * Math.sin(radians) / longitudeScale;
  return [latitude, longitude];
}

export function predictFlightPath(
  flight: FlightState,
  history: FlightObservation[],
  horizonSeconds = PREDICTION_HORIZON_SECONDS
): [number, number][] {
  if (flight.heading == null || flight.velocity == null || flight.on_ground) return [];

  const now = history[history.length - 1]?.timestamp ?? Date.now();
  const recentHistory = history
    .filter((observation) => now - observation.timestamp <= 120_000)
    .slice(-7);
  const headingTurnRate = averageHeadingTurnRate(recentHistory);
  const trackTurnRate = averageTrackTurnRate(recentHistory);
  const turnRate = Math.max(-1.2, Math.min(1.2, headingTurnRate * 0.7 + trackTurnRate * 0.3));
  const speedChange = averageSpeedChange(recentHistory);
  let heading = normalizeHeading(flight.heading);
  let speed = flight.velocity;
  let position: [number, number] = [flight.latitude, flight.longitude];
  let elapsed = 0;
  const path: [number, number][] = [position];

  while (elapsed < horizonSeconds) {
    const step = Math.min(PREDICTION_STEP_SECONDS, horizonSeconds - elapsed);
    const nextHeading = normalizeHeading(heading + turnRate * step);
    const averageHeading = normalizeHeading(heading + signedHeadingDelta(heading, nextHeading) / 2);
    const nextSpeed = Math.max(0, speed + speedChange * step);
    const averageSpeed = (speed + nextSpeed) / 2;
    position = positionAfter(position, averageHeading, averageSpeed * KNOTS_TO_KM_PER_SECOND * step);
    path.push(position);
    heading = nextHeading;
    speed = nextSpeed;
    elapsed += step;
  }

  return path;
}

export function positionAlongPath(
  path: [number, number][],
  elapsedSeconds: number
): [number, number] | null {
  if (path.length === 0) return null;
  const stepIndex = Math.max(0, elapsedSeconds / PREDICTION_STEP_SECONDS);
  const lowerIndex = Math.min(Math.floor(stepIndex), path.length - 1);
  const upperIndex = Math.min(lowerIndex + 1, path.length - 1);
  const fraction = stepIndex - lowerIndex;
  const lower = path[lowerIndex];
  const upper = path[upperIndex];
  return [
    lower[0] + (upper[0] - lower[0]) * fraction,
    lower[1] + (upper[1] - lower[1]) * fraction,
  ];
}
