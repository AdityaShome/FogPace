// Colour gradient helpers for the hazard and pollution maps.
// The gradient is an estimate between the known points (inverse-distance weighting).

export const METRICS = {
  hazard: {
    label: "Fog hazard",
    unit: "score 0–1",
    min: 0, max: 1,
    stops: [[0, [22, 163, 74]], [0.35, [234, 179, 8]], [0.65, [234, 88, 12]], [1, [220, 38, 38]]],
    pick: (j) => j.hazard,
    show: (v) => v.toFixed(2),
  },
  pm25: {
    label: "Pollution (PM2.5)",
    unit: "µg/m³",
    min: 20, max: 160,
    stops: [[0, [22, 163, 74]], [0.3, [234, 179, 8]], [0.6, [234, 88, 12]], [0.85, [220, 38, 38]], [1, [126, 34, 206]]],
    pick: (j) => j.pm25,
    show: (v) => `${Math.round(v)} µg/m³`,
  },
};

const clamp01 = (x) => Math.max(0, Math.min(1, x));

// t in 0..1 -> [r, g, b]
export function colorAt(metric, t) {
  const stops = METRICS[metric].stops;
  const x = clamp01(t);
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (x <= t1) {
      const [t0, c0] = stops[i - 1];
      const f = (x - t0) / (t1 - t0 || 1);
      return c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
    }
  }
  return stops[stops.length - 1][1];
}

export const norm = (metric, v) => clamp01((v - METRICS[metric].min) / (METRICS[metric].max - METRICS[metric].min));
export const cssColor = (metric, v) => `rgb(${colorAt(metric, norm(metric, v)).join(",")})`;
export const cssGradient = (metric) =>
  `linear-gradient(90deg, ${METRICS[metric].stops.map(([t, c]) => `rgb(${c.join(",")}) ${Math.round(t * 100)}%`).join(", ")})`;

// Points with a missing value are left out.
export function toPoints(junctions, metric) {
  const pick = METRICS[metric].pick;
  return junctions.filter((j) => pick(j) != null).map((j) => ({ lat: j.lat, lng: j.lng, v: pick(j) }));
}

// Inverse-distance weighted value at (lat, lng) and the distance (deg) to the nearest point.
export function idw(points, lat, lng, power = 2) {
  let num = 0, den = 0, near = Infinity;
  for (const p of points) {
    const d = Math.hypot(p.lat - lat, (p.lng - lng) * 0.975);   // 0.975 ~ cos(13 deg)
    if (d < 1e-6) return { v: p.v, near: 0 };
    if (d < near) near = d;
    const w = 1 / d ** power;
    num += w * p.v; den += w;
  }
  return { v: den ? num / den : null, near };
}

export function boundsOf(points, pad = 0.05) {
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  return { south: Math.min(...lats) - pad, north: Math.max(...lats) + pad, west: Math.min(...lngs) - pad, east: Math.max(...lngs) + pad };
}

// RGBA pixels of the gradient: fades out away from the data points.
export function heatPixels(points, b, w, h, metric, maxAlpha = 0.55, fade = 0.09) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const lat = b.north - ((y + 0.5) / h) * (b.north - b.south);
    for (let x = 0; x < w; x++) {
      const lng = b.west + ((x + 0.5) / w) * (b.east - b.west);
      const { v, near } = idw(points, lat, lng);
      if (v == null) continue;
      const [r, g, bl] = colorAt(metric, norm(metric, v));
      const i = (y * w + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = bl;
      px[i + 3] = Math.round(255 * maxAlpha * clamp01(1 - near / fade));
    }
  }
  return px;
}

// Rough hazard per fog band, for maps whose points only have a band (the rider map).
export const BAND_HAZARD = { none: 0.1, shallow: 0.3, moderate: 0.5, dense: 0.75, very_dense: 0.95 };

// Browser only: the gradient as a PNG data URL plus its bounds. Works on {lat, lng, v} points.
// The fade distance grows with the area covered, so a country view still shows soft blobs.
export function imageFromPoints(pts, metric, size = 160) {
  if (pts.length < 2) return null;
  const raw = boundsOf(pts, 0);
  const fade = Math.max(0.09, 0.06 * Math.max(raw.north - raw.south, raw.east - raw.west));
  const b = boundsOf(pts, fade * 0.6);
  const aspect = (b.east - b.west) / (b.north - b.south);
  const w = aspect >= 1 ? size : Math.max(8, Math.round(size * aspect)), h = aspect >= 1 ? Math.max(8, Math.round(size / aspect)) : size;
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  cv.getContext("2d").putImageData(new ImageData(heatPixels(pts, b, w, h, metric, 0.55, fade), w, h), 0, 0);
  return { url: cv.toDataURL("image/png"), bounds: b };
}

export const heatImage = (junctions, metric, size = 160) => imageFromPoints(toPoints(junctions, metric), metric, size);

// A small square (half side in metres) around a point, as a GeoJSON ring.
export function squareRing(lat, lng, halfM = 320) {
  const dLat = halfM / 111320, dLng = halfM / (111320 * Math.cos((lat * Math.PI) / 180));
  return [[lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat]];
}
