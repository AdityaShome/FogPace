import { METRICS, cssGradient } from "./heat";

// Gradient switch plus the colour scale. Put it under any map that draws the gradient.
export default function HeatBar({ metric = "hazard", show, onShow, note }) {
  return (
    <div className="scale" aria-label={`${METRICS[metric].label} colour scale`}>
      <label className="share"><input type="checkbox" checked={show} onChange={(e) => onShow(e.target.checked)} /> Colour gradient</label>
      <span>Low</span>
      <i style={{ background: cssGradient(metric) }} />
      <span>High</span>
      <small>{note || "Colours between points are an estimate."}</small>
    </div>
  );
}
