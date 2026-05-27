import { MicrophoneIcon } from "@heroicons/react/24/solid";

interface VoiceInputButtonProps {
  isRecording: boolean;
  isProcessing: boolean;
  isSupported: boolean;
  disabled: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
}

export function VoiceInputButton({
  isRecording,
  isProcessing,
  isSupported,
  disabled,
  onStartRecording,
  onStopRecording,
}: VoiceInputButtonProps) {
  if (!isSupported) return null;

  const handleClick = () => {
    console.log("Voice button clicked, isRecording:", isRecording);
    if (isRecording) {
      onStopRecording();
    } else {
      onStartRecording();
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || isProcessing}
      title={
        isProcessing
          ? "Recognizing..."
          : isRecording
            ? "Stop recording"
            : "Voice input"
      }
      className={`p-2 rounded-lg transition-all duration-200 shadow-sm ${
        isRecording
          ? "bg-red-500 hover:bg-red-600 text-white animate-pulse"
          : "bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300"
      } ${
        disabled || isProcessing
          ? "opacity-50 cursor-not-allowed"
          : "cursor-pointer hover:shadow-md"
      }`}
    >
      <MicrophoneIcon className="w-4 h-4" />
    </button>
  );
}
