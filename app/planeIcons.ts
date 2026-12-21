import type * as Leaflet from "leaflet";

export function getPlaneColors(
  onGround: boolean = false,
  velocity: number | null = null,
  altitude: number | null = null
) {
  let planeColor = "#16a34a"; // Green (low altitude airborne)
  let strokeColor = "#15803d"; // Green contour
  let category: "high_altitude" | "low_altitude" | "taxiing" | "parked" = "low_altitude";

  if (onGround) {
    if (velocity != null && velocity > 0) {
      // Moving on ground (taxiing)
      planeColor = "#ca8a04";
      strokeColor = "#854d0e";
      category = "taxiing";
    } else {
      // Parked / completely still
      planeColor = "#64748b";
      strokeColor = "#334155";
      category = "parked";
    }
  } else if (altitude != null && altitude >= 10000) {
    // Airborne above 10k feet -> White body with White contour (similar to body color)
    planeColor = "#ffffff";
    strokeColor = "#ffffff";
    category = "high_altitude";
  }

  return { planeColor, strokeColor, category };
}

export function createPlaneIcon(
  L: typeof Leaflet,
  heading: number | null,
  onGround: boolean = false,
  velocity: number | null = null,
  altitude: number | null = null,
  isApproach: boolean = false
) {
  const rotation = heading || 0;
  let { planeColor, strokeColor } = getPlaneColors(onGround, velocity, altitude);

  if (isApproach) {
    planeColor = "#38bdf8"; // Sky blue highlight for active approach corridor
    strokeColor = "#0284c7";
  }

  const isWhite = planeColor === "#ffffff";
  const dropShadow = isWhite
    ? "filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.95)) drop-shadow(0 0 1px rgba(15, 23, 42, 0.8));"
    : "filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6));";

  const htmlSVG = `
    <div style="transform: rotate(${rotation}deg); display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; ${dropShadow}">
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="${planeColor}" stroke="${strokeColor}" stroke-width="2" stroke-linejoin="round">
        <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1-1-1s-1 .17-1 1V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16z"/>
      </svg>
    </div>
  `;

  return L.divIcon({
    html: htmlSVG,
    className: "custom-plane-icon",
    iconSize: L.point ? L.point(34, 34) : [34, 34],
    iconAnchor: L.point ? L.point(17, 17) : [17, 17],
  });
}
