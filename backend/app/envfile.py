"""Load KEY=VALUE lines from a local .env file (repo root or backend/) into os.environ.

Only fills variables that are not already set, so real environment variables always win.
In AWS there is no .env file; secrets come from Lambda environment variables."""
import os
from pathlib import Path


def load_env():
    here = Path(__file__).resolve().parent
    for d in (here.parent, here.parent.parent):          # backend/, repo root
        f = d / ".env"
        if not f.is_file():
            continue
        for line in f.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            v = v.strip().strip("\"'")
            if k.strip() and v:
                os.environ.setdefault(k.strip(), v)
