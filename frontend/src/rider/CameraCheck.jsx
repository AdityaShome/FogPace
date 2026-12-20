import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { analyzeFrame, combine, LEVEL_LABEL, LEVEL_TO_VIS, mergeVerdict } from "./fogDetect";

const W = 96, H = 72, FRAMES = 5, GAP_MS = 250;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Opens the rear camera, judges a few frames on this device and hands back a suggestion.
// Frames are judged on the phone. A photo is sent to AWS only if the rider taps the double-check button.
// The stream stops as soon as this panel closes.
export default function CameraCheck({ onUse, onClose }) {
  const video = useRef(null);
  const stream = useRef(null);
  const [state, setState] = useState("starting");   // starting | ready | analyzing | done | error
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState(null);
  const [aws, setAws] = useState(null);             // null | {busy} | {error} | Rekognition answer

  const [devices, setDevices] = useState([]);    // cameras found (a laptop may have several)
  const [deviceId, setDeviceId] = useState("");
  const [upload, setUpload] = useState(null);       // a photo picked from a file instead of the camera

  async function open(id) {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setState("starting"); setMsg("");
    if (!navigator.mediaDevices?.getUserMedia) { setMsg("This browser has no camera access (needs HTTPS or localhost). You can upload a photo instead."); return setState("error"); }
    try {
      // Phone: prefer the rear camera. Laptop: the webcam (the "ideal" hint falls back to it).
      const video_ = id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } };
      const s = await navigator.mediaDevices.getUserMedia({ video: video_, audio: false });
      if (!video.current) return s.getTracks().forEach((t) => t.stop());   // panel closed meanwhile
      stream.current = s;
      video.current.srcObject = s;
      await video.current.play();
      setDeviceId(s.getVideoTracks()[0]?.getSettings().deviceId || id || "");
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"));
      setState("ready");
    } catch (e) {
      setMsg(e.name === "NotAllowedError" ? "Camera permission was denied. You can upload a photo instead."
        : e.name === "NotFoundError" ? "No camera found on this device. You can upload a photo instead." : "Could not open the camera. You can upload a photo instead.");
      setState("error");
    }
  }

  useEffect(() => {
    open("");
    return () => { stream.current?.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line

  function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(img.src); setUpload(img); setAws(null); analyzeImage(img); };
    img.onerror = () => { setMsg("That file is not a readable image."); setState("error"); };
    img.src = URL.createObjectURL(f);
  }

  function analyzeImage(img) {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    setResult(combine([analyzeFrame(ctx.getImageData(0, 0, W, H))]));
    setState("done");
  }

  async function analyze() {
    if (upload) return analyzeImage(upload);
    setState("analyzing");
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const out = [];
    for (let i = 0; i < FRAMES; i++) {
      ctx.drawImage(video.current, 0, 0, W, H);
      out.push(analyzeFrame(ctx.getImageData(0, 0, W, H)));
      await sleep(GAP_MS);
    }
    setResult(combine(out));
    setAws(null);
    setState("done");
  }

  // Opt-in: sends ONE photo to AWS Rekognition through our API. It is not stored.
  async function checkWithAws() {
    setAws({ busy: true });
    try {
      const src = upload || video.current;
      const sw = upload ? upload.naturalWidth : video.current.videoWidth || 640, sh = upload ? upload.naturalHeight : video.current.videoHeight || 480;
      const c = document.createElement("canvas");
      c.width = 640; c.height = Math.round(640 * sh / sw);
      c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
      const b64 = c.toDataURL("image/jpeg", 0.7).split(",")[1];
      setAws(await api.photoCheck(b64));
    } catch (e) { setAws({ error: e.message }); }
  }

  const ok = result && result.level !== "unreliable";
  const awsOk = aws && aws.source === "rekognition";
  const finalLevel = ok ? (awsOk ? mergeVerdict(result.level, aws.fog_detected) : result.level) : null;
  return (
    <div className="camcheck">
      <video ref={video} playsInline muted className="camview" style={upload ? { display: "none" } : undefined} />
      {upload && <img src={upload.src} alt="Your uploaded photo" className="camview" />}
      <div className="camtools">
        {devices.length > 1 && !upload && (
          <label>Camera
            <select value={deviceId} onChange={(e) => { setDeviceId(e.target.value); open(e.target.value); }} aria-label="Choose camera">
              {devices.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </label>
        )}
        <label className="filebtn">Upload a photo instead
          <input type="file" accept="image/*" onChange={pickFile} hidden />
        </label>
        {upload && <button type="button" onClick={() => { setUpload(null); setResult(null); setAws(null); open(deviceId); }}>Use camera</button>}
      </div>
      {state === "starting" && <p className="hint">Opening camera…</p>}
      {state === "error" && <p className="error">{msg}</p>}
      {state === "ready" && <p className="hint">Point at the road ahead, then analyze. Works with a laptop webcam too. Nothing is saved or uploaded unless you ask AWS to double-check.</p>}
      {state === "analyzing" && <p className="hint">Analyzing…</p>}
      {state === "done" && (ok ? (
        <div className="camresult">
          <b>Looks like: {LEVEL_LABEL[result.level]}</b>
          <small>{Math.round(result.score * 100)}% haze · a rough estimate; correct it if you can see otherwise.</small>
        </div>
      ) : <p className="error">{result.reason}</p>)}
      {ok && (
        <div className="awscheck">
          {!aws && <>
            <button type="button" onClick={checkWithAws}>Double-check with AWS Rekognition</button>
            <small>Sends this one photo to AWS to look for fog. It is not saved. Skip it and nothing leaves your phone.</small>
          </>}
          {aws?.busy && <small>Asking AWS…</small>}
          {aws?.error && <small className="error">{aws.error}</small>}
          {awsOk && (
            <small>
              <b>AWS Rekognition: {aws.fog_detected ? "fog seen" : "no fog seen"}</b>
              {aws.labels.length ? ` (${aws.labels.slice(0, 3).map((l) => `${l.name} ${Math.round(l.confidence)}%`).join(", ")})` : ""}.
              {" "}Suggested level: {LEVEL_LABEL[finalLevel]}.
            </small>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        {(state === "ready" || state === "done") && <button type="button" onClick={analyze}>{state === "done" ? "Analyze again" : "Analyze"}</button>}
        {ok && <button type="button" className="primary" onClick={() => onUse(LEVEL_TO_VIS[finalLevel])}>Use this</button>}
        <button type="button" onClick={onClose}>Close camera</button>
      </div>
    </div>
  );
}
