from contextlib import asynccontextmanager
from hashlib import file_digest
from io import BytesIO
from os import getenv
from threading import Lock

import cv2
import torch
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor
from ultralytics import YOLO

REPOSITORY = "SreekarAditya/yolo-rdd2022-benchmark"
REVISION = "885af172a1a1fa4e980627b63bb0b23c43439168"
YOLO_MODELS = {
    "yolo11s": (
        "yolo11s_seed0_best.pt",
        "2acbb8378a842a989d1832bb6068f8d93cecc937bfd219aba868d16eaa58d78c",
        640, 0.20,
    ),
    "yolo12s-800": (
        "yolo12s_800px_seed0_best.pt",
        "11351497d7758e130871a833519a81190f95b68a3334f38fb4c094d76f868540",
        800, 0.10,
    ),
}
SEGMENTER = "onebeans/segformer_crack_detection"
SEGMENTER_REVISION = "796c5caa4c68ed5333e375459f83258fa087f392"
lock = Lock()


@asynccontextmanager
async def lifespan(app: FastAPI):
    model_id = getenv("ROAD_YOLO_MODEL", "yolo11s")
    if model_id not in YOLO_MODELS:
        raise RuntimeError("ROAD_YOLO_MODEL must be yolo11s or yolo12s-800")
    filename, checksum, image_size, confidence = YOLO_MODELS[model_id]
    weights = hf_hub_download(REPOSITORY, filename=f"yolo-rdd2022-benchmark/{filename}", revision=REVISION)
    with open(weights, "rb") as checkpoint:
        if file_digest(checkpoint, "sha256").hexdigest() != checksum:
            raise RuntimeError("Road model checkpoint hash does not match the pinned release")
    app.state.model = YOLO(weights, task="detect")
    app.state.model_id = model_id
    app.state.image_size = image_size
    app.state.confidence = confidence
    app.state.processor = SegformerImageProcessor.from_pretrained(
        SEGMENTER, revision=SEGMENTER_REVISION, do_reduce_labels=False
    )
    app.state.segmenter = SegformerForSemanticSegmentation.from_pretrained(
        SEGMENTER, revision=SEGMENTER_REVISION, use_safetensors=True
    ).eval()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health():
    return {"ready": True, "model": app.state.model_id, "image_size": app.state.image_size,
            "confidence_threshold": app.state.confidence, "fallback": "segformer"}


@torch.inference_mode()
def segment(image):
    inputs = app.state.processor(images=image, return_tensors="pt")
    probabilities = app.state.segmenter(**inputs).logits.softmax(dim=1)[0].cpu().numpy()
    winners = probabilities.argmax(axis=0)
    detections = []
    for class_id, label in ((1, "Çatlak adayı"), (2, "Çukur adayı")):
        scores = probabilities[class_id]
        mask = ((winners == class_id) & (scores >= 0.60)).astype("uint8")
        count, regions, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
        minimum_area = max(8, mask.size // 1000)
        region_scores = [
            float(scores[regions == index].mean())
            for index in range(1, count)
            if stats[index, cv2.CC_STAT_AREA] >= minimum_area
        ]
        if region_scores:
            detections.append({"type": label, "confidence": round(max(region_scores), 4),
                               "source": "segformer"})
    return detections


def predict(data: bytes):
    with Image.open(BytesIO(data)) as image, lock:
        if image.format != "JPEG" or image.width * image.height > 2_560_000:
            raise HTTPException(415, "Invalid image")
        rgb = image.convert("RGB")
        result = app.state.model.predict(rgb, device="cpu", imgsz=app.state.image_size,
                                         conf=app.state.confidence, max_det=30, verbose=False)[0]
        detections = [
            {"type": result.names[int(box.cls.item())], "source": "yolo",
             "confidence": round(float(box.conf.item()), 4)}
            for box in result.boxes
        ]
        if not detections:
            detections = segment(rgb)
        if not detections:
            detections = segment(rgb.crop((0, rgb.height // 3, rgb.width, rgb.height)))
        return {"detections": detections}


@app.post("/detect")
async def detect(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 8 * 1024 * 1024:
            raise HTTPException(413, "Image too large")
    return await run_in_threadpool(predict, bytes(data))
