"""Role checks from Cognito JWT claims.

API Gateway's Cognito authorizer verifies the signature in production; this
layer only reads `cognito:groups` and enforces rider vs police. For local
runs set FOGPACE_VERIFY_JWT=0 (default) and use dev_token()."""
import base64
import json
import os
import time

from fastapi import Header, HTTPException

GROUPS = ("rider", "police")


def _b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()


def _unpad_json(part):
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def dev_token(group, sub="dev"):
    return f"{_b64({'alg': 'none'})}.{_b64({'sub': sub, 'cognito:groups': [group]})}."


def _claims(authorization):
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing bearer token")
    try:
        hdr_s, pay_s, *_ = authorization.split()[1].split(".")
        header, claims = _unpad_json(hdr_s), _unpad_json(pay_s)
    except Exception:
        raise HTTPException(401, "Malformed token")
    if os.getenv("FOGPACE_VERIFY_JWT", "0") != "0":
        if header.get("alg") in (None, "none"):
            raise HTTPException(401, "Unsigned token not allowed")
        if claims.get("exp") is not None and claims["exp"] < time.time():
            raise HTTPException(401, "Token expired")
    return claims


def require(group):
    def dep(authorization: str = Header(None)):
        claims = _claims(authorization)
        if group not in claims.get("cognito:groups", []):
            raise HTTPException(403, f"Requires group '{group}'")
        return claims
    return dep
