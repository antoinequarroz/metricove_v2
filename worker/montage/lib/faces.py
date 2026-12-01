#!/usr/bin/env python3
"""Détection du visage principal (YuNet, OpenCV) : l'équivalent de faces.swift hors du Mac (image Docker du worker).
Usage : python3 faces.py img1.jpg img2.jpg …   (modèle : $YUNET_MODEL)
Sortie : une ligne JSON par image, comme faces.swift ({"file", "cx", "cy", "h"}, origine en haut à gauche, 0..1),
ou {"file"} sans visage."""
import json
import os
import sys

import cv2

MODEL = os.environ.get("YUNET_MODEL", "/opt/modeles/yunet.onnx")


def main(files):
    det = cv2.FaceDetectorYN.create(MODEL, "", (320, 320), 0.6, 0.3, 50)
    for path in files:
        out = {"file": path}
        img = cv2.imread(path)
        if img is not None:
            h, w = img.shape[:2]
            det.setInputSize((w, h))
            _, faces = det.detect(img)
            if faces is not None and len(faces):
                x, y, fw, fh = max(faces, key=lambda f: f[3])[:4]
                cx, cy = (x + fw / 2) / w, (y + fh / 2) / h
                out.update(cx=round(min(1, max(0, float(cx))), 4), cy=round(min(1, max(0, float(cy))), 4), h=round(min(1, float(fh / h)), 4))
        print(json.dumps(out, ensure_ascii=False))


main(sys.argv[1:])
