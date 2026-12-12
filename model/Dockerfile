FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY model/requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
COPY model/app.py .
RUN useradd --create-home inference && install -d -o inference -g inference /home/inference/.cache
USER inference
ENV YOLO_CONFIG_DIR=/tmp/ultralytics HF_HUB_DISABLE_TELEMETRY=1
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8000"]
