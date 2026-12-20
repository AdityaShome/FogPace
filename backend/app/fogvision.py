"""Fog check on one photo with Amazon Rekognition (DetectLabels).

The photo is sent to Rekognition as bytes and is never stored by FogPace: not in S3,
not in DynamoDB, not in logs. The result is a hint for the rider, not a visibility
reading. Rekognition says "this looks foggy", not "visibility is 80 m", so the
suggested class is only ever clear or under 200 m and the rider confirms it."""
import os

MIN_CONFIDENCE = 55
FOG_AT = 0.6          # score at or above this counts as "fog seen"
# Label names (and aliases) that point to fog or haze, with how much each counts.
FOG_LABELS = {"fog": 1.0, "foggy": 1.0, "mist": 0.9, "misty": 0.9, "haze": 0.85, "hazy": 0.85, "smog": 0.85, "smoke": 0.4}

_client = None


def get_client():
    """Rekognition client, created once. Region comes from AWS_REGION (set by Lambda)."""
    global _client
    if _client is None:
        import boto3
        _client = boto3.client("rekognition", region_name=os.getenv("AWS_REGION") or os.getenv("AWS_DEFAULT_REGION") or "ap-south-1")
    return _client


def score_labels(labels):
    """Fog score 0..1 from Rekognition labels: best (confidence x weight) among fog-like names."""
    best = 0.0
    for lab in labels:
        names = [lab.get("Name", "")] + [a.get("Name", "") for a in lab.get("Aliases", [])]
        w = max((FOG_LABELS.get(n.lower(), 0.0) for n in names), default=0.0)
        best = max(best, w * float(lab.get("Confidence", 0)) / 100.0)
    return round(best, 3)


def analyze(image_bytes, client=None):
    client = client or get_client()
    resp = client.detect_labels(Image={"Bytes": image_bytes}, MaxLabels=25, MinConfidence=MIN_CONFIDENCE)
    labels = resp.get("Labels", [])
    score = score_labels(labels)
    seen = score >= FOG_AT
    return {
        "source": "rekognition",
        "fog_detected": seen,
        "fog_score": score,
        "labels": [{"name": l["Name"], "confidence": round(float(l["Confidence"]), 1)} for l in labels[:8]],
        "vis_class": "lt200" if seen else "clear",
        "note": "Fog seen in the photo. Density is not measured: choose the level yourself." if seen
                else "No fog seen in the photo.",
    }
