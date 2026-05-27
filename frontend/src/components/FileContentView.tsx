import { useState, useEffect } from "react";
import { getFileReadUrl } from "../config/api";

interface FileContentViewProps {
  filePath: string;
}

export function FileContentView({ filePath }: FileContentViewProps) {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch(getFileReadUrl(filePath))
      .then((res) => {
        if (!res.ok) throw new Error(res.statusText);
        return res.json();
      })
      .then((data) => {
        setContent(data.content);
        setLoading(false);
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  }, [filePath]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="w-5 h-5 border-2 border-slate-300 border-t-slate-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full text-red-500 text-sm">
        Failed to load file: {error}
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto">
      <pre className="p-4 text-sm font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
        {content}
      </pre>
    </div>
  );
}
