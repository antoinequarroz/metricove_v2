#!/usr/bin/env python3
# Détection du visage principal (OpenCV, Linux : machine de rendu du cloud), même rôle et même sortie que faces.swift.
# Usage : python3 faces.py img1.jpg img2.jpg …
# Sortie : une ligne JSON par image : {"file":…, "cx":0..1, "cy":0..1, "h":0..1} (origine en haut à gauche), ou {"file":…} sans visage.
import json
import os
import sys

import cv2

CASCADES = [
    os.environ.get("MONTAGE_FACE_CASCADE", ""),
    os.path.join(getattr(getattr(cv2, "data", None), "haarcascades", ""), "haarcascade_frontalface_default.xml"),
    "/usr/share/opencv4/haarcascades/haarcascade_frontalface_default.xml",
    "/usr/share/opencv/haarcascades/haarcascade_frontalface_default.xml",
]
path = next((p for p in CASCADES if p and os.path.isfile(p)), None)
if not path:
    sys.exit("modèle de visages OpenCV introuvable (haarcascade_frontalface_default.xml)")
detector = cv2.CascadeClassifier(path)

for f in sys.argv[1:]:
    out = {"file": f}
    img = cv2.imread(f)
    if img is not None:
        h, w = img.shape[:2]
        gray = cv2.equalizeHist(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
        faces = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(max(24, w // 20), max(24, w // 20)))
        if len(faces):
            x, y, fw, fh = max(faces, key=lambda r: r[3])  # le plus grand, comme Vision trié par hauteur
            out.update(cx=round((x + fw / 2) / w, 4), cy=round((y + fh / 2) / h, 4), h=round(fh / h, 4))
    print(json.dumps(out), flush=True)
