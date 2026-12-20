// On-device fog check from a camera frame. Frames stay on the phone; only the verdict leaves this file.
//
// Fog scatters light, so a foggy scene looks washed out. Three cheap signals capture that:
//   dark channel  - in a clear scene most small patches contain a very dark pixel; fog lifts that floor
//   contrast      - spread of brightness across the frame collapses in fog
//   edges         - mean brightness gradient drops because distant detail disappears
// It is a rough aid, not a visibility meter: the rider still taps the final answer.

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** @param {{data:Uint8ClampedArray,width:number,height:number}} img RGBA pixels */
export function analyzeFrame(img) {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const lum = new Float32Array(n);
  const minc = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    lum[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    minc[i] = Math.min(r, g, b) / 255;
    sum += lum[i];
  }
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (lum[i] - mean) ** 2;
  const contrast = Math.sqrt(varSum / n);

  let grad = 0, gn = 0;
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      grad += Math.abs(lum[i] - lum[i + 1]) + Math.abs(lum[i] - lum[i + w]);
      gn += 2;
    }
  }
  const edges = grad / gn;

  // dark channel: mean over patches of the darkest value in the patch
  const P = 6;
  let dark = 0, dn = 0;
  for (let y0 = 0; y0 + P <= h; y0 += P) {
    for (let x0 = 0; x0 + P <= w; x0 += P) {
      let m = 1;
      for (let y = y0; y < y0 + P; y++) for (let x = x0; x < x0 + P; x++) m = Math.min(m, minc[y * w + x]);
      dark += m; dn++;
    }
  }
  dark /= dn || 1;

  const metrics = { mean, contrast, edges, dark };
  if (mean < 0.12) return { level: "unreliable", reason: "Too dark to judge. Fog check needs daylight or a lit scene.", score: null, metrics };
  const fog = 0.45 * clamp01((dark - 0.15) / 0.35) + 0.3 * clamp01((0.22 - contrast) / 0.17) + 0.25 * clamp01((0.07 - edges) / 0.06);
  return { level: levelOf(fog), score: fog, reason: "", metrics };
}

export const levelOf = (score) => (score < 0.35 ? "clear" : score < 0.65 ? "light" : "dense");

/** The report class each camera verdict maps to. */
export const LEVEL_TO_VIS = { clear: "clear", light: "lt200", dense: "lt50" };
export const LEVEL_LABEL = { clear: "Clear", light: "Light fog", dense: "Dense fog" };

/** Several frames are judged together: median score, so one glare or passing truck does not decide. */
export function combine(results) {
  const ok = results.filter((r) => r.score != null);
  if (!ok.length) return results[0] || { level: "unreliable", reason: "No frames captured.", score: null };
  const s = ok.map((r) => r.score).sort((a, b) => a - b);
  const mid = s[Math.floor(s.length / 2)];
  return { level: levelOf(mid), score: mid, reason: "", frames: ok.length };
}

/**
 * Joins the on-device verdict with the AWS Rekognition answer (fog seen: yes/no).
 * They agree -> keep the on-device level. AWS sees fog but the device sees none -> light.
 * AWS sees no fog but the device says dense -> light. Anything else keeps the device level.
 */
export function mergeVerdict(deviceLevel, awsFog) {
  if (awsFog && deviceLevel === "clear") return "light";
  if (!awsFog && deviceLevel === "dense") return "light";
  return deviceLevel;
}
