#!/usr/bin/env bash
set -euo pipefail

# Setup whisper.cpp for local speech-to-text
# Downloads whisper.cpp, builds it, and downloads the base Chinese model (~142MB)

WHISPER_DIR="${WHISPER_DIR:-${HOME}/whisper.cpp}"
MODEL="${MODEL:-ggml-base.bin}"
HF_MIRROR="${HF_MIRROR:-https://hf-mirror.com}"
MODEL_URL="${HF_MIRROR}/ggerganov/whisper.cpp/resolve/main/${MODEL}"

echo "=== Setting up whisper.cpp for speech-to-text ==="
echo ""

# 1. Clone whisper.cpp
if [ ! -d "$WHISPER_DIR" ]; then
  echo "[1/3] Cloning whisper.cpp to $WHISPER_DIR ..."
  GIT_MIRROR="${GIT_MIRROR:-https://mirror.ghproxy.com/https://github.com}"
  git clone --depth 1 "${GIT_MIRROR}/ggerganov/whisper.cpp.git" "$WHISPER_DIR"
else
  echo "[1/3] whisper.cpp already exists at $WHISPER_DIR"
fi

# 2. Build
echo "[2/3] Building whisper.cpp ..."
cd "$WHISPER_DIR"
if [ ! -f "build/bin/whisper-cli" ]; then
  cmake -B build -DCMAKE_BUILD_TYPE=Release
  cmake --build build --config Release -j
  echo "  -> Built: build/bin/whisper-cli"
else
  echo "  -> Already built: build/bin/whisper-cli"
fi

# 3. Download model
MODEL_DIR="${WHISPER_DIR}/models"
mkdir -p "$MODEL_DIR"
MODEL_PATH="${MODEL_DIR}/${MODEL}"

if [ ! -f "$MODEL_PATH" ]; then
  echo "[3/3] Downloading model: $MODEL ($MODEL_URL) ..."
  if command -v wget &>/dev/null; then
    wget -O "$MODEL_PATH" "$MODEL_URL"
  elif command -v curl &>/dev/null; then
    curl -L -o "$MODEL_PATH" "$MODEL_URL"
  else
    echo "Error: need wget or curl to download model"
    exit 1
  fi
  echo "  -> Model saved: $MODEL_PATH"
else
  echo "[3/3] Model already exists: $MODEL_PATH"
fi

echo ""
echo "=== Setup complete ==="
echo ""
echo "whisper-cli: $WHISPER_DIR/build/bin/whisper-cli"
echo "model:       $MODEL_PATH"
echo ""
echo "Add these to your .env file (optional - auto-detected):"
echo "  WHISPER_CPP_PATH=$WHISPER_DIR/build/bin/whisper-cli"
echo "  WHISPER_MODEL_PATH=$MODEL_PATH"
echo ""
echo "Or for better Chinese accuracy (~466MB):"
echo "  cd $WHISPER_DIR"
echo "  wget "${HF_MIRROR:-https://hf-mirror.com}/ggerganov/whisper.cpp/resolve/main/ggml-small.bin" -P models"
echo "  # Then set: WHISPER_MODEL_PATH=$WHISPER_DIR/models/ggml-small.bin"
