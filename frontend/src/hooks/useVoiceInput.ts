import { useState, useRef, useCallback } from "react";

interface UseVoiceInputOptions {
  onResult: (text: string) => void;
}

interface UseVoiceInputReturn {
  isRecording: boolean;
  isProcessing: boolean;
  isSupported: boolean;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
}

export function useVoiceInput({
  onResult,
}: UseVoiceInputOptions): UseVoiceInputReturn {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  // Always show the button — startRecording handles unsupported cases gracefully
  const isSupported = true;

  const cleanupStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (isRecording || isProcessing) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      console.warn("getUserMedia not available — requires HTTPS or localhost");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";

      const mediaRecorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      mediaRecorder.onstop = async () => {
        cleanupStream();
        setIsRecording(false);

        if (chunksRef.current.length === 0) return;

        setIsProcessing(true);
        try {
          const audioBlob = new Blob(chunksRef.current, { type: mimeType });
          const wavBlob = await convertToWav(audioBlob);
          if (!wavBlob) return;

          const response = await fetch("/api/speech-to-text", {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: wavBlob,
          });

          if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            console.warn(
              "Speech-to-text API error:",
              response.status,
              err.error || "",
            );
            return;
          }

          const data = await response.json();
          if (data.text?.trim()) {
            onResultRef.current(data.text.trim());
          }
        } catch (e) {
          console.warn("Speech-to-text failed:", e);
        } finally {
          setIsProcessing(false);
        }
      };

      mediaRecorder.onerror = () => {
        cleanupStream();
        setIsRecording(false);
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch (e) {
      console.warn("Microphone access denied:", e);
      setIsRecording(false);
    }
  }, [isRecording, isProcessing, cleanupStream]);

  return {
    isRecording,
    isProcessing,
    isSupported,
    startRecording,
    stopRecording,
  };
}

async function convertToWav(webmBlob: Blob): Promise<Blob | null> {
  try {
    const audioContext = new AudioContext({ sampleRate: 16000 });
    const arrayBuffer = await webmBlob.arrayBuffer();
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

    const targetRate = 16000;
    const offlineCtx = new OfflineAudioContext(
      1,
      Math.ceil(audioBuffer.duration * targetRate),
      targetRate,
    );
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start();

    const renderedBuffer = await offlineCtx.startRendering();
    await audioContext.close();

    const wavBuffer = encodeWav(renderedBuffer);
    return new Blob([wavBuffer], { type: "audio/wav" });
  } catch (e) {
    console.warn("WAV conversion failed:", e);
    return null;
  }
}

function encodeWav(audioBuffer: AudioBuffer): ArrayBuffer {
  const numChannels = 1;
  const sampleRate = audioBuffer.sampleRate;
  const format = 1;
  const bitsPerSample = 16;
  const data = audioBuffer.getChannelData(0);
  const dataLength = data.length * (bitsPerSample / 8);
  const headerLength = 44;
  const totalLength = headerLength + dataLength;

  const buffer = new ArrayBuffer(totalLength);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, totalLength - 8, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < data.length; i++) {
    const sample = Math.max(-1, Math.min(1, data[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}
